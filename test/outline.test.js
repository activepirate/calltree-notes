import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOutline, serializeOutline, countNodes, splitNodeComment } from '../public/outline.js';

test('解析、统计并还原多根节点大纲', () => {
  const input = '- root\n  - child\n    - grandchild\n  - sibling\n- other';
  const nodes = parseOutline(input);
  assert.equal(nodes[0].children[0].children[0].text, 'grandchild');
  assert.equal(nodes[0].children[1].text, 'sibling');
  assert.equal(countNodes(nodes), 5);
  assert.equal(serializeOutline(nodes), input);
});

test('拒绝错误缩进、缺少项目符号和空节点', () => {
  for (const input of ['  - root', '- root\n    - child', '- root\n - child', '\t- root', 'root', '- ', '-   ']) {
    assert.throws(() => parseOutline(input));
  }
  assert.deepEqual(parseOutline('\n\n'), []);
});

test('空行和不同换行符不改变节点结构', () => {
  const nodes = parseOutline('- 根\r\n\r  - 子节点\r\n- 另一个根');
  assert.equal(countNodes(nodes), 3);
  assert.equal(serializeOutline(nodes), '- 根\n  - 子节点\n- 另一个根');
});

test('行尾注释保留原文和节点结构', () => {
  const input = '- root # 注释\n  - child //说明 # 也是注释\n  - C# https://example.com/path';
  const nodes = parseOutline(input);
  assert.equal(countNodes(nodes), 3);
  assert.equal(serializeOutline(nodes), input);
  assert.deepEqual(splitNodeComment(nodes[0].text), { text:'root ', comment:'# 注释' });
  assert.deepEqual(splitNodeComment(nodes[0].children[0].text), { text:'child ', comment:'//说明 # 也是注释' });
  assert.deepEqual(splitNodeComment(nodes[0].children[1].text), { text:'C# https://example.com/path', comment:'' });
  assert.deepEqual(splitNodeComment('root  //'), { text:'root  ', comment:'//' });
  assert.deepEqual(splitNodeComment('# 单独的节点'), { text:'# 单独的节点', comment:'' });
});
