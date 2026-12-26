import { expect, it } from 'vitest';
import { checkSkillCosts } from '../../scripts/client/skill-costs.mjs';
import { data, heroes } from './fixtures/data';

it('星鸣毫秒、星决费用和星携切换间隔分开检查，不从零值断言星携无冷却', () => {
  const selected = { '112001': heroes['112001'] };
  const rows = ['12', '13', '21'].flatMap(suffix => Array.from({ length: 12 }, (_, i) => [
    `112001${suffix}_${i + 1}`, `112001${suffix}`, suffix === '21' ? '11200122' : `112001${suffix}`, `${i + 1}`,
    suffix === '12' ? '16000' : '0', suffix === '13' ? '100' : '0',
  ]));
  const correct = checkSkillCosts(selected, rows);
  expect(correct.errors).toEqual([]);
  expect(correct.counts).toEqual({ echo: 12, ultimate: 12, carry: 12 });
  expect(correct.carryDifferences).toHaveLength(12);
  expect(correct.carryDifferences[0]).toEqual({ key: '11200121_1', sub: '11200122', seconds: 0, logicSeconds: 24 });
  rows[1][4] = '16';
  rows[13][5] = '99';
  rows[24][2] = '11200121';
  rows[25][4] = '24000';
  rows[26][4] = '';
  rows.pop();
  rows.push(rows[0], ['11200112_13', '11200112', '11200112', '13', '16000', '0']);
  const text = checkSkillCosts(selected, rows).errors.join('\n');
  for (const key of ['11200112_2: 基础冷却', '11200113_2: 蓄能费用', '11200121_1: 来源键', '11200121_2: 星携冷却列变化',
    '11200121_3: 冷却字段无效', '11200121_12: 缺少', '11200112_1: 重复', '11200112_13: 客户端存在']) expect(text).toContain(key);
});

it('全档复核疾转基点、星鸣特殊时长与两种满蓄怪力，定弦和技能天赋不能串用', () => {
  const entries = data.entries.filter(e => e.id === '1012');
  expect(entries).toHaveLength(10);
  for (const e of entries) expect(e.attributes['118']).toBe(Number(/减少([\d.]+)%/.exec(e.description)?.[1]) * 100);
  for (const [skill, text] of [['10700112', '触发后续攻击后，该技能冷却时间增加到18秒'], ['10900113', '立刻刷新星鸣技和星携技冷却时间'],
    ['10100701', '命中敌方时，星鸣技冷却时间减少1秒'], ['10800561', '使全队星鸣技冷却时间减少1秒，此效果10秒内只可触发1次'],
    ['11200161', '重击第二/三型满蓄力命中敌方后，星鸣技冷却时间减少3秒']]) {
    const levels = heroes[skill.slice(0, 6)].skills.find(s => s.id === skill)!.levels;
    for (const row of levels) expect(row.description).toContain(text);
  }
  for (const row of heroes['112001'].skills[0].levels) {
    expect(row.description.match(/满蓄命中敌方后，获得「怪力」效果，使全队架势破坏效率提高30%，持续12秒/g)).toHaveLength(2);
  }
  for (const [id, grade, text] of [['107003', 2, '减少3秒，15秒内至多触发1次'], ['109002', 4, '减少1秒，10秒内至多触发1次'],
    ['112002', 1, '星鸣技冷却时间减少16%'], ['199003', 4, '星鸣技冷却时间减少1秒']] as const) {
    expect(data.heroes.find(h => h.id === id)!.grades[grade - 1].description).toContain(text);
  }
});
