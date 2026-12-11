import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false } });
try {
  const { groupSegmentsAtEarliest, moveGroupRun, moveGroupRunToEdge, parseAxisShare } = await vite.ssrLoadModule('/src/logic/axis.ts');
  const seg = (id, groupId = null) => ({ id, componentKey: 'k', consume: {}, produce: {}, groupId });
  const ids = (list) => list.map((s) => s.id).join(',');

  // 选中 2/3/7 编组：新组落在 2 号原来的位置，组内保持原顺序。
  const flat = ['1', '2', '3', '4', '5', '6', '7', '8'].map((id) => seg(id));
  const grouped = groupSegmentsAtEarliest(flat, ['2', '3', '7'], 'g1');
  assert.ok(grouped);
  assert.equal(ids(grouped), '1,2,3,7,4,5,6,8');
  assert.deepEqual(grouped.filter((s) => s.groupId === 'g1').map((s) => s.id), ['2', '3', '7']);
  assert.equal(groupSegmentsAtEarliest(flat, ['nope'], 'g1'), null);

  // 整组换位到未分组段的前/后。
  const withGroup = [seg('1'), seg('2', 'g1'), seg('3', 'g1'), seg('4'), seg('5'), seg('6')];
  assert.equal(ids(moveGroupRun(withGroup, 'g1', null, '5', true)), '1,4,2,3,5,6');
  assert.equal(ids(moveGroupRun(withGroup, 'g1', null, '5', false)), '1,4,5,2,3,6');

  // 目标是另一个组：按整组边界落位，不插进目标组中间。
  const twoGroups = [seg('1'), seg('2', 'g1'), seg('3', 'g1'), seg('4', 'g2'), seg('5', 'g2'), seg('6')];
  assert.equal(ids(moveGroupRun(twoGroups, 'g2', 'g1', null, true)), '1,4,5,2,3,6');
  assert.equal(ids(moveGroupRun(twoGroups, 'g2', 'g1', null, false)), '1,2,3,4,5,6');

  // 首尾落点保持整组。
  assert.equal(ids(moveGroupRunToEdge(twoGroups, 'g1', 'top')), '2,3,1,4,5,6');
  assert.equal(ids(moveGroupRunToEdge(twoGroups, 'g1', 'end')), '1,4,5,6,2,3');

  // 全站名词匹配：优先最长、覆盖当前光标，命中标题内的任意字。
  const { registerGlossary, matchGlossary } = await vite.ssrLoadModule('/src/glossary.ts');
  registerGlossary([
    ['余音之痕', { title: '余音之痕 · 星携技', body: '测试' }],
    ['星携技', { title: '星携技', body: '测试' }],
  ]);
  const line = '余音之痕 · 星携技';
  assert.equal(matchGlossary(line, 0)?.key, '余音之痕');
  assert.equal(matchGlossary(line, 3)?.key, '余音之痕');
  assert.equal(matchGlossary(line, 8)?.key, '星携技');
  assert.equal(matchGlossary(line, 5), null);
  assert.equal(matchGlossary('无关文字', 1), null);

  // 存档里的空组名读回时恢复默认，不让空名字进入界面。
  const parsed = parseAxisShare({
    version: 1, heroId: '107001', segments: [],
    groups: [{ id: 'g1', name: '  ', description: '', color: '#d94f8a' }],
  });
  assert.equal(parsed.groups[0].name, '伤害组');

  console.log('输出轴顺序回归通过 · 编组落在最前选中段 · 整组换位不劈开目标组 · 空组名恢复默认');
} finally {
  await vite.close();
}
