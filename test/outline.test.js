import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOutline, serializeOutline, countNodes } from '../public/outline.js';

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
