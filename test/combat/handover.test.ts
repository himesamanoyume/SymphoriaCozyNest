import { expect, it } from 'vitest';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes, read } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const actor = (heroId: string, grade = 0, soul?: string) => ({ heroId, grade, level: 100, pet: null, equipment: [],
  soul: soul ? { id: soul, level: 100, star: 5 } : null });
const main = actor(corrected.heroId);
const input = { data, hero: data.heroes.find(h => h.id === main.heroId)!, heroSkills: heroes, mainIndex: 0, petMap: {},
  soulData: read('soulessence'), battle: {}, targetFor: () => DEFAULT_TARGET };
const at = (...ms: number[]) => ms.map((n, i) => ({ ...entries(corrected)[2], delayMs: n - (ms[i - 1] ?? 0) }));

it('活力之灵从离场延续六跳，续期只归治疗者，回能分给正确成员', () => {
  const team = [main, actor('108002', 4, '10132'), actor('108003')];
  for (const waitForHeal of [true, false]) {
    const times=[1083,2950,4950,7033,8950,10950].map(ms=>ms-(waitForHeal?1083:0));
    const end = times[5];
    const params = { ...input, axis: at(0, 1082, 1083, end + 7999, end + 8000, end + 23999, end + 24000), preparation: { waitForHeal } };
    const r = teamReplay(params)(team);
    const active = (id: string) => r.axisResult.rows.map(row => row.snapshot!.bonuses.filter(b => b.sourceId === id && b.member === 1).length);
    const first = Number(waitForHeal);
    expect(active('1900430')).toEqual([first, first, 1, 1, 0, 0, 0]);
    expect(active('10800261')).toEqual([first, first, 1, 1, 1, 1, 0]);
    const water = r.healing.filter(h => h.skill === '10800222');
    expect(water.map(h => h.time ?? 0)).toEqual(times.map(ms=>ms/1000));
    expect(water.every(h => h.source === 1 && h.recipients[0].unit === water[0].recipients[0].unit)).toBe(true);
    expect(r.energy.knownRecovery).toBe(40);
    expect(r.energy.supports[0].knownRecovery).toBe(16);
    expect(r.energy.supports[1].knownRecovery).toBe(10);
    expect(teamReplay(params, 'page')(team).score).toBe(r.score);
  }
});

it('星决治疗续期不等于重新付款：艾妮丝四定弦、灵子与实付增伤独立到期', () => {
  const team = [main, actor('112002', 4, '10175')];
  const axis = at(0, 15000, 24000, 38000, 42000);
  const r = teamReplay({ ...input, axis })(team);
  const active = (id: string) => r.axisResult.rows.map(row => row.snapshot!.bonuses.filter(b => b.sourceId === id).length);
  expect(active('1900140')).toEqual([1, 1, 1, 0, 0]);
  expect(active('grade:112002:4')).toEqual([1, 1, 1, 1, 0]);
  expect(r.healing.filter(h => h.skill === '11200213')).toHaveLength(10);
  expect(r.energy.knownRecovery).toBe(10);
  expect(r.energy.supports[0].knownRecovery).toBe(10);
});

it('莉莉的守护按星携选级交接六秒，不随风伤定弦延长，不计输出', () => {
  const axis = at(0, 5999, 6000, 15000);
  const team = [main, actor('102001', 2)];
  function run(level: number) {
    const r = teamReplay({ ...input, axis, skillSelections: { '102001': { '10200122': level } } })(team);
    expect(r.axisResult.rows.map(row => row.snapshot!.bonuses.find(b => b.sourceId === '10200122')?.attributes['22'] ?? 0))
      .toEqual([(18 + level) * 100, (18 + level) * 100, 0, 0]);
    expect(r.axisResult.rows.map(row => row.snapshot!.bonuses.some(b => b.sourceId === 'grade:102001:2'))).toEqual([true, true, true, false]);
    return r.score;
  }
  expect(run(1)).toBe(run(12));
});

it('星临者和涂山小玉的个人周期不串给主控，不按长间隔突破结缘时限', () => {
  const r = teamReplay({ ...input, axis: at(5000, 25000) })([main, actor('199001', 2), actor('101010', 4)]);
  expect(r.energy.knownRecovery).toBe(0);
  expect(r.energy.supports[0].events.filter(e => e.row > 0).map(e => e.amount)).toEqual([2, 8]);
  expect(r.energy.supports[1].knownRecovery).toBe(30);
});
