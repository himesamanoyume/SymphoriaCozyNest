import { expect, it } from 'vitest';
import { transferWindow, transferReactions } from '../../src/combat/rules/transferWindows';
import { preparedSkillIds } from '../../src/combat/rules/preparedSkills';
import { supportGradeRules } from '../../src/combat/rules/support';
import { teamReplay } from '../../src/combat/replayTeam';
import { solveTeam } from '../../src/logic/teamSolve';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, entries, heroes } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const member = (heroId: string) => ({ heroId, level: 100, grade: 0, equipment: [], pet: null });
const main = member(corrected.heroId), support = member('112001');
const base = { data, hero: data.heroes.find(h => h.id === main.heroId)!, heroSkills: heroes, mainIndex: 0, petMap: {},
  targetFor: () => DEFAULT_TARGET, battle: { broken: false } };
const basic = entries(corrected)[0];
const sample = (delayMs?: number) => [{ ...basic, delayMs, breakAfterHit: 1 }, basic, { ...basic, delayMs: delayMs === undefined ? undefined : 15000 }];

it('交接技能和独立定弦都必须声明时限，新增来源不能按角色 ID 猜为24秒', () => {
  for (const id of preparedSkillIds) expect(transferWindow(id, 0), id).toBeDefined();
  for (const rule of supportGradeRules) {
    const id = `grade:${rule.skill.slice(0, 6)}:${rule.grade}`;
    expect(transferWindow(id, rule.grade), id).toBeDefined();
  }
  expect(transferWindow('10100313', 0, 1)).toBe(15);
  expect(transferWindow('10100313', 0, 2)).toBe(24);
  expect(transferWindow('10800513', 1)).toBe('shield');
  expect(transferWindow('19900813', 0)).toBe(19.5);
  expect(transferWindow('19999913', 6)).toBeUndefined();
  expect(transferReactions([[], []])).toBeUndefined();
});

it('智慧之灵两档暴击增益均按父效果24秒交接，越过攻击期仍有效，终点失效',()=>{
  for(const grade of [0,1]){
    const result=teamReplay({...base,axis:[{...basic,delayMs:23999},{...basic,delayMs:1}] })([main,{...member('108002'),grade}]);
    expect(result.axisResult.rows.map(r=>r.snapshot!.bonuses.some(b=>b.sourceId==='10800212'))).toEqual([true,false]);
  }
});

it('支援星决把授权而非攻击力移交给主控，按施放者选级，入场12秒边界、已破与时刻缺失分开', () => {
  for (const [delay, level, broken, amount] of [[12000, 1, false, 1500], [0, 12, false, 3150], [12001, 12, false, undefined],
    [0, 12, true, undefined], [undefined, 12, false, undefined]] as const) {
    const result = teamReplay({ ...base, axis: sample(delay), battle: { broken }, skillSelections: { '112001': { '11200113': level } } })([main, support]);
    const { rows, uncertain } = result.axisResult;
    const attack = (i: number) => rows[i].snapshot?.bonuses.find(b => b.member === 1 && b.sourceId === '11200113')?.attributes['1001'];
    expect(attack(0)).toBeUndefined();
    expect(attack(1)).toBe(amount);
    expect(attack(2)).toBeUndefined();
    expect(rows[0].changes?.some(c => c.source?.id === '11200113' && c.cause === 'grant') ?? false).toBe(!!amount);
    const reject = rows[0].changes?.find(c => c.source?.id === '11200113' && c.cause === 'reject');
    if (delay === undefined) {
      expect(uncertain).toContain('transfer:1:11200113:break');
      expect(reject?.reason).toContain('缺少时刻');
    }
    if (delay === 12001) expect(reject?.reason).toContain('12.001秒，超过12秒');
  }
});

it('队友法兰塔移交烙印，等待二十秒后击破才启动十五秒，入场已破不会补发',()=>{
  for(const broken of [false,true]) {
    const result=teamReplay({...base,axis:sample(20000),battle:{broken}})([main,member('111001')]);
    expect(result.axisResult.rows.map(r=>r.snapshot?.mods.mitigationReduction??0)).toEqual([0,broken?0:15,0]);
  }
});

it('换站位和重用候选缓存不串用队友的响应程序', async () => {
  const axis = sample(500);
  const input = { ...base, axis, target: DEFAULT_TARGET, component: basic.component, grade: 0, level: 100, onlyMatched: false,
    data: { ...data, equipment: [], heroes: data.heroes.filter(h => [main.heroId, '112001', '108001', '101010'].includes(h.id)) } };
  const out = await solveTeam({ ...input, backend: 'cpu', passes: 1 });
  const replay = teamReplay(input, 'page');
  expect(out.search.orderedTeams).toBe(6);
  for (const { team, score } of out.search.lineups) {
    const actual = replay(team);
    const bonus = actual.axisResult.rows[1].snapshot?.bonuses.find(b => b.sourceId === '11200113');
    expect(bonus?.member).toBe(team.findIndex(m => m.heroId === support.heroId) > 0 ? team.findIndex(m => m.heroId === support.heroId) : undefined);
    expect(actual.score).toBe(score);
  }
});
