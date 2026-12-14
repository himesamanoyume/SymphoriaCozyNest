import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { actionOf } from '../../src/combat/engine/timeline';
import { axisFacts } from '../../src/combat/engine/axisFacts';
import { buildSegments, mergeSegments } from '../../src/logic/heroSegments';
import { parseSkill } from '../../src/logic/skills';
import { bundle, heroes } from './fixtures/data';

function skill(id: string, level: number) {
  const hero = heroes[id.slice(0, 6)];
  const skill = hero.skills.find(s => s.id === id)!;
  const parsed = parseSkill(skill, skill.levels[level - 1].description, level);
  const native = buildSegments(id.slice(0, 6), id, level, parsed, bundle, hero.name);
  const rows = mergeSegments(parsed, native, bundle);
  return { rows, group: (i: number) => rows.filter(d => d.block === `${id}:${i}`) };
}

it('所有星携的子段与正文标签一致，不能把极限反击、格挡与入场拼成一招', () => {
  for (const hero of Object.values(heroes)) for (const s of hero.skills.filter(s => s.kind === '星携技')) {
    for (const level of s.levels) for (const d of skill(s.id, level.level).rows) {
      if (!d.block) continue;
      const owner = d.nativeSkillId!;
      if (owner.endsWith('25')) expect(d.tag, d.key).toBe('极限反击');
      if (owner.endsWith('49')) expect(['精准防御', '完美招架'], d.key).toContain(d.tag);
      if (owner === s.id) expect(d.tag, d.key).toBe('星携技');
    }
  }
});

it('同倍率合击保留自己的归属，旧版艾妮丝合击键可读，不能偷走星鸣第二击', () => {
  const id = '112002';
  const skills = compileSkills(id, heroes[id], {}, bundle, 0);
  const old = { id: 'old', componentKey: '11200212:seg:3', groupId: null, consume: {}, produce: {}, hits: 1 };
  const resolved = resolveAxis([old], skills);
  expect(resolved.unresolvedAxis).toEqual([]);
  expect(resolved.axisEntries[0].component.nativeElementId).toBe(112002053);
  expect(resolved.resolvedAxis[0].componentKey).toBe(old.componentKey);
  for (let lv = 1; lv <= 12; lv++) {
    const { group, rows } = skill('11200212', lv);
    expect(group(0).map(d => d.nativeElementId)).toEqual([112002103, 112002075, 112002077]);
    expect(rows.filter(d => actionOf(d) === '星结合击').map(d => d.nativeElementId)).toEqual([112002053]);
  }
});

it('芃芃与莉莉的生活技能子树只读有跃击帧证据的元素，莉莉普攻五次施放按首次命中排序', () => {
  for (let level = 1; level <= 12; level++) {
    for (const [id, el] of [['10100701', 101007094], ['10200101', 102001048]] as const) {
      const jump = skill(id, level).rows.filter(d => actionOf(d) === '跃击');
      expect(jump).toHaveLength(1);
      expect(jump[0]).toMatchObject({ nativeElementId: el, hits: 1 });
    }
    const { group } = skill('10200101', level);
    expect(axisFacts(group(0).map(component => ({ component })))).toMatchObject({ hits: 23, casts: 5 });
    expect(group(0).map(d => d.nativeElementId)).toEqual([102001149, 102001002, 102001113, 102001102, 102001015,
      102001091, 102001101, 102001024, 102001028, 102001103]);
    expect(group(1).map(d => d.key)).toEqual(['10200101:seg:11', '10200101:seg:10']);
  }
});

it('各级按动作归属与窗口分开星携、派生、三档蓄力及米蒂箭矢', () => {
  for (let level = 1; level <= 12; level++) {
    for (const [id, groups] of [
      ['10100712', [[7, 1, 1]]], ['10100713', [[4, 4, 1]]], ['10800522', [[3], [1, 5, 1], [3, 4]]],
      ['10800121', [[4, 1, 4], [4, 3], [4, 1]]], ['10800301', [[2, 3, 4]]],
      ['10900112', [[3, 1], [3]]], ['10800201', [null, [1, 2], [1, 3], [4, 1, 4]]],
      ['19900813', [[6, 1]]], ['10100701', [[1, 2, 1, 1, 2, 15, 5, 5, 3], [1, 2, 1], [1, 1, 3], [3]]],
    ] as const) {
      const { group } = skill(id, level);
      groups.forEach((hits, i) => {
        if (hits) expect(group(i).map(d => d.hits), `${id}:${i}@${level}`).toEqual(hits);
      });
    }
  }
  const { group } = skill('10900112', 12);
  expect(axisFacts([...group(0), ...group(1)].map(component => ({ component, consume: {}, produce: {} }))).castsByKind).toEqual({ 星鸣技: 1, 追击: 1 });
});
