import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { castSequence } from '../../src/combat/engine/casts';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { AxisEntry } from '../../src/logic/axis';
import { bundle, data, heroes } from './fixtures/data';

function setup(heroId: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === heroId)!;
  const skills = compileSkills(heroId, heroes[heroId], {}, bundle, grade);
  const parts = skills.flatMap(s => s.damage.filter(d => !d.reference));
  const row = (el: number, delayMs?: number): AxisEntry => {
    const component = parts.find(d => d.nativeElementId === el)!;
    expect(component, String(el)).toBeDefined();
    return { component, delayMs, consume: {}, produce: {}, hits: 3 };
  };
  const run = (axis: AxisEntry[]) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0,
    axis, battle: {}, targetFor: () => DEFAULT_TARGET, petMap: {} })([{ heroId, grade, equipment: [], level: 100, pet: null }]);
  return { run, row, parts };
}

it('芃芃命中第一段自动触发完整第二段，已有手填组时按玩家选择，不产生额外印记', () => {
  const { run, row, parts } = setup('101007');
  const first = row(parts.find(d => d.nativeSkillId === '10100701')!.nativeElementId!);
  const second = parts.filter(d => d.nativeSkillId === '10100702').map(d => row(d.nativeElementId!));
  const a = run([{ ...first, produce: { 火: 1 } }]);
  const b = run([first, ...second]);
  expect(a.axisResult.rows.map(r => r.targets)).toEqual([3, 3, 3]);
  expect(a.axisResult.rows.slice(1).every(r => r.derived === '普攻自动追击')).toBe(true);
  expect(a.score).toBe(b.score);
  expect(a.axisResult.gained).toEqual({ 火: 1 });
  expect(a.ctx.memberLayerInputs[0].casts).toBe(2);
  expect(run([first, second[1]]).axisResult.rows).toHaveLength(2);
});

it('兰香子重击的魂影只按本次首击触发一次，后两组和多目标不重复叠六定弦', () => {
  for (const grade of [5, 6]) {
    const { run, row } = setup('101014', grade);
    const group = [101014084, 101014089, 101014105].map(el => row(el));
    const r = run([...group, ...group]);
    expect(r.axisResult.rows.map(t => t.snapshot?.mods.defenseReduction ?? 0)).toEqual(grade === 6 ? [0, 4, 4, 4, 8, 8] : [0, 0, 0, 0, 0, 0]);
    expect(r.utility.filter(e => e.effect.includes('魂影'))).toHaveLength(2);
    expect(r.axisResult.gained).toEqual({});
  }
});

it('木棺首轮3秒、末轮18秒，升级只作用于后续周期；冲击实际产印不倒借给先前动作', () => {
  const { run, row } = setup('101014', 1);
  const axis = [row(480141008, 0), row(101014037, 3000), { ...row(101014000, 5999), consume: { 冰: 1 } }];
  const r = run(axis), pulses = r.axisResult.rows.filter(t => t.derived === '木棺周期');
  expect(pulses[0]).toMatchObject({ time: 3, component: { nativeElementId: 480141023 } });
  expect(pulses.filter(p => p.component.nativeElementId === 480141014).map(p => p.time)).toEqual([6, 9, 12, 15, 18]);
  expect(pulses.every(p => p.targets === 3 && p.parent === 0)).toBe(true);
  expect(r.axisResult.gained).toEqual({ 冰: 2 });
  expect(r.axisResult.missing).toEqual({ 冰: 1 });
  expect(r.energy.knownRecovery).toBe(10);
  expect(r.energy.casts).toBe(1);
  expect(castSequence(r.axisResult.rows.map(t => t.component)).filter(c => c.start)).toHaveLength(3);
  expect(axis).toHaveLength(3);
});

it('兰香子升至四定弦不再推荐第一型，旧键仍可还原并报告前置失败，不吞掉第二型六轮', () => {
  const id = '101014';
  const low = compileSkills(id, heroes[id], {}, bundle, 3).find(s => s.id === '10101412')!;
  const first = low.damage.find(d => d.key === '10101412:1')!;
  const high = compileSkills(id, heroes[id], {}, bundle, 4);
  expect(high.flatMap(s => s.damage).some(d => d.key === first.key)).toBe(false);
  const keys = [low.damage.find(d => d.summonCast && !d.reference)!.key, first.key];
  const parsed = resolveAxis(keys.map((componentKey, i) => ({ id: String(i), componentKey, consume: {}, produce: {}, groupId: null, hits: 1, delayMs: i * 3000 })), high);
  expect(parsed.unresolvedAxis).toEqual([]);
  const result = setup(id, 4).run(parsed.axisEntries);
  expect(result.blockedRows).toMatchObject([{ line: 2, key: first.key }]);
  expect(result.axisResult.rows.filter(r => r.derived === '木棺周期').map(r => r.component.key)).toEqual(Array(6).fill('10101412:2'));
});

it('未升级就手填第三型不能取消其他六轮，合法升级后手填仍优先', () => {
  const { run, row } = setup('101014', 0);
  const first = row(480141008, 0), upgrade = row(101014037, 1000), third = row(480141015, 1000);
  const invalid = run([first, third, upgrade]);
  expect(invalid.blockedRows.map(r => r.line)).toEqual([2]);
  expect(invalid.axisResult.rows.filter(r => r.derived === '木棺周期' && r.component.nativeElementId === 480141014)).toHaveLength(6);
  const valid = run([first, upgrade, third]);
  expect(valid.blockedRows).toEqual([]);
  expect(valid.axisResult.rows.some(r => r.derived === '木棺周期')).toBe(false);
});

it('手填周期不重复补齐；同一轴再召唤会清空上一轮手填与形态，旧轴不推断周期', () => {
  const { run, row } = setup('101014', 0);
  const a = row(480141008), manual = row(480141023, 3000);
  expect(run([a]).axisResult.rows).toHaveLength(1);
  expect(run([a, manual]).axisResult.rows).toHaveLength(2);
  const lastManual = run([a, row(480141023, 18000)]);
  expect(lastManual.axisResult.rows).toHaveLength(2);
  expect(lastManual.blockedRows).toEqual([]);
  const rows = run([a, manual, row(480141008, 15000)]).axisResult.rows;
  expect(rows.filter(t => t.derived === '木棺周期').map(p => p.time)).toEqual([21, 24, 27, 30, 33, 36]);
  expect(rows.every(t => !t.blocked)).toBe(true);
  const second = run([row(101014037, 0)]).axisResult.rows;
  expect(second.filter(r => r.component.nativeElementId === 480141010)).toHaveLength(6);
  expect(second.some(r => r.component.nativeElementId === 480141014)).toBe(false);
});
