import { compileSkills, resolveAxis, suggestedProduction } from '../../src/combat/axisCompiler';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { actionOf } from '../../src/combat/engine/casts';
import { MARK_CAP, MARK_ELEMENTS } from '../../src/combat/rules/marks';
import type { HeroSegmentBundle } from '../../src/logic/heroSegments';
import type { HeroSkillsMap } from '../../src/logic/loadout';
import type { DamageComponent, ParsedSkill } from '../../src/logic/skills';

const supply = Object.fromEntries(MARK_ELEMENTS.map(el => [el, MARK_CAP]));

/** 离线反例：先独立选段；受限段只尝试本角色可选的前置，不改写执行器或强制注入形态。 */
function prefixes(id: string, actions: DamageComponent[]) {
  const find = (kind: string) => actions.find(d => actionOf(d) === kind && !d.mark && !d.markParent && !d.secondary && (!d.summon || d.summonCast));
  const el = (value: number) => actions.find(d => d.nativeElementId === value);
  const group = (block: string) => actions.filter(d => (d.block ?? d.key) === id + block);
  const key = (suffix: string) => actions.find(d => d.key === id + suffix);
  const owner = (suffix: string) => actions.find(d => d.nativeSkillId === id + suffix);
  const echo = find('星鸣技'), ult = find('星决技'), enter = find('星携技');
  const result: DamageComponent[][] = [];
  function add(...rows: (DamageComponent | undefined)[]) {
    if (rows.length && rows.every((d): d is DamageComponent => !!d)) result.push(rows);
  }
  add(ult); add(echo); add(enter);
  switch (id) {
    case '101007': add(owner('04')); break;
    case '101008': {
      const chain = actions.filter(d => d.balanceStage);
      for (let stage = 1; stage <= 3; stage++) add(echo, ...chain.filter(d => d.balanceStage! <= stage));
      break;
    }
    case '101010': add(echo, key('01:4')); break;
    case '101014': add(echo, enter); add(echo, ult); break;
    case '104001':
      for (const stage of [3, 4, 5]) add(echo, actions.find(d => d.basicStage === stage));
      // 星鸣只提供业火。普通跃击不能启动协同，须由极限反击派生。
      add(echo, find('极限反击'), find('跃击')); break;
    case '103002': {
      const chain = actions.filter(d => d.rubyStage);
      for (let i = 0; i < chain.length; i++) add(...Array(i + 1).fill(key('01:reload')), ...chain.slice(0, i));
      break;
    }
    case '107001': {
      const basic = [el(107001001), el(107001010), key('01:seg:6')];
      add(el(107001170)); add(el(107001081));
      add(...basic, ...basic, el(107001081), el(107001081));
      break;
    }
    case '107003': add(enter, key('01:3')); break;
    case '108001': add(owner('05')); break;
    case '108003': add(el(108003024)); add(el(108003125)); add(el(108003126)); break;
    case '108005': add(ult, el(108005129)); break;
    case '109001': add(enter, key('21:1')); add(echo, actions.find(d => d.key.startsWith('10900112:') && actionOf(d) === '追击')); add(enter, key('21:1'), owner('04')); break;
    case '109002': {
      const chain = actions.filter(d => d.basicStage);
      for (let stage = 1; stage <= 5; stage++) add(...chain.filter(d => d.basicStage! <= stage));
      break;
    }
    case '111001': {
      const first = group('01:chase:1');
      add(echo, ...first); add(echo, ...first, ...group('01:chase:2')); break;
    }
    case '112001': add(enter, el(112001263)); add(ult, key('01:4')); break;
    case '112002': add(find('精准防御')); break;
    case '199001': add(owner('04')); add(owner('04'), ...group('01:2')); break;
    case '199003': add(el(199003213)); break;
    // 星决第六击尚未获连击。必须经过第七击，再由星鸣第一段开出第二段。
    case '199008': add(el(199008039), el(199008040), echo); break;
  }
  return result;
}

export function actionWitnesses(id: string, grade: number, skills: ParsedSkill[]) {
  const actions = skills.flatMap(s => s.damage.filter(d => !d.reference && !d.inactiveVariant));
  const owners = new Map(skills.flatMap(s => s.damage.map(d => [d.key, s] as const)));
  const routes = [[], ...prefixes(id, actions)];
  const segments = actions.map((d, i) => ({ id: String(i), componentKey: d.key, groupId: null, hits: 1, consume: {}, produce: {} }));
  const { axisEntries, unresolvedAxis } = resolveAxis(segments, skills);
  const problems: string[] = [], results: { key: string; grade: number; level: number; before: string[]; outcome: string }[] = [];
  if (unresolvedAxis.length || axisEntries.some((e, i) => e.component !== actions[i])) problems.push(`${id} 定弦${grade} 组件反查不一致`);
  const seen = new Set<string>();
  for (const d of actions) {
    const owner = owners.get(d.key)!;
    const label = `${d.key} Lv${owner.level} 定弦${grade}`;
    if (seen.has(d.key)) problems.push(`${label} 组件键重复`);
    seen.add(d.key);
    const mark = d.markParent && actions.find(p => p.key === d.markParent);
    let reason = '';
    for (const prefix of routes) {
      const parts = mark ? [...prefix, mark, d] : [...prefix, d];
      const entries = parts.map((part, i) => ({ component: part, hits: 1,
        consume: { ...part.requiredMarks }, produce: suggestedProduction(owners.get(part.key)!, part, parts.slice(0, i)) }));
      const ledger = mainLedger(entries, supply, id, grade);
      const target = ledger.rows.find(r => r.parent === parts.length - 1 && !r.derived);
      if (!target || target.skipped || ledger.failures.length) {
        reason ||= target?.skipped ?? '前置未执行或付款失败';
        continue;
      }
      const outcome = target.seed ? '拾取' : d.castOnly ? '施放' : d.mark ? '超限' : d.markParent || d.secondary ? '附伤' : '命中';
      if (d.mark && !target.resources.paid[d.element]) problems.push(`${label} 未实付`);
      if (d.markParent && !target.paymentRow) problems.push(`${label} 未绑定付款`);
      if (!d.castOnly && !(target.component.hits > 0 && target.component.ratio > 0)) problems.push(`${label} 无有效命中`);
      results.push({ key: d.key, grade, level: owner.level, before: parts.slice(0, -1).map(p => p.key), outcome });
      break;
    }
    if (results.at(-1)?.key !== d.key) problems.push(`${label} 无合法样本：${reason}`);
  }
  return { results, problems };
}

export function probeActions(heroes: HeroSkillsMap, bundle: HeroSegmentBundle) {
  const results: ReturnType<typeof actionWitnesses>['results'] = [], problems: string[] = [];
  for (const [id, hero] of Object.entries(heroes)) for (const grade of [0, 1, 2, 3, 4, 5, 6]) {
    const signatures = new Map<string, string>();
    for (let level = 1; level <= 12; level++) {
      const levels = Object.fromEntries(hero.skills.map(s => [s.id, level]));
      const skills = compileSkills(id, hero, levels, bundle, grade);
      const current = new Set<string>();
      for (const s of skills) for (const d of s.damage) {
        if (d.reference || d.inactiveVariant) continue;
        const signature = JSON.stringify([d.nativeSkillId, d.nativeElementId, actionOf(d), d.element, d.type, d.hits,
          d.basis, d.block, d.basicStage, d.balanceStage, d.rubyStage, d.markParent]);
        current.add(d.key);
        if (level === 1) signatures.set(d.key, signature);
        else if (signatures.get(d.key) !== signature) problems.push(`换级后动作身份改变 ${d.key} Lv${level} 定弦${grade}`);
      }
      for (const key of signatures.keys()) if (!current.has(key)) problems.push(`换级后缺少动作 ${key} Lv${level} 定弦${grade}`);
      const sample = actionWitnesses(id, grade, skills);
      results.push(...sample.results);
      problems.push(...sample.problems);
    }
  }
  return { results, problems };
}
