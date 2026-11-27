import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseOutline } from './public/outline.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.NOTES_DIR || path.join(root, 'data'));
const counterFile = path.join(dataDir, '.last-id');
const port = Number(process.env.PORT || 3000);
const BODY_LIMIT = 1024 * 1024;
const NOTE_ID_PATTERN = /^\d{3,}$/u;
const NOTE_FILE_PATTERN = /^\d{3,}_.+\.json$/u;
const example = `- AnnotationConfigApplicationContext(AppConfig.class)
  - this()
    - GenericApplicationContext()
      - beanFactory = new DefaultListableBeanFactory()
    - new AnnotatedBeanDefinitionReader(this)
      - registerAnnotationConfigProcessors(registry)
        - registerPostProcessor(...)
          - registry.registerBeanDefinition(...)
            - beanFactory.registerBeanDefinition(...)
              - beanDefinitionMap.put(...)
  - register(AppConfig.class)
  - refresh()
    - invokeBeanFactoryPostProcessors(beanFactory)
    - finishBeanFactoryInitialization(beanFactory)`;

const staticFiles = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/outline.js': ['public/outline.js', 'text/javascript; charset=utf-8'],
  '/lucide.js': ['node_modules/lucide/dist/umd/lucide.min.js', 'text/javascript; charset=utf-8']
};

function error(message, status) {
  return Object.assign(new Error(message), { status });
}

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}

function assertNoteId(id) {
  const numericId = Number(id);
  if (!NOTE_ID_PATTERN.test(id) || !Number.isSafeInteger(numericId) || numericId < 1 || String(numericId).padStart(3, '0') !== id) {
    throw error('无效的笔记 ID', 400);
  }
}

function safeTitle(title) {
  const normalized = title.normalize('NFC').replace(/[\s\u0000-\u001f\u007f<>:"/\\|?*-]+/gu, '_').replace(/^[.]+|[.]+$/g, '');
  let result = '';
  for (const character of normalized) {
    if (Buffer.byteLength(result + character, 'utf8') > 160) break;
    result += character;
  }
  return result || '笔记';
}

function fileBase(id, title) {
  assertNoteId(id);
  return `${id}_${safeTitle(title)}`;
}

function filesForBase(base) {
  return {
    metadata: path.join(dataDir, `${base}.json`),
    content: path.join(dataDir, `${base}.md`),
    base
  };
}

async function findNoteFiles(id) {
  assertNoteId(id);
  const matches = (await fs.readdir(dataDir)).filter(name => name.startsWith(`${id}_`) && name.endsWith('.json'));
  if (matches.length === 0) throw error('笔记不存在', 404);
  if (matches.length > 1) throw new Error(`笔记 ${id} 存在多个元数据文件`);
  return filesForBase(matches[0].slice(0, -'.json'.length));
}

function fileId(file) {
  const match = /^(\d{3,})_.+\.(?:json|md)$/u.exec(file);
  return match ? Number(match[1]) : 0;
}

async function nextId() {
  const next = await readLastId() + 1;
  if (!Number.isSafeInteger(next)) throw new Error('笔记序号已用尽');
  await writeFileAtomically(counterFile, `${next}\n`);
  return String(next).padStart(3, '0');
}

async function readLastId() {
  const value = (await fs.readFile(counterFile, 'utf8')).trim();
  const id = Number(value);
  if (!/^(?:0|[1-9]\d*)$/u.test(value) || !Number.isSafeInteger(id)) {
    throw new Error('笔记序号文件无效');
  }
  return id;
}

async function initializeCounter() {
  try {
    await readLastId();
  } catch (cause) {
    if (cause.code !== 'ENOENT') throw cause;
    const files = await fs.readdir(dataDir);
    if (files.some(file => /^\.allocated-\d{3,}$/u.test(file))) {
      throw new Error('缺少 .last-id，且存在旧序号标记；请从备份恢复 .last-id 后再启动');
    }
    const lastId = files.reduce((max, file) => Math.max(max, fileId(file)), 0);
    if (!Number.isSafeInteger(lastId)) throw new Error('笔记序号已用尽');
    await writeFileAtomically(counterFile, `${lastId}\n`);
  }
}

function metadataFor(note) {
  return { id: note.id, title: note.title, updatedAt: note.updatedAt };
}

function metadataText(note) {
  const { id, title, updatedAt, details } = note;
  return `${JSON.stringify({ id, title, updatedAt, details }, null, 2)}\n`;
}

async function writeNewNote(note) {
  const files = filesForBase(fileBase(note.id, note.title));
  await fs.writeFile(files.content, note.content, { encoding: 'utf8', flag: 'wx' });
  try {
    await fs.writeFile(files.metadata, metadataText(note), { encoding: 'utf8', flag: 'wx' });
  } catch (cause) {
    await fs.unlink(files.content).catch(() => {});
    throw cause;
  }
  return { ...note, contentFile: `${files.base}.md` };
}

async function createNote(data) {
  return writeNewNote({ id: await nextId(), ...data, details: data.details ?? { source: '' }, updatedAt: new Date().toISOString() });
}

async function readMetadataFile(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function readNoteFiles(files) {
  const [metadata, content] = await Promise.all([
    readMetadataFile(files.metadata),
    fs.readFile(files.content, 'utf8')
  ]);
  return { ...metadata, content, contentFile: `${files.base}.md` };
}

async function readNote(id) {
  return readNoteFiles(await findNoteFiles(id));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw error('笔记不能超过 1 MB', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw error('请求格式错误', 400);
  }
}

function validate(data) {
  const title = typeof data?.title === 'string' ? data.title.trim() : '';
  if (!title || title.length > 100 || /[\r\n]/u.test(data.title)) {
    throw error('标题不能为空或超过 100 个字符', 400);
  }
  if (typeof data.content !== 'string') throw error('笔记内容格式错误', 400);
  try {
    parseOutline(data.content);
  } catch (cause) {
    throw Object.assign(cause, { status: 400 });
  }
  const result = { title, content: data.content.replace(/\r\n?/gu, '\n') };
  if (data.details !== undefined) {
    const details = data.details;
    if (!details || typeof details !== 'object' || Array.isArray(details) ||
        Object.keys(details).length !== 1 || typeof details.source !== 'string' ||
        details.source.length > 200 || /[\r\n]/u.test(details.source)) {
      throw error('补充信息格式错误', 400);
    }
    result.details = { source: details.source };
  }
  return result;
}

async function writeFileAtomically(target, content) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, content, 'utf8');
    await fs.rename(temporary, target);
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
}

async function updateNote(note, previous, oldFiles) {
  const newFiles = filesForBase(fileBase(note.id, note.title));
  if (oldFiles.base === newFiles.base) {
    await writeFileAtomically(oldFiles.content, note.content);
    try {
      await writeFileAtomically(oldFiles.metadata, metadataText(note));
    } catch (cause) {
      await writeFileAtomically(oldFiles.content, previous.content);
      throw cause;
    }
  } else {
    await writeNewNote(note);
    try {
      await fs.unlink(oldFiles.metadata);
    } catch (cause) {
      await Promise.all([
        fs.unlink(newFiles.metadata).catch(() => {}),
        fs.unlink(newFiles.content).catch(() => {})
      ]);
      throw cause;
    }
    await fs.unlink(oldFiles.content);
  }
  return { ...note, contentFile: `${newFiles.base}.md` };
}

let pendingOperation = Promise.resolve();
// Keep readers and writers from observing a partially updated file pair.
function withStorageLock(operation) {
  const current = pendingOperation.catch(() => {}).then(operation);
  pendingOperation = current;
  return current;
}

async function listNotes() {
  const files = (await fs.readdir(dataDir)).filter(name => NOTE_FILE_PATTERN.test(name));
  return Promise.all(files.map(async name => metadataFor(await readMetadataFile(path.join(dataDir, name)))));
}

async function api(req, res, pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length === 2) {
    if (req.method === 'GET') {
      const notes = await withStorageLock(listNotes);
      return send(res, 200, notes.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    }
    if (req.method === 'POST') {
      const data = validate(await readBody(req));
      return send(res, 201, await withStorageLock(() => createNote(data)));
    }
  }
  if (parts.length === 3) {
    const id = parts[2];
    if (req.method === 'GET') return send(res, 200, await withStorageLock(() => readNote(id)));
    if (req.method === 'PUT') {
      const data = validate(await readBody(req));
      const note = await withStorageLock(async () => {
        const files = await findNoteFiles(id);
        const previous = await readNoteFiles(files);
        return updateNote({ id, title: data.title, content: data.content, details: data.details ?? previous.details, updatedAt: new Date().toISOString() }, previous, files);
      });
      return send(res, 200, note);
    }
    if (req.method === 'DELETE') {
      await withStorageLock(async () => {
        const files = await findNoteFiles(id);
        await readNoteFiles(files);
        await fs.unlink(files.metadata);
        await fs.unlink(files.content);
      });
      return send(res, 200, { deleted: true });
    }
  }
  send(res, 404, { error: '接口不存在' });
}

async function initialize() {
  await fs.mkdir(dataDir, { recursive: true });
  await initializeCounter();
  const marker = path.join(dataDir, '.initialized');
  try {
    await fs.access(marker);
  } catch (cause) {
    if (cause.code !== 'ENOENT') throw cause;
    const files = await fs.readdir(dataDir);
    if (!files.some(name => name.endsWith('.json'))) await createNote({ title: 'Spring 容器启动流程', content: example });
    await fs.writeFile(marker, '', { flag: 'a' });
  }
}

await initialize();

const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/api/notes' || pathname.startsWith('/api/notes/')) return await api(req, res, pathname);
    if (req.method !== 'GET' || !staticFiles[pathname]) return send(res, 404, { error: '页面不存在' });
    const [file, type] = staticFiles[pathname];
    const content = await fs.readFile(path.join(root, file));
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end(content);
  } catch (cause) {
    console.error(cause);
    send(res, cause.status || 500, { error: cause.status ? cause.message : '服务器错误，请查看终端日志' });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`Calltree Notes: http://127.0.0.1:${port}\n笔记目录: ${dataDir}`));
