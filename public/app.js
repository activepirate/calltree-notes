import { parseOutline, serializeOutline, countNodes, splitNodeComment } from './outline.js';

const $ = id => document.getElementById(id);
const els = Object.fromEntries(['sidebar','sidebar-backdrop','open-sidebar','close-sidebar','new-note','empty-create','note-list','note-count','search','editor','empty-state','breadcrumb-title','save-status','save-status-text','save','mode-read','mode-edit','theme-light','theme-dark','title','updated-at','delete-note','details','details-fields','tree-tab','source-tab','tree-panel','source-panel','tree','source','source-error','node-count','node-search-toggle','node-search-panel','node-search','node-search-close','node-search-status','node-search-results','expand-all','collapse-all','collapse-others','add-root','file-indicator','toast','confirm-dialog','confirm-title','confirm-message','confirm-submit'].map(id => [id, $(id)]));
let notes = [];
let current = null;
let nodes = [];
let collapsed = new Set();
let selectedNode = null;
let sourceValid = true;
let mode = 'tree';
let editing = false;
let saving = false;
let toastTimer;
let details = emptyDetails();

function emptyDetails() { return { source:'' }; }
function noteDetails(note) { return { source: note.details.source }; }
function renderDetails() {
  els['details-fields'].replaceChildren();
  const field = document.createElement(editing ? 'label' : 'div'); field.className = 'detail-field';
  const caption = document.createElement('span'); caption.textContent = '源码版本';
  field.append(caption);
  if (editing) {
    const input = document.createElement('input'); input.value = details.source; input.placeholder = '例如 Spring Framework 5.3.39 · JDK 8'; input.maxLength = 200;
    input.addEventListener('input', () => { details.source = input.value; updateStatus(); });
    field.append(input);
  } else {
    const pills = document.createElement('div'); pills.className = 'detail-pills';
    for (const part of details.source.split(/[·,，]/u).map(value => value.trim()).filter(Boolean)) {
      const pill = document.createElement('span'); pill.className = 'detail-pill'; pill.textContent = part; pills.append(pill);
    }
    field.append(pills);
  }
  els['details-fields'].append(field);
  els.details.hidden = !editing && !details.source;
}

function icons() { window.lucide?.createIcons(); }
function icon(name) { const i = document.createElement('i'); i.dataset.lucide = name; return i; }
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  for (const name of ['light', 'dark']) els[`theme-${name}`].setAttribute('aria-pressed', String(name === theme));
  try { localStorage.setItem('calltree-theme', theme); } catch { /* Theme still applies for this session. */ }
}
function setEditing(value) {
  editing = value;
  els['mode-read'].setAttribute('aria-pressed', String(!editing));
  els['mode-edit'].setAttribute('aria-pressed', String(editing));
  els.title.readOnly = !editing;
  els.source.readOnly = !editing;
  els['delete-note'].hidden = !editing;
  els['add-root'].hidden = !editing;
  renderDetails();
  if (current && mode === 'tree') renderTree();
}
function showToast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3500);
}
async function request(url, options = {}) {
  const headers = options.body ? { 'Content-Type': 'application/json', ...options.headers } : options.headers;
  const response = await fetch(url, { ...options, headers });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败');
  return data;
}
function dirty() { return current && (els.title.value !== current.title || els.source.value !== current.content || JSON.stringify(details) !== JSON.stringify(noteDetails(current))); }
function setSourceError(message = '') {
  sourceValid = !message;
  els['source-error'].textContent = message;
}
function updateNodeCount() { els['node-count'].textContent = `${countNodes(nodes)} 个节点`; }
function updateStatus() {
  const changed = Boolean(dirty());
  els['save-status'].classList.toggle('dirty', changed);
  els['save-status-text'].textContent = saving ? '正在保存' : changed ? '未保存' : '已保存';
  els.save.disabled = !current || !changed || !sourceValid || !els.title.value.trim() || saving;
  els['breadcrumb-title'].textContent = current ? (els.title.value.trim() || '未命名笔记') : '我的笔记';
}
function confirmAction(title, message, confirmLabel) {
  const dialog = els['confirm-dialog'];
  if (dialog.open) return Promise.resolve(false);
  els['confirm-title'].textContent = title;
  els['confirm-message'].textContent = message;
  els['confirm-submit'].textContent = confirmLabel;
  dialog.returnValue = '';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal();
  });
}
async function mayLeave() {
  return !dirty() || await confirmAction('放弃未保存的修改？', '当前笔记有未保存的修改，离开后这些修改将丢失。', '放弃修改');
}
function closeSidebar() { els.sidebar.classList.remove('open'); }
function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `更新于 ${new Intl.DateTimeFormat('zh-CN', { year:'numeric', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }).format(date)}`;
}
function renderList() {
  els['note-count'].textContent = notes.length;
  els['note-list'].replaceChildren();
  const keyword = els.search.value.trim().toLowerCase();
  const filtered = notes.filter(note => note.title.toLowerCase().includes(keyword));
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'no-results';
    empty.textContent = keyword ? '没有找到匹配的笔记' : '还没有笔记';
    els['note-list'].append(empty);
  }
  for (const note of filtered) {
    const item = document.createElement('div');
    item.className = `note-item${current?.id === note.id ? ' active' : ''}`;
    const button = document.createElement('button');
    button.className = 'note-select';
    button.title = note.title;
    button.append(icon('file-text'));
    const name = document.createElement('span'); name.textContent = note.title; button.append(name);
    if (current?.id === note.id) { const dot = document.createElement('span'); dot.className = 'item-dot'; button.append(dot); }
    button.addEventListener('click', () => openNote(note.id));
    const remove = actionButton('trash-2', `删除笔记：${note.title}`, () => deleteNote(note), true);
    remove.classList.add('note-delete');
    item.append(button, remove);
    els['note-list'].append(item);
  }
  icons();
}
async function loadList() { notes = await request('/api/notes'); renderList(); }
function setMode(next) {
  if (next === 'tree' && !sourceValid) { els.source.focus(); showToast('请先修正大纲格式'); return; }
  if (next !== 'tree') closeNodeSearch();
  mode = next;
  els['tree-panel'].hidden = next !== 'tree';
  els['source-panel'].hidden = next !== 'source';
  for (const name of ['tree','source']) {
    const active = name === next;
    els[`${name}-tab`].classList.toggle('active', active);
    els[`${name}-tab`].setAttribute('aria-selected', String(active));
  }
  els['expand-all'].disabled = next !== 'tree';
  els['collapse-all'].disabled = next !== 'tree';
  els['collapse-others'].disabled = next !== 'tree' || !selectedNode;
  els['node-search-toggle'].disabled = next !== 'tree';
  if (next === 'tree') renderTree();
}
function displayNote(note) {
  closeNodeSearch(); selectedNode = null;
  current = note;
  details = noteDetails(note);
  nodes = parseOutline(note.content);
  collapsed = new Set();
  setSourceError();
  els.title.value = note.title;
  els.source.value = note.content;
  els['updated-at'].textContent = formatDate(note.updatedAt);
  els['file-indicator'].textContent = note.contentFile;
  els.editor.hidden = false;
  els['empty-state'].hidden = true;
  renderDetails(); setMode('tree'); renderList(); updateStatus(); closeSidebar();
}
function displayEmpty() {
  closeNodeSearch(); selectedNode = null;
  current = null; nodes = []; els.editor.hidden = true; els['empty-state'].hidden = false;
  renderList(); updateStatus(); closeSidebar();
}
async function openNote(id) {
  if (current?.id === id) { closeSidebar(); return; }
  if (!await mayLeave()) return;
  try { displayNote(await request(`/api/notes/${id}`)); } catch (error) { showToast(error.message); }
}
async function createNote() {
  if (!await mayLeave()) return;
  try {
    const note = await request('/api/notes', { method:'POST', body:JSON.stringify({ title:'未命名笔记', content:'' }) });
    await loadList(); displayNote(note); setEditing(true); els.title.focus(); els.title.select();
  } catch (error) { showToast(error.message); }
}
async function saveNote() {
  if (!current || !sourceValid || !els.title.value.trim() || saving) return;
  saving = true; updateStatus();
  const id = current.id;
  const snapshot = { title: els.title.value.trim(), content: els.source.value, details: structuredClone(details) };
  try {
    const saved = await request(`/api/notes/${id}`, { method:'PUT', body:JSON.stringify(snapshot) });
    if (current?.id === id) {
      if (els.title.value.trim() === snapshot.title) els.title.value = snapshot.title;
      current = saved;
      els['updated-at'].textContent = formatDate(saved.updatedAt);
      els['file-indicator'].textContent = saved.contentFile;
    }
    await loadList();
    showToast('笔记已保存');
  } catch (error) { showToast(error.message); }
  finally { saving = false; updateStatus(); }
}
async function deleteNote(note) {
  if (!note || !await confirmAction('删除笔记？', `确定删除「${note.title}」吗？此操作会删除对应的元数据和正文文件。${current?.id === note.id && dirty() ? '未保存的修改也将丢失。' : ''}`, '删除笔记')) return;
  try {
    await request(`/api/notes/${note.id}`, { method:'DELETE' });
    const wasCurrent = current?.id === note.id;
    if (wasCurrent) current = null;
    await loadList();
    if (wasCurrent && !current) {
      if (notes.length) displayNote(await request(`/api/notes/${notes[0].id}`)); else displayEmpty();
    }
    showToast('笔记已删除');
  } catch (error) { showToast(error.message); }
}
function syncTree() {
  els.source.value = serializeOutline(nodes);
  setSourceError();
  updateNodeCount();
  updateStatus();
  if (!els['node-search-panel'].hidden) renderNodeSearch();
}
function closeNodeSearch() {
  els['node-search-panel'].hidden = true;
  els['node-search-toggle'].setAttribute('aria-expanded', 'false');
  els['node-search'].value = '';
  els['node-search-results'].replaceChildren();
  els['node-search-status'].textContent = '';
}
function renderNodeSearch() {
  const keyword = els['node-search'].value.trim().toLowerCase();
  const results = [];
  const visit = (items, ancestors) => items.forEach(node => {
    if (keyword && node.text.toLowerCase().includes(keyword)) results.push({ node, ancestors });
    visit(node.children, [...ancestors, node]);
  });
  visit(nodes, []);
  els['node-search-results'].replaceChildren();
  els['node-search-status'].textContent = keyword ? (results.length ? `找到 ${results.length} 个节点` : '没有找到匹配的节点') : '输入关键词搜索节点';
  for (const { node, ancestors } of results) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'node-search-result';
    const text = document.createElement('span'); text.className = 'node-search-result-text'; text.textContent = node.text;
    const path = document.createElement('span'); path.className = 'node-search-result-path'; path.textContent = ancestors.length ? ancestors.map(parent => parent.text).join(' / ') : '根节点';
    button.append(text, path);
    button.addEventListener('click', () => {
      ancestors.forEach(parent => collapsed.delete(parent));
      selectedNode = node;
      closeNodeSearch();
      renderTree(undefined, true);
    });
    els['node-search-results'].append(button);
  }
}
function actionButton(name, label, action, isDanger = false) {
  const button = document.createElement('button');
  button.className = `icon-button${isDanger ? ' danger-icon' : ''}`;
  button.type = 'button'; button.title = label; button.setAttribute('aria-label', label);
  button.append(icon(name)); button.addEventListener('click', action); return button;
}
function renderNodeText(element, value) {
  const parts = splitNodeComment(value);
  element.replaceChildren(document.createTextNode(parts.text));
  if (parts.comment) {
    const comment = document.createElement('span'); comment.className = 'node-comment'; comment.textContent = parts.comment;
    element.append(comment);
  }
}
function updateRowSelection(row, node) {
  const selected = node === selectedNode;
  row.classList.toggle('tree-row-selected', selected);
  row.setAttribute('aria-label', `${selected ? '已选中节点' : '节点'}：${node.text}`);
}
function selectNode(node, row) {
  const previous = els.tree.querySelector('.tree-row-selected');
  if (previous && previous !== row) {
    previous.classList.remove('tree-row-selected');
    previous.setAttribute('aria-label', previous.getAttribute('aria-label').replace(/^已选中节点：/, '节点：'));
  }
  selectedNode = node;
  updateRowSelection(row, node);
  els['collapse-others'].disabled = false;
}
function containsNode(node, target) {
  return node === target || node.children.some(child => containsNode(child, target));
}
function renderTree(focusNode, locate = false) {
  els.tree.replaceChildren();
  function build(items) {
    const list = document.createElement('ul'); list.className = 'tree-list';
    items.forEach((node, index) => {
      const li = document.createElement('li');
      const row = document.createElement('div'); row.className = 'tree-row';
      row.tabIndex = 0; row.setAttribute('role', 'group'); updateRowSelection(row, node);
      row.addEventListener('click', event => { if (!event.target.closest('button')) selectNode(node, row); });
      row.addEventListener('keydown', event => { if (event.target === row && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); selectNode(node, row); } });
      const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'tree-toggle';
      if (node.children.length) {
        const isCollapsed = collapsed.has(node);
        toggle.title = isCollapsed ? '展开' : '收起'; toggle.setAttribute('aria-label', toggle.title); toggle.setAttribute('aria-expanded', String(!isCollapsed));
        toggle.append(icon(isCollapsed ? 'chevron-right' : 'chevron-down'));
        toggle.addEventListener('click', () => { isCollapsed ? collapsed.delete(node) : collapsed.add(node); renderTree(); });
      } else {
        toggle.disabled = true; toggle.setAttribute('aria-label', '无子节点');
        const dot = document.createElement('span'); dot.className = 'leaf-dot'; toggle.append(dot);
      }
      const text = document.createElement('div'); text.className = 'node-text'; text.contentEditable = String(editing); text.spellcheck = false; renderNodeText(text, node.text);
      if (editing) { text.setAttribute('role', 'textbox'); text.setAttribute('aria-label', '节点内容'); text.addEventListener('focus', () => selectNode(node, row)); }
      text.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); text.blur(); } });
      text.addEventListener('paste', event => { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain').replace(/[\r\n]+/g, ' ')); });
      text.addEventListener('input', () => { node.text = text.textContent.replace(/[\r\n]+/g, ' '); updateRowSelection(row, node); if (node.text.trim()) syncTree(); else { setSourceError('节点内容不能为空'); updateStatus(); if (!els['node-search-panel'].hidden) renderNodeSearch(); } });
      text.addEventListener('blur', () => { if (!node.text.trim()) node.text = '新节点'; updateRowSelection(row, node); renderNodeText(text, node.text); syncTree(); });
      row.append(toggle, text);
      if (editing) {
        const actions = document.createElement('div'); actions.className = 'tree-actions';
        actions.append(actionButton('plus', '添加子节点', () => { const child = { text:'新节点', children:[] }; node.children.push(child); collapsed.delete(node); syncTree(); renderTree(child); }));
        actions.append(actionButton('trash-2', '删除节点', async () => { if (node.children.length && !await confirmAction('删除节点？', '此节点及其所有子节点都会被删除。', '删除节点')) return; if (containsNode(node, selectedNode)) selectedNode = null; items.splice(index, 1); syncTree(); renderTree(); }, true));
        row.append(actions);
      }
      li.append(row);
      if (node.children.length && !collapsed.has(node)) li.append(build(node.children));
      list.append(li);
      if (node === focusNode) requestAnimationFrame(() => { text.focus(); const range = document.createRange(); range.selectNodeContents(text); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); });
    });
    return list;
  }
  els.tree.append(build(nodes));
  els['collapse-others'].disabled = mode !== 'tree' || !selectedNode;
  if (selectedNode && locate) {
    const row = els.tree.querySelector('.tree-row-selected');
    if (row) { row.scrollIntoView({ block:'center', inline:'nearest' }); row.focus({ preventScroll:true }); }
  }
  updateNodeCount();
  icons();
}
function setCollapsedAll(shouldCollapse) {
  collapsed = new Set();
  if (shouldCollapse) {
    const visit = items => items.forEach(node => {
      if (node.children.length) collapsed.add(node);
      visit(node.children);
    });
    visit(nodes);
  }
  renderTree();
}
function collapseOtherNodes() {
  if (!selectedNode) return;
  const path = [];
  function findPath(items) {
    for (const node of items) {
      path.push(node);
      if (node === selectedNode || findPath(node.children)) return true;
      path.pop();
    }
    return false;
  }
  if (!findPath(nodes)) { selectedNode = null; renderTree(); return; }
  const keepOpen = new Set(path);
  collapsed = new Set();
  const visit = items => items.forEach(node => {
    if (node.children.length && !keepOpen.has(node)) collapsed.add(node);
    visit(node.children);
  });
  visit(nodes);
  renderTree();
}
els.title.addEventListener('input', updateStatus);
els['mode-read'].addEventListener('click', () => setEditing(false));
els['mode-edit'].addEventListener('click', () => setEditing(true));
setEditing(false);
els['theme-light'].addEventListener('click', () => setTheme('light'));
els['theme-dark'].addEventListener('click', () => setTheme('dark'));
setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
els.source.addEventListener('input', () => {
  selectedNode = null;
  els['collapse-others'].disabled = true;
  try { nodes = parseOutline(els.source.value); collapsed = new Set(); setSourceError(); updateNodeCount(); }
  catch (error) { setSourceError(error.message); }
  updateStatus();
});
els.search.addEventListener('input', renderList);
els['node-search-toggle'].addEventListener('click', () => {
  if (!els['node-search-panel'].hidden) { closeNodeSearch(); return; }
  els['node-search-panel'].hidden = false;
  els['node-search-toggle'].setAttribute('aria-expanded', 'true');
  renderNodeSearch(); els['node-search'].focus();
});
els['node-search-close'].addEventListener('click', () => { closeNodeSearch(); els['node-search-toggle'].focus(); });
els['node-search'].addEventListener('input', renderNodeSearch);
els['node-search'].addEventListener('keydown', event => {
  if (event.key === 'ArrowDown') { const first = els['node-search-results'].querySelector('button'); if (first) { event.preventDefault(); first.focus(); } }
  if (event.key === 'Enter') { const first = els['node-search-results'].querySelector('button'); if (first) { event.preventDefault(); first.click(); } }
});
els['node-search-panel'].addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); closeNodeSearch(); els['node-search-toggle'].focus(); }
});
els['new-note'].addEventListener('click', createNote); els['empty-create'].addEventListener('click', createNote);
els.save.addEventListener('click', saveNote); els['delete-note'].addEventListener('click', () => deleteNote(current));
els['tree-tab'].addEventListener('click', () => setMode('tree')); els['source-tab'].addEventListener('click', () => setMode('source'));
els['expand-all'].addEventListener('click', () => setCollapsedAll(false)); els['collapse-all'].addEventListener('click', () => setCollapsedAll(true));
els['collapse-others'].addEventListener('click', collapseOtherNodes);
els['add-root'].addEventListener('click', () => { const node = { text:'新节点', children:[] }; nodes.push(node); syncTree(); renderTree(node); });
els['open-sidebar'].addEventListener('click', () => els.sidebar.classList.add('open')); els['close-sidebar'].addEventListener('click', closeSidebar); els['sidebar-backdrop'].addEventListener('click', closeSidebar);
document.addEventListener('keydown', event => {
  if (els['confirm-dialog'].open) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!els.save.disabled) saveNote(); }
  if (event.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.activeElement.isContentEditable) { event.preventDefault(); els.search.focus(); }
  if (event.key.toLowerCase() === 'n' && !event.ctrlKey && !event.metaKey && !event.altKey && !/INPUT|TEXTAREA/.test(document.activeElement.tagName) && !document.activeElement.isContentEditable) createNote();
});
try { await loadList(); if (notes.length) displayNote(await request(`/api/notes/${notes[0].id}`)); else displayEmpty(); }
catch (error) { displayEmpty(); showToast(`加载失败：${error.message}`); }
icons();
