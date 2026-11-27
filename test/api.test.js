import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';

test('笔记文件的创建、读取、修改、校验和删除', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'calltree-test-'));
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  let child;
  async function startServer() {
    child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT:String(port), NOTES_DIR:dir, TZ:'Asia/Shanghai' }, stdio:['ignore','pipe','pipe'] });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('服务启动超时')), 5000);
      child.stdout.once('data', () => { clearTimeout(timeout); resolve(); });
      child.once('exit', code => { clearTimeout(timeout); reject(new Error(`服务退出: ${code}`)); });
    });
  }
  try {
    await startServer();
    const base = `http://127.0.0.1:${port}/api/notes`;
    const send = (url, method, body) => fetch(url, { method, headers:{ 'Content-Type':'application/json' }, body:body === undefined ? undefined : JSON.stringify(body) });
    const initial = await (await fetch(base)).json();
    assert.equal(initial.length, 1);
    assert.equal(initial[0].id, '001');
    assert.deepEqual((await (await fetch(`${base}/001`)).json()).details, { source:'' });
    assert.equal(await fs.readFile(path.join(dir, '.last-id'), 'utf8'), '1\n');
    assert.match(await fs.readFile(path.join(dir, '001_Spring_容器启动流程.md'), 'utf8'), /^- AnnotationConfigApplicationContext/);
    assert.equal((await fetch(`${base}/d053fc12-1df0-4e2d-a605-abfbf7532a44`)).status, 400);
    const created = await (await send(base, 'POST', { title:'测试', content:'- root\n  - child' })).json();
    assert.equal(created.id, '002');
    assert.equal(created.contentFile, '002_测试.md');
    assert.match(created.updatedAt, /^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.equal((await fs.readdir(dir)).filter(file => file.endsWith('.json')).length, 2);
    assert.equal((await fs.readdir(dir)).filter(file => file.endsWith('.md')).length, 2);
    const metadata = JSON.parse(await fs.readFile(path.join(dir, '002_测试.json'), 'utf8'));
    assert.deepEqual(Object.keys(metadata).sort(), ['details', 'id', 'title', 'updatedAt']);
    assert.deepEqual(metadata.details, { source:'' });
    assert.equal(await fs.readFile(path.join(dir, '002_测试.md'), 'utf8'), '- root\n  - child');
    assert.equal((await (await fetch(`${base}/${created.id}`)).json()).title, '测试');
    const withComments = '- root # 注释\n  - child // 说明\n  - C# https://example.com';
    assert.equal((await send(`${base}/${created.id}`, 'PUT', { title:'测试', content:withComments })).status, 200);
    assert.equal(await fs.readFile(path.join(dir, '002_测试.md'), 'utf8'), withComments);
    assert.equal((await (await fetch(`${base}/${created.id}`)).json()).content, withComments);
    const details = { source:'Spring Framework 5.3.39, jdk8' };
    assert.equal((await send(`${base}/${created.id}`, 'PUT', { title:'测试', content:'- root\n  - child', details })).status, 200);
    const enriched = await (await fetch(`${base}/${created.id}`)).json();
    assert.deepEqual(enriched.details, details);
    for (const invalidDetails of [null, {}, [], { source:5 }, { source:'a\nb' }, { source:'x'.repeat(201) }, { ...details, project:'Spring' }]) {
      assert.equal((await send(`${base}/${created.id}`, 'PUT', { title:'测试', content:'- changed', details:invalidDetails })).status, 400);
    }
    assert.deepEqual((await (await fetch(`${base}/${created.id}`)).json()).details, details);
    for (const id of ['000', '0001', '1', '9007199254740992']) {
      assert.equal((await fetch(`${base}/${id}`)).status, 400);
    }
    assert.equal((await send(base, 'POST', null)).status, 400);
    assert.equal((await fetch(base, { method:'POST', body:'x'.repeat(1024 * 1024 + 1) })).status, 413);
    const invalid = await send(`${base}/${created.id}`, 'PUT', { title:'测试', content:'- root\n    - bad' });
    assert.equal(invalid.status, 400);
    assert.equal((await (await fetch(`${base}/${created.id}`)).json()).content, '- root\n  - child');
    const sameTitle = await send(`${base}/${created.id}`, 'PUT', { title:'测试', content:'- 中文\r\n  - child' });
    assert.equal(sameTitle.status, 200);
    assert.equal(await fs.readFile(path.join(dir, '002_测试.md'), 'utf8'), '- 中文\n  - child');
    const payload = Buffer.from(JSON.stringify({ title:'测试', content:'- 中文' }));
    const split = payload.indexOf(Buffer.from('文')) + 1;
    const streamed = await new Promise((resolve, reject) => {
      const request = http.request(`${base}/${created.id}`, { method:'PUT' }, response => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      request.on('error', reject);
      request.write(payload.subarray(0, split));
      setTimeout(() => request.end(payload.subarray(split)), 10);
    });
    assert.equal(streamed, 200);
    assert.equal(await fs.readFile(path.join(dir, '002_测试.md'), 'utf8'), '- 中文');
    const occupied = path.join(dir, '002_占用.md');
    await fs.writeFile(occupied, 'existing');
    assert.equal((await send(`${base}/${created.id}`, 'PUT', { title:'占用', content:'- new' })).status, 500);
    assert.equal(await fs.readFile(occupied, 'utf8'), 'existing');
    assert.equal((await (await fetch(`${base}/${created.id}`)).json()).content, '- 中文');
    await fs.unlink(occupied);
    const updated = await send(`${base}/${created.id}`, 'PUT', { title:'更新', content:'- updated' });
    assert.equal(updated.status, 200);
    const renamedMetadata = JSON.parse(await fs.readFile(path.join(dir, '002_更新.json'), 'utf8'));
    assert.equal(renamedMetadata.title, '更新');
    assert.deepEqual(renamedMetadata.details, details);
    assert.equal(await fs.readFile(path.join(dir, '002_更新.md'), 'utf8'), '- updated');
    await assert.rejects(fs.access(path.join(dir, '002_测试.json')), { code:'ENOENT' });
    await assert.rejects(fs.access(path.join(dir, '002_测试.md')), { code:'ENOENT' });
    const updates = await Promise.all(Array.from({ length:8 }, (_, i) =>
      send(`${base}/${created.id}`, 'PUT', { title:`标题 ${i}`, content:`- 正文 ${i}` })));
    assert.ok(updates.every(response => response.status === 200));
    const final = await (await fetch(`${base}/${created.id}`)).json();
    assert.equal(final.title.replace('标题', '正文'), final.content.slice(2));
    assert.equal((await send(`${base}/${created.id}`, 'DELETE')).status, 200);
    assert.equal((await fetch(`${base}/${created.id}`)).status, 404);
    await assert.rejects(fs.access(path.join(dir, final.contentFile)), { code:'ENOENT' });
    await assert.rejects(fs.access(path.join(dir, final.contentFile.replace(/\.md$/, '.json'))), { code:'ENOENT' });
    const concurrent = await Promise.all(Array.from({ length:8 }, (_, i) =>
      send(base, 'POST', { title:`并发 ${i}`, content:`- ${i}` }).then(response => response.json())));
    assert.equal(new Set(concurrent.map(note => note.id)).size, concurrent.length);
    assert.deepEqual(concurrent.map(note => note.id).sort(), ['003','004','005','006','007','008','009','010']);
    const loaded = await Promise.all(concurrent.map(note => fetch(`${base}/${note.id}`).then(response => response.json())));
    assert.deepEqual(loaded.map(note => note.content), concurrent.map(note => note.content));
    const special = await (await send(base, 'POST', { title:' 空 格-横线 /:*?😀 ', content:'- x', details })).json();
    assert.equal(special.contentFile, '011_空_格_横线_😀.md');
    assert.deepEqual(special.details, details);
    assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, '011_空_格_横线_😀.json'), 'utf8')).details, details);
    assert.equal((await (await fetch(`${base}/${special.id}`)).json()).title, '空 格-横线 /:*?😀');
    const sameFilename = await (await send(`${base}/${special.id}`, 'PUT', { title:'空 格 横线 /:*?😀', content:'- y' })).json();
    assert.equal(sameFilename.contentFile, special.contentFile);
    assert.equal((await (await fetch(`${base}/${special.id}`)).json()).content, '- y');
    assert.equal((await send(`${base}/${special.id}`, 'DELETE')).status, 200);
    const afterDeletion = await (await send(base, 'POST', { title:'下一篇', content:'' })).json();
    assert.equal(afterDeletion.id, '012');
    assert.equal((await send(`${base}/${afterDeletion.id}`, 'DELETE')).status, 200);
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    await startServer();
    const afterRestart = await (await send(base, 'POST', { title:'重启后', content:'' })).json();
    assert.equal(afterRestart.id, '013');
    const counterFile = path.join(dir, '.last-id');
    assert.equal(await fs.readFile(counterFile, 'utf8'), '13\n');
    assert.deepEqual((await fs.readdir(dir)).filter(file => file.startsWith('.allocated-')), []);
    await fs.writeFile(counterFile, 'invalid\n');
    assert.equal((await send(base, 'POST', { title:'无效序号', content:'' })).status, 500);
    assert.equal(await fs.readFile(counterFile, 'utf8'), 'invalid\n');
    await fs.writeFile(counterFile, `${Number.MAX_SAFE_INTEGER}\n`);
    assert.equal((await send(base, 'POST', { title:'序号用尽', content:'' })).status, 500);
    assert.equal(await fs.readFile(counterFile, 'utf8'), `${Number.MAX_SAFE_INTEGER}\n`);
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    await fs.unlink(counterFile);
    await fs.writeFile(path.join(dir, '.allocated-999'), '');
    child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT:String(port), NOTES_DIR:dir }, stdio:['ignore','pipe','pipe'] });
    let startupError = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { startupError += chunk; });
    const exitCode = await new Promise(resolve => child.once('close', resolve));
    assert.notEqual(exitCode, 0);
    assert.match(startupError, /缺少 \.last-id.*旧序号标记/u);
    await assert.rejects(fs.access(counterFile), { code:'ENOENT' });
    await fs.writeFile(counterFile, '999\n');
    await startServer();
    const after999 = await (await send(base, 'POST', { title:'超过三位', content:'' })).json();
    assert.equal(after999.id, '1000');
    assert.equal(await fs.readFile(counterFile, 'utf8'), '1000\n');
    assert.deepEqual((await fs.readdir(dir)).filter(file => file.startsWith('.allocated-')), ['.allocated-999']);
    child.kill();
    await new Promise(resolve => child.once('exit', resolve));
    await fs.unlink(counterFile);
    await fs.unlink(path.join(dir, '.allocated-999'));
    await startServer();
    assert.equal(await fs.readFile(counterFile, 'utf8'), '1000\n');
    const afterRecovery = await (await send(base, 'POST', { title:'根据现有文件恢复', content:'' })).json();
    assert.equal(afterRecovery.id, '1001');
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise(resolve => child.once('exit', resolve));
    }
    await fs.rm(dir, { recursive:true, force:true });
  }
});
