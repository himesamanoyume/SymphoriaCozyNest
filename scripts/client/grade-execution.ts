import { teamReplay } from '../../src/combat/replayTeam';
import { compileSkills } from '../../src/combat/axisCompiler';
import { actionOf } from '../../src/combat/engine/casts';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { LoadoutData, HeroSkillsMap } from '../../src/logic/loadout';
import type { HeroSegmentBundle } from '../../src/logic/heroSegments';
import { MARK_ELEMENTS, type AxisEntry } from '../../src/logic/axis';

/** 同一事件样本只改一档定弦。覆盖合法与未授权操作，检查能否观察到差异，不把此轴当成推荐路线。
 * 不比较来源名字、定弦标签、技能说明、内部规则键，避免只有文案变化也被算成已接入。 */
export function probeGrades(data: LoadoutData, heroes: HeroSkillsMap, bundle: HeroSegmentBundle) {
  const results: { source: string; owner: string; paths: string[] }[] = [], problems: string[] = [];
  for (const hero of data.heroes) {
    const id = hero.id;
    function run(grade: number) {
      const skills = compileSkills(id, heroes[id], {}, bundle, grade);
      const actions = skills.flatMap(s => s.damage.filter(d => !d.reference && !d.inactiveVariant));
      const body = (kind: string) => actions.filter(d => actionOf(d) === kind && !d.mark && !d.markParent && !d.secondary && (!d.summon || d.summonCast));
      const pay = (kind: string) => actions.filter(d => actionOf(d) === kind && d.mark);
      const block = (key: string) => actions.filter(d => (d.block ?? d.key) === id + key);
      const key = (k: string) => actions.filter(d => d.key === k);
      const entry = body('星携技'), echo = body('星鸣技'), ult = body('星决技'), basic = body('普攻'), heavy = body('重击');
      const sequence = [
        ...key('10400112:0:hit:168'), ...key('10400101:0:hit:106'), ...key('10400101:hand:third'),
        ...entry, ...echo, ...body('精准防御'), ...body('完美招架'), ...basic, ...heavy,
        ...ult, ...pay('星决技'), ...body('精准防御'), ...body('完美招架'), ...basic, ...echo,
        ...actions.filter(d => d.nativeElementId === 108003126), ...body('追击'), ...pay('普攻'), ...heavy,
        ...key('10700212:pickup:all'), ...key('10700201:pickup:all'), ...block('13:1'), ...entry, ...echo,
        // 芃芃四段接派生后强化星鸣；卡塔露持盾星鸣末击付地；艾妮丝星鸣后接第二型。
        ...basic.filter(d => d.nativeSkillId === '10100704'), ...block('01:2'), ...echo, ...key('10800512:mark:地'),
        ...actions.filter(d => d.nativeElementId === 112002116), ...basic.slice(0, 2),
      ];
      const axis: AxisEntry[] = sequence.map((component, i) => ({ component, delayMs: i ? 100 : 0,
        produce: i ? {} : Object.fromEntries(MARK_ELEMENTS.map(el => [el, 3])), consume: { ...component.requiredMarks } }));
      const result = teamReplay({ data, hero, heroSkills: heroes, axis, mainIndex: 0, petMap: {}, battle: { highHp: true, broken: true },
        targetFor: () => ({ ...DEFAULT_TARGET, broken: true }) })([{ heroId: id, level: 100, grade, pet: null, equipment: [] }]);
      const { rows, gained, paid } = result.axisResult;
      return {
        伤害: rows.map(row => row.damage), 面板: result.stats.totals,
        效果: rows.map(row => [row.snapshot?.modifiers.map(m => [m.kind, m.value]), row.snapshot?.bonuses.map(b => b.attributes)]),
        印记: [gained, paid], 动作: rows.map(row => [row.component.key, !!row.skipped]), 回能: result.energy.knownRecovery,
        星鸣: [result.echo.skills.map(s => [s.charges, s.seconds]), result.echo.changes.map(c => c.change)],
        治疗: result.healing.map(h => h.recipients.map(p => p.unit)), 护盾: result.shields.map(s => [s.kind, s.amount]),
        架势: result.stagger.map(s => s.percent),
      };
    }
    let before = run(0);
    for (let grade = 1; grade <= 6; grade++) {
      const after = run(grade);
      const paths = (Object.keys(after) as (keyof typeof after)[]).filter(key => JSON.stringify(after[key]) !== JSON.stringify(before[key]));
      if (!paths.length) problems.push(`定弦 ${id}:${grade} ${hero.name} 与上一档相比没有可观察变化`);
      results.push({ source: `grade:${id}:${grade}`, owner: id, paths });
      before = after;
    }
  }
  return { results, problems };
}
