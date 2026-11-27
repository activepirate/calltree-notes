export function parseOutline(text) {
  const roots = [];
  const stack = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim()) continue;
    const match = /^( *)(?:- )(.*)$/.exec(line);
    if (!match) throw new Error(`第 ${index + 1} 行：请使用空格缩进，并以「- 」开头`);
    if (match[1].length % 2 !== 0) throw new Error(`第 ${index + 1} 行：每一级需要两个空格缩进`);
    const level = match[1].length / 2;
    if (level > stack.length) throw new Error(`第 ${index + 1} 行：缩进不能跳过层级`);
    if (!match[2].trim()) throw new Error(`第 ${index + 1} 行：节点内容不能为空`);
    const node = { text: match[2], children: [] };
    if (level === 0) roots.push(node);
    else stack[level - 1].children.push(node);
    stack.length = level;
    stack.push(node);
  }
  return roots;
}

export function serializeOutline(nodes) {
  const lines = [];
  function visit(items, depth) {
    for (const node of items) {
      lines.push(`${'  '.repeat(depth)}- ${node.text}`);
      visit(node.children, depth + 1);
    }
  }
  visit(nodes, 0);
  return lines.join('\n');
}

export function splitNodeComment(text) {
  const match = /[ \t]+(?=#|\/\/)/.exec(text);
  if (!match || !text.slice(0, match.index).trim()) return { text, comment: '' };
  const start = match.index + match[0].length;
  return { text: text.slice(0, start), comment: text.slice(start) };
}

export function countNodes(nodes) {
  return nodes.reduce((count, node) => count + 1 + countNodes(node.children), 0);
}
