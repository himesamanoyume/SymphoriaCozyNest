import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { teamReplay } from '../../src/combat/replayTeam';
import { mainLedger, axisFacts } from '../../src/combat/engine/axisFacts';
import { collectTeamContext, planSupports } from '../../src/logic/teamSolve';
import { damageScalars, DEFAULT_TARGET, mergeTeamMods } from '../../src/logic/damage';
import { packPanel } from '../../src/logic/damageBatch';
import { bundle, data, heroes } from './fixtures/data';

const hero = data.heroes.find(h => h.id === '101008')!;
const member = (heroId: string, grade: number) => ({ heroId, grade, level: 100, equipment: [], pet: null });
function setup(level = 12, grade = 0) {
  const skills = compileSkills(hero.id, heroes[hero.id], { '10100801': level, '10100813': level }, bundle, grade);
  const rows = skills.flatMap(s => s.damage.filter(d => !d.reference).map(component => ({ component, hits: 1, produce: {}, consume: {} })));
  const enhanced = rows.filter(r => r.component.nativeSkillId === '10100843');
  const get = (el: number) => rows.find(r => r.component.nativeElementId === el)!;
  const run = (axis: typeof rows) => teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, petMap: {}, axis,
    battle: {}, targetFor: () => DEFAULT_TARGET })([member(hero.id, grade)]).axisResult;
  return { skills, enhanced, get, run, rows };
}

it('佩佩每级常规重击和四段强化分离，地和光合计分别核对，只有指定元素被持印形态替代', () => {
  for (let level = 1; level <= 12; level++) for (const grade of [0, 6]) {
    const { get, enhanced, rows } = setup(level, grade);
    const normal = rows.filter(r => r.component.block === '10100801:1');
    expect(normal.map(r => r.component.hits)).toEqual([3, 1]);
    expect(normal.every(r => r.component.formula?.gradeBonusBp === 0)).toBe(true);
    expect(axisFacts(enhanced).casts).toBe(4);
    const calc = (marks: Record<string, number>) => mainLedger([get(101008027), ...enhanced], marks, hero.id, grade);
    const plain = calc({ 地: 1, 光: 1 }), charged = calc({ 光: 2 });
    const sum = (result: typeof plain, el: string) => result.rows.slice(1).reduce((n, { component: d }) => n + (d.element === el ? d.hits * d.ratio : 0), 0);
    const scale = (1 + (level - 1) / 10) * (grade === 6 ? 1.35 : 1);
    expect(sum(plain, '地')).toBeCloseTo(875 * scale);
    expect(sum(plain, '光')).toBeCloseTo(570 * scale);
    expect(sum(charged, '地')).toBeCloseTo(1050 * scale);
    expect(sum(charged, '光')).toBeCloseTo(sum(plain, '光'));
    expect(charged.paid).toEqual({});
    expect(charged.rows.filter(r => r.component.nativeLabel?.includes('引爆'))).toHaveLength(4);
  }
});

it('阴阳聚气不由合击或普通重击获得，穿透在命中之后逐层生效；星决不能借用自己的产出', () => {
  const { get, enhanced, run, rows } = setup();
  expect(run([get(101008140), get(101008050), ...enhanced]).blockedRows).toHaveLength(enhanced.length);
  expect(run([get(101008060), enhanced[0]]).blockedRows).toHaveLength(1);
  const result = run([get(101008027), ...enhanced]);
  expect(result.rows.slice(1, 5).map(r => r.snapshot!.panel['29'] ?? 0)).toEqual([0, 800, 1600, 2400]);
  const ult = rows.filter(r => r.component.nativeSkillId === '10100813');
  ult[0].produce = { 地: 1 };
  const first = mainLedger([...ult, ...ult], { 地: 1 }, hero.id, 0);
  expect(first.rows.filter(r => [101008084, 101008190].includes(r.component.nativeElementId!)).map(r => r.component.ratio)).toEqual([630, 1228.5]);
  expect(first.rows).toHaveLength(10);
});

it('减防在首次命中后出现，先减目标防御再扣固定穿透和百分比穿透，真伤不变', () => {
  const { run, get, enhanced } = setup(12, 4);
  const result = run([get(101008060), enhanced[0], get(101008027)]);
  expect(result.blockedRows).toEqual([]);
  expect(result.rows[1].snapshot!.panel['7']).toBe(2500);
  expect(result.rows[1].snapshot!.panel['8']).toBe(20000);
  const parts = result.rows[2].parts!;
  expect(parts.map(p => p.snapshot.mods.defenseReduction ?? 0)).toEqual([0, 20]);
  expect(parts.map(p => p.snapshot.panel['1001'] ?? 0)).toEqual([0, 2000]);
  const component = get(101008027).component, panel = { 1: 1000, 107: 100, 29: 2500 };
  const target = { ...DEFAULT_TARGET, defense: 1000 }, mods = { defenseReduction: 20 };
  expect(packPanel({ component, panel, heroLevel: 100, target, mods }).targetDefense).toBe(800);
  expect(damageScalars(component, panel, 100, target, mods).effectiveDef).toBe(525);
  const trueHit = { ...component, type: 'true' as const };
  expect(damageScalars(trueHit, panel, 100, target, mods).dmg).toBe(damageScalars(trueHit, panel, 100, target).dmg);
  expect(mergeTeamMods(mods, { defenseReduction: 15 })).toEqual(mods);
});

it('佩佩星鸣与勇气之灵同类减防取最高，不能给主控叠40%或把个人攻击力授予主控', () => {
  const team = [member('107001', 0), member('101008', 1), member('108002', 6)];
  const [plan] = planSupports([], 0, heroes, {})(team);
  const ctx = collectTeamContext(data, team, {}, heroes, 0, undefined, null, {}, { eventAxis: true }, {}, plan);
  expect(ctx.mods.defenseReduction).toBe(20);
  expect(ctx.modEntries.filter(m => m.kind === 'defenseReduction')).toHaveLength(1);
  expect(ctx.bundles.filter(b => b.member === 1 && b.attributes['1001'])).toEqual([]);
});
