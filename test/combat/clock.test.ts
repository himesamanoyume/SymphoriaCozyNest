import { expect, it } from 'vitest';
import { parseAxisShare, prepareAxis, type AxisEntry } from '../../src/logic/axis';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { timelineCache } from '../../src/combat/engine/timeline';
import { teamReplay } from '../../src/combat/replayTeam';
import { computeStats } from '../../src/logic/stats';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, entries, heroes, read } from './fixtures/data';

it('交接效果分时到期：奇波领域、支援装备、技能与同类减防只影响各自的有效窗口', () => {
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const axis = [0, 10000, 14000, 6000].map(delayMs => ({ ...entries(corrected)[2], delayMs }));
  const team = [hero.id, '107002', '101008'].map((heroId, i) => ({ heroId, grade: i === 2 ? 1 : 0, level: 100,
    pet: i ? null : '500209', equipment: [], soul: i === 1 ? { id: '10240', level: 100, star: 5 } : null }));
  const input = { data, hero, axis, heroSkills: heroes, mainIndex: 0, petMap: read('pet-skills'), petBuildData: read('pet-builds'),
    soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET, skillSelections: { '107002': { '10700201': 1 } } };
  const result = teamReplay(input)(team);
  const snaps = result.axisResult.rows.map(r => r.snapshot!);
  const states = (id: string) => snaps.map(s => s.bonuses.some(b => b.sourceId === id));
  expect(states('50020901')).toEqual([true, false, false, false]);
  expect(states('10700261')).toEqual([true, true, false, false]);
  expect(states('1901080')).toEqual([true, true, false, false]);
  // 佩佩10秒后由米砂一级荆棘接替；24秒后两者均到期。
  expect(snaps.map(s => s.mods.defenseReduction ?? 0)).toEqual([20, 10, 0, 0]);
  expect(teamReplay(input, 'page')(team).score).toBe(result.score);
  const upgraded=teamReplay(input)(team.map((m,i)=>i===1?{...m,grade:2}:m));
  expect(upgraded.axisResult.rows.map(r=>r.snapshot!.mods.resistanceReduction)).toEqual([{木:15,风:15},{木:15,风:15},undefined,undefined]);
});
import { corrected } from './fixtures/symphoria';

function setup(id: string, grade = 0) {
  const hero = data.heroes.find(h => h.id === id)!;
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  function entry(key: string, delayMs?: number): AxisEntry {
    const component = skills.flatMap(s => s.damage).find(d => (d.block ?? d.key) === id + key && !d.reference)!;
    expect(component, key).toBeDefined();
    return { component, delayMs, produce: {}, consume: {} };
  }
  const run = (axis: AxisEntry[]) => teamReplay({ data, hero, heroSkills: heroes, axis, mainIndex: 0, petMap: {}, targetFor: () => DEFAULT_TARGET,
    battle: {} })([{ heroId: id, grade, level: 100, equipment: [], pet: null }]);
  return { run, entry, skills };
}

it('可选行前毫秒保留到结算，旧轴不补时间，无效间隔拒绝，印记附伤不再次计时', () => {
  const { skills } = setup(corrected.heroId);
  const share = (delayMs: number) => parseAxisShare({ ...corrected, segments: [{ ...corrected.segments[2], delayMs }] });
  expect(share(-1)).toBeNull();
  expect(share(1.5)).toBeNull();
  const axis = resolveAxis(share(1250)!.segments, skills).axisEntries;
  expect(prepareAxis(axis, {}).rows[0].time).toBe(1.25);
  expect(prepareAxis(entries(corrected), {}).rows.every(r => r.time === undefined)).toBe(true);
  const tiger = setup('108001');
  const fire = [tiger.entry('13:0'), tiger.entry('13:mark:火', 2000)];
  expect(prepareAxis(fire, { 火: 1 }).rows.map(r => r.time)).toEqual([0, 2, 2]);
});

it('计时轴按完整秒叠层、触发后刷新并在边界移除暴击和受击状态，未计时轴不改口径', () => {
  const hero = data.heroes.find(h => h.id === corrected.heroId)!;
  const stats = computeStats(data, hero, { level: 100, grade: 0, favorability: 1, equipment: [] });
  stats.axisSources = ['1901100', '1901050', '1901120'].map(id => ({ id, level: 5, label: id, text: '' }));
  stats.totals['7'] = 10000;
  const axis = [0, 1999, 1, 3000, 14999, 15000].map(delayMs => ({ ...entries(corrected)[2], delayMs }));
  const result = timelineCache({ hurt: true })(prepareAxis(axis, {}, stats), stats, {});
  const counts = (id: string) => result.rows.map(r => r[0].snapshot.bonuses.find(b => b.sourceId === id)?.stacks ?? 0);
  expect(counts('1901100')).toEqual([0, 1, 2, 5, 5, 5]);
  expect(counts('1901120')).toEqual([0, 0, 1, 1, 1, 1]);
  expect(counts('1901050').slice(-2)).toEqual([3, 0]);
});

it('艾妮丝按经过的治疗跳数叠加重击、回能；米蒂与星临者共用行前时钟', () => {
  const a = setup('112002', 4);
  const result = a.run([a.entry('13:0'), a.entry('01:0', 1999), a.entry('01:0', 1), a.entry('01:0', 29999), a.entry('01:0', 12001)]);
  expect(result.axisResult.rows.map(r => r.snapshot!.panel['21:301']??0)).toEqual([1000, 1000, 1000, 1000, 0]);
  expect(result.healing.map(h=>h.time)).toEqual(Array.from({length:10},(_,i)=>2*i));
  expect(result.healing.reduce((n, h) => n + h.count, 0)).toBe(10);
  expect(result.energy.knownRecovery).toBe(10);
  const m = setup('108003');
  expect(m.run([m.entry('12:0'), m.entry('01:0', 21000)]).energy.knownRecovery).toBe(10);
  const t = setup('199001', 2);
  expect(t.run([t.entry('01:0', 15000)]).energy.knownRecovery).toBe(6);
});

it('西芙莉雅风息到期后可再次叠风语，夏儿勇毅和忒拉拉炽腾到期不再授权派生', () => {
  // 正式模板第十二行已手填风印记，测试自动重入时须去掉手填产出。
  const start = entries(corrected).slice(0, 12).map(e => ({ ...e, produce: {} }));
  const early = start.map((e, i) => ({ ...e, delayMs: i ? 0 : 14999 }));
  const later = start.map((e, i) => ({ ...e, delayMs: i ? 0 : 15000 }));
  expect(prepareAxis([...start, ...later], {}).production.风).toBe(prepareAxis([...start, ...early], {}).production.风 + 1);
  for (const [id, key, ms] of [['109002', '01:3', 8000], ['108001', '01:2', 15000]] as const) {
    const { entry, run } = setup(id);
    expect(run([entry('12:0'), entry(key, ms - 1)]).blockedRows).toHaveLength(0);
    expect(run([entry('12:0'), entry(key, ms)]).blockedRows).toHaveLength(1);
  }
});

it('星鸣实际等待只报告缺口，冷却结束后再次施放不再标记缺少充能', () => {
  const { run, entry } = setup('102001');
  const result = run([entry('12:0'), entry('12:0', 1000), entry('12:0', 18000)]);
  expect(result.echo.skills[0]).toMatchObject({ casts: 3, unproven: [2], waits: [{ row: 2, seconds: 17 }] });
  expect(result.axisResult.rows).toHaveLength(3);
});
