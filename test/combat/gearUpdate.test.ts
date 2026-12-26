import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { checkClientEffects, compileEffectValues } from '../../scripts/client/effect-values.mjs';
import { readFileSync } from 'node:fs';
import { ruleChanges, ruleLock, ruleSources } from '../../scripts/client/rule-sources.mjs';
import { createBattle } from '../../src/combat/engine/events';
import { compileTimeline } from '../../src/combat/engine/timeline';
import { appendTimedRules, timedCatalog, type TimedBonus } from '../../src/combat/rules/gear';
import { AXIS_SOULS, compileAxisEffects, type AxisSource, type EffectProgram } from '../../src/combat/rules/axisEffects';
import { prepareSupportGear, supportGearIds } from '../../src/combat/rules/supportGear';
import { prepareAxis } from '../../src/logic/axis';
import { entries } from './fixtures/data';
import { corrected } from './fixtures/symphoria';

const id = '1909999';
const rule: TimedBonus = { on: { kind: 'cast', action: '星鸣技' }, recipient: 'party', only: '重击', attribute: '127', seconds: 12, max: 2 };
const source = { id, label: '模拟新增', text: '', level: 1 };

it('隔离演练新增五档灵子：来源锁识别、缺规则拦截、只填常规条款即可结算主控与队友', () => {
  const shared = JSON.parse(readFileSync('src/data/combat-rules.json', 'utf8'));
  const batch = { shared, soulessence: JSON.parse(readFileSync('public/data/soulessence.json', 'utf8')),
    loadout: { entries: [...shared.gear.entries], equipment: Object.values(shared.gear.items), heroes: [] },
    'hero-skills': {}, 'pet-builds': { pets: {}, factors: [] }, 'pet-skills': {} };
  const before = ruleLock(ruleSources(batch));
  const { soulessence: souls, loadout } = batch;
  const clientGear = { entries: batch.shared.gear.entries, equipment: Object.values(batch.shared.gear.items) };
  expect(compileEffectValues(clientGear, souls).levels).toEqual({ ...batch.shared.soulEffects, ...batch.shared.gear.effects });
  const template = souls.items['10240'];
  const levels = template.skill.levels.map(({ level }: { level: number }) => ({ level,
    description: `携带者施放星鸣技时，全队重击伤害提高${level * 1.5}%，持续12秒，可叠加2层。` }));
  souls.items['19999'] = { ...template, name: source.label, skill: { id, title: source.label, levels } };
  loadout.entries.push(...levels.map((lv: { level: number }) => ({ ...lv, id, name: source.label, conditional: true, attributes: {} })));
  expect(ruleChanges(before, ruleLock(ruleSources(batch)))).toEqual([1, 2, 3, 4, 5].map(i => ({ key: `entry:${id}:${i}`, kind: '新增' })));
  expect(checkClientEffects(shared, souls).join()).toContain(`${id}:1`);
  const compiled = compileEffectValues(clientGear, souls);
  for (const { level } of levels) batch.shared.soulEffects[`${id}:${level}`] = compiled.levels[`${id}:${level}`];
  batch.shared.soulHash = createHash('sha256').update(JSON.stringify(souls)).digest('hex');
  expect(checkClientEffects(shared, souls)).toEqual([]);
  expect(AXIS_SOULS.has(id)).toBe(false);
  expect(() => compileAxisEffects([source])).toThrow(/缺少效果参数/);
  expect(() => compileAxisEffects([{ ...source, id: '1901270' }])).toThrow(/缺少效果规则/);
  const catalog = timedCatalog({ [id]: [rule] }, (skill, level) => batch.shared.soulEffects[`${skill}:${level}`]);
  expect(catalog.timedIds).toEqual([id]);
  expect(catalog.partyTimedIds).toEqual([id]);
  const compile = (sources: readonly AxisSource[]) => {
    const p: EffectProgram = { triggers: [], bonuses: [] };
    for (const s of sources) expect(catalog.addTimedRules(p, s)).toBe(true);
    return p;
  };
  const axis = entries(corrected);
  const row = (category: string) => axis.find(e => e.component.category === category && e.component.type === 'normal' && !e.component.summon)!;
  const main = prepareAxis([row('普攻'), row('重击'), row('普攻')], {});
  for (const { level } of levels) {
    const gear = { ...source, level };
    const program = compile([gear]);
    const battle = createBattle(program.triggers);
    for (const time of [0, 2, 3]) battle.dispatch({ kind: 'cast', actor: 'main', action: '星鸣技', time });
    expect(battle.stacks(`${id}:0`)).toBe(2);
    battle.dispatch({ kind: 'second', actor: 'main', time: 15 });
    expect(battle.stacks(`${id}:0`)).toBe(0);
    const step = { member: 1, skill: '10700212', before: {}, gained: {}, later: {}, paid: [] };
    const prepared = prepareSupportGear({ opening: {}, payments: [], steps: [step, step] },
      [[], [{ id: step.skill, kind: '星鸣技', title: '模拟', times: 1, text: '', produces: {} }]], [[], [gear]], compile);
    const result = compileTimeline(main, compile([]), {}, prepared);
    expect(main.rows.map(r => r.derived)).toEqual([undefined, undefined, '露米响应', undefined]);
    expect(result.rows.map(parts => parts[0].state.bonuses[0]?.attributes['127'] ?? 0)).toEqual([0, 300 * level, 0, 0]);
  }
  expect(supportGearIds.has(id)).toBe(false);
  levels.reverse();
  expect(() => compileEffectValues(loadout, souls)).toThrow(/星级/);
  expect(checkClientEffects(shared, souls).join()).toContain('19999: 灵子星级');
});

it('缺失条款、错误受益者、参数槽、层数与持续时间均不留下半份已注册规则', () => {
  for (const specs of [[], [rule, { ...rule, on: [] }], [rule, { ...rule, slot: 2 }], [rule, { ...rule, max: 0 }],
    [{ ...rule, recipient: 'healed' as const }], [{ ...rule, seconds: -1 }]]) {
    const p: EffectProgram = { triggers: [], bonuses: [] };
    expect(() => appendTimedRules(p, source, specs, [150])).toThrow(id);
    expect(p).toEqual({ triggers: [], bonuses: [] });
  }
});
