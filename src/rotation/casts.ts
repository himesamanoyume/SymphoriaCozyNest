import { actionOf, castSequence } from '../combat/engine/casts';
import { suggestedProduction } from '../combat/axisCompiler';
import type { DamageComponent, ParsedSkill } from '../logic/skills';
import type { TeamMods } from '../logic/damage';
import { isSymphoriaBloomComponent } from './symphoria';
import { separateFollow } from './continuations';
import { heavyChain } from '../combat/rules/derivedHeavy';
import type { RotationSegment } from './types';
import { basicClock } from './basicChain';
import { igniteRelease } from './contacts';
import { healingCast } from '../combat/formulas/healing';

/** 与页面 ActionMeta 结构对齐的最小字段集；冷却/能量由施放级统一记账。 */
export interface CastActionMeta {
  actor: number;
  ownerName: string;
  source: 'hero' | 'pet' | 'idle';
  skillId: string;
  skillTitle: string;
  panel: Record<string, number>;
  heroLevel: number;
  selfMods: TeamMods;
  durationMs: number;
  chainMs: number;
  cooldownMs: number;
  energyCost: number;
  energyPool: 'hero' | 'pet';
}

export interface SkillCastOptions {
  description?: string;
  cooldownSeconds?: number | null;
  energyCost?: number | null;
  heals?: boolean;
}

export interface RotationCastPlan {
  id: string;
  actor: number;
  skillId: string;
  skillTitle: string;
  kind: string;
  source: 'hero' | 'pet';
  cooldownMs: number;
  hitCooldownMs: number;
  energyCost: number;
  energyPool: 'hero' | 'pet';
  durationMs: number;
  chainMs: number;
  weight: number;
  auto: boolean;
  firstPartName: string;
  parts: RotationSegment[];
  segment: RotationSegment;
}

// 星携技是角色切换时按入场/离场相别自动触发，不作为自动搜索的独立动作候选。
const AUTO_KINDS = new Set(['普攻', '重击', '闪击', '跃击', '星鸣技', '星决技']);

/** 207/209 槽独立零耗零冷却。保留原技能页编号用于正文事件，不能读写该页星携的冷却。 */
export function isCounter(kind:string) {
  return kind==='极限反击'||kind==='精准防御'||kind==='完美招架'||kind==='魔女闪反击';
}

/** 同一条超限可被多个合法动作使用。具体状态和实付库存留到执行时核对。 */
export function opensDerivedPayment(body:DamageComponent, cost:DamageComponent) {
  const id=cost.mark?.skillId;
  if (!id || body.mark || body.markParent || body.secondary) return false;
  const block=body.block??body.key;
  const chain=heavyChain(id.slice(0,6));
  if (chain && id.endsWith('01')) return chain.stage(body)===chain.payment(cost) && chain.payable(body);
  switch(id) {
    case '10101001': return block==='10101001:4'||block==='10101001:5';
    case '10800101': return body.nativeSkillId==='10800105' || block==='10800101:2';
    case '10800512': return body.nativeElementId===108005129;
    case '10900101': return body.nativeSkillId==='10900104';
    case '10900112': return body.nativeElementId===109001302;
    case '10900121': return actionOf(body)==='完美招架';
    case '11100101': return block==='11100101:chase:2'||block==='11100101:1';
    default: return false;
  }
}

/** 支付动作按实际选中的属性写入轴；二选一不能固定借用列表第一项。 */
export function paymentVariants(plan: RotationCastPlan): RotationSegment[] {
  // 旧轴仍可按原索引将召唤物行归回本次星决；新轴只保存本体和实际付款。
  const parts = plan.parts.filter(part => !part.component.mark && !part.component.markParent &&
    !(plan.segment.component.spiritMoves && part.component.summon));
  if (!parts.length) return [];
  const [first, ...rest] = parts;
  const cost = first.component.petSpend;
  if (plan.source === 'pet' && cost) {
    return [
      { ...plan.segment, parts: [{ ...first, keepPetMarks: true, consume: {} }, ...rest] },
      { ...plan.segment, id: `${plan.id}:paid:${cost.element}${cost.count}`, requirePayment: true,
        parts: [{ ...first, consume: { [cost.element]: cost.count } }, ...rest] },
    ];
  }
  const mandatory = new Set(parts.map(p => p.component.mandatoryMark?.key).filter(Boolean));
  const choices = plan.parts.filter(p => p.component.mark && !mandatory.has(p.component.key));
  const variants: RotationSegment[][] = [[]];
  for (const payment of choices) {
    const rule = payment.component.mark!;
    const previous = variants.slice();
    const element = payment.component.element;
    const max = rule.options[element];
    const min = rule.partial && !rule.allOfElement ? 1 : max;
    for (const group of previous) {
      if (group.length && (rule.choice || group.some(p => p.component.mark?.choice || p.component.element === element))) continue;
      for (let n = min; n <= max; n++) variants.push([...group, { ...payment, consume: { [element]: n } }]);
    }
  }
  const actions=variants.map(group => group.length ? {
    ...plan.segment, id: `${plan.id}:paid:${group.map(p => `${p.component.element}${p.consume[p.component.element]}`).join(',')}`,
    requirePayment: true, parts: [...parts, ...group],
  } : { ...plan.segment, parts });
  if (plan.skillId==='10900101' && plan.kind==='普攻') {
    // 追击派生只录入第四段，旧轴从第一段开始的完整普攻仍逐行保留。
    const fourth=parts.filter(p=>p.component.nativeSkillId==='10900104');
    if (fourth.length) return [actions[0],...actions.map((a,i)=>({
      ...a,id:i?a.id:`${plan.id}:fourth`,component:fourth[0].component,componentKey:fourth[0].componentKey,
      durationMs:fourth[0].durationMs,chainMs:fourth[0].durationMs,parts:[...fourth,...variants[i]],
    })),...actions.slice(1).map(a=>({...a,id:`${a.id}:full`}))];
  }
  if(first.component.nativeElementId===108001185){
    const finish=parts.slice(2),duration=igniteRelease(finish);
    if(duration)return [...actions,...actions.map((a,i)=>({...a,id:`${a.id}:release`,component:finish[0].component,
      componentKey:finish[0].componentKey,parts:[...finish,...variants[i]],durationMs:duration,chainMs:duration}))];
  }
  if(plan.skillId==='10400101'&&plan.kind==='普攻'){
    const tail=parts.slice(parts.findIndex(p=>p.component.nativeElementId===104001106)).filter(p=>!p.component.ghostHand);
    const duration=basicClock(tail)?.duration;
    if(duration){
      const third={...actions[0],id:`${plan.id}:third`,component:tail[0].component,componentKey:tail[0].componentKey,
        durationMs:duration,chainMs:duration,parts:tail};
      // 连按的同一键可重复四次。只提供尝试，实际剩余业火由执行器按各窗口核准。
      const hands=parts.flatMap(p=>p.component.ghostHand==='third'?Array.from({length:4},(_,i)=>({...p,id:`${p.id}:${i}`})):[p]);
      return [...actions,third,{...actions[0],id:`${plan.id}:hands`,parts:hands},
        {...third,id:`${plan.id}:hands:third`,parts:hands.slice(hands.findIndex(p=>p.component.nativeElementId===104001106))}];
    }
  }
  if(plan.skillId==='10900201'&&plan.kind==='普攻'){
    const tail=parts.filter(p=>(p.component.basicStage??0)>=5);
    const duration=basicClock(tail)?.duration;
    if(duration)return [...actions,{...actions[0],id:`${plan.id}:fifth`,component:tail[0].component,componentKey:tail[0].componentKey,
      durationMs:duration,chainMs:duration,parts:tail}];
  }
  return actions;
}

/** 技能正文写明的命中后条件冷却（例如星鸣技触发后续攻击后冷却增加到 18 秒）。 */
export function conditionalCooldownMs(description: string | undefined): number | undefined {
  if (!description) return undefined;
  let result: number | undefined;
  for (const match of description.matchAll(/冷却时间(?:增加|延长)?(?:到|至)\s*(\d+(?:\.\d+)?)\s*秒/g)) {
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > 0) result = Math.max(result ?? 0, value * 1000);
  }
  return result;
}

/** 把技能页拆成“施放动作”：一个动作包含第一击、后续段与派生段的顺序列表，而不是可单独复读的碎片。 */
export function buildCastPlans(
  actorIndex: number,
  parsed: ParsedSkill[],
  metaOf: (componentKey: string) => CastActionMeta | undefined,
  optionsOf: (skill: ParsedSkill) => SkillCastOptions,
): RotationCastPlan[] {
  const plans: RotationCastPlan[] = [];
  for (const skill of parsed) {
    const isPet = skill.kind === '特技' || skill.damage.some(component => component.key.startsWith('pet:'));
    const options = optionsOf(skill);
    const seen = new Set<string>();
    const components: DamageComponent[] = [];
    const pickups: DamageComponent[] = [];
    for (const component of skill.damage) {
      if (component.reference || component.inactiveVariant) continue;
      if (component.pickup) {
        if (metaOf(component.key)) pickups.push(component);
        continue;
      }
      // 木棺自行按当前形态攻击。三个形态不能在星鸣落地时同时施放。
      if (skill.id === '10101412' && component.summon && !component.summonCast) continue;
      // 绽放由风息期间重击累计 4 层后自动派生，不能当作每次重击都无条件执行的伤害段。
      if (!isPet && isSymphoriaBloomComponent(component)) continue;
      if (seen.has(component.key)) continue;
      if (!metaOf(component.key)) continue;
      seen.add(component.key);
      components.push(component);
    }
    if (!components.length && !pickups.length) continue;

    const primaryBlock = `${skill.id}:0`;
    const hasCombo = !isPet && components.some(component =>
      component.block === primaryBlock && actionOf(component) === '普攻');
    const groups: DamageComponent[][] = [];
    if (isPet) {
      groups.push(components);
    } else {
      const sequence = castSequence(components);
      const raw: DamageComponent[][] = [];
      components.forEach((component, index) => {
        // 正文解析把印记条款附在技能页末尾，末尾可能是合击、跃击或反击。
        // 付费与附伤按触发动作绑定，不能沿用上一行的施放编号。
        if (component.mark || component.markParent) return;
        const cast = sequence[index].cast;
        if (!cast) return;
        const group = raw[cast - 1] ?? (raw[cast - 1] = []);
        group.push(component);
      });
      const combos=new Map<string,DamageComponent[]>();
      for (const group of raw.filter(Boolean)) {
        const first = group[0];
        const isComboGroup = hasCombo && actionOf(first) === '普攻' && (first.block === primaryBlock || skill.id==='10900101' || first.block==='10101001:1');
        if (isComboGroup) {
          const key=first.block==='10101001:1' ? 'bond' : 'base';
          let combo=combos.get(key);
          if (!combo) {
            combo = [];
            combos.set(key,combo);
            groups.push(combo);
          }
          combo.push(...group);
        } else {
          groups.push(group);
        }
      }
      for (const component of components) {
        if (!component.mark && !component.markParent) continue;
        const matches = groups.filter(parts => component.markParent
          ? parts.some(part => part.key === component.markParent)
          : component.mark?.skillId === '10700101' ? parts.some(part => part.bloom)
          : parts.some(part=>opensDerivedPayment(part,component)) || (actionOf(parts[0]) === component.category && parts.some(part => part.directCost || part.mandatoryMark?.key === component.key)));
        for (const group of matches) group.push({...component,category:actionOf(group[0])});
      }
    }

    for (const pickup of pickups) groups.push([pickup]);
    const baseCooldown = isPet ? 0 : Math.max(0, (options.cooldownSeconds ?? 0) * 1000);
    const overrideCooldown = conditionalCooldownMs(options.description);
    for (const [groupIndex, group] of groups.entries()) {
      if (!group.length) continue;
      const kind = isPet ? '特技' : actionOf(group[0]);
      const joint = kind === '星结合击';
      const pickup = group[0].pickup;
      // 208 槽的 24 个合击子技能在 skillsubLogic 都为零耗能、零冷却。
      const skillId = joint ? group[0].nativeSkillId ?? `${skill.id}:joint` : skill.id;
      const skillTitle = joint ? '星结合击' : skill.title;
      const castId = `${actorIndex}:${skill.id}:${groupIndex}`;
      const parts: RotationSegment[] = [];
      let previous: DamageComponent[] = [];
      for (const [partIndex, component] of group.entries()) {
        const meta = metaOf(component.key);
        if (!meta) continue;
        parts.push({
          id: `${castId}:p${partIndex}`,
          actor: actorIndex,
          componentKey: component.key,
          component,
          skillTitle,
          panel: meta.panel,
          heroLevel: meta.heroLevel,
          consume: joint ? {} : { ...(component.requiredMarks ?? {}) },
          produce: joint ? {} : suggestedProduction(skill, component, previous),
          delayMs: 0,
          targets: 1,
          durationMs: pickup ? 0 : meta.durationMs,
          chainMs: pickup ? 0 : meta.chainMs,
          cooldownMs: 0,
          energyCost: 0,
          energyPool: meta.energyPool,
          skillId: joint ? skillId : meta.skillId,
          source: meta.source,
          selfMods: meta.selfMods,
        });
        previous = [...previous, component];
      }
      if (!parts.length) continue;
      const first = parts[0]!;
      const firstMeta = metaOf(group[0]!.key)!;
      const durationMs = basicClock(parts)?.duration ?? Math.max(...parts.filter(part => !part.component.mark && !part.component.markParent).map(part => part.durationMs));
      // 计划保存完整时长。执行时由后继输入、冷却和剩余判定选择衔接窗口。
      const chainMs = durationMs;
      const isPrimaryKind = kind === skill.kind;
      const follow = !isPet && separateFollow(first.component);
      const counter=isCounter(kind);
      const cooldownMs = joint || follow || pickup || counter ? 0 : isPet ? Math.max(0, firstMeta.cooldownMs) : baseCooldown;
      const hitCooldownMs = !isPet && !follow && isPrimaryKind && overrideCooldown !== undefined
        ? Math.max(cooldownMs, overrideCooldown)
        : cooldownMs;
      const auto = isPet || !!pickup?.all || (
        (AUTO_KINDS.has(kind) || follow || first.component.key === '19900101:3' || (kind==='追击' && skill.id==='11100101')) &&
        !(kind === '普攻' && hasCombo && group[0].block !== primaryBlock && group[0].block!=='10101001:1' && !group[0].rubyStage)
      );
      const weight = parts.reduce((sum, part) => sum
        + Math.max(0, part.component.ratio) * Math.max(1, part.component.hits)
        * (part.component.type === 'overload' ? 1.25 : 1), 0);
      const energyCost = joint || pickup || counter ? 0 : isPet ? Math.max(0, firstMeta.energyCost) : Math.max(0, options.energyCost ?? 0);
      const energyPool = isPet ? 'pet' as const : 'hero' as const;
      const segment: RotationSegment = {
        id: castId,
        actor: actorIndex,
        componentKey: first.componentKey,
        component: first.component,
        skillTitle,
        kind,
        ...(options.heals && !joint && !pickup && !counter && (isPet || parts.some(p=>healingCast(skillId,kind,p.component))) ? { heals: true } : {}),
        panel: first.panel,
        heroLevel: first.heroLevel,
        consume: {},
        produce: {},
        delayMs: 0,
        targets: 1,
        durationMs,
        chainMs,
        cooldownMs,
        hitCooldownMs,
        energyCost,
        energyPool,
        skillId,
        source: isPet ? 'pet' : 'hero',
        selfMods: first.selfMods,
        parts,
      };
      plans.push({
        id: castId, actor: actorIndex, skillId, skillTitle, kind,
        source: isPet ? 'pet' : 'hero', cooldownMs, hitCooldownMs, energyCost,
        energyPool, durationMs, chainMs, weight, auto,
        firstPartName: first.component.name, parts, segment,
      });
    }
  }
  return plans;
}
