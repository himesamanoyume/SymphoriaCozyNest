import { resolveAxis } from '../combat/axisCompiler';
import type { AxisSegmentState } from '../logic/axis';
import type { ParsedSkill } from '../logic/skills';
import type { RotationCastPlan } from './casts';
import type { ActionMeta } from './team';
import type { RotationSegment, RotationSolution } from './types';
import { basicClock } from './basicChain';
import { igniteRelease } from './contacts';

/** 自动搜索的等待附在起手行。存档仍只需保存施放编号，旧编号直接按原动作解析。 */
export function delayedCast(action:RotationSegment,delayMs:number):RotationSegment {
  return {...action,id:`wait:${delayMs}:${action.id}`,delayMs,
    parts:action.parts?.map((part,index)=>index ? part : {...part,delayMs})};
}

export function restoreCast(id:string,actions:ReadonlyMap<string,RotationSegment>) {
  const original=actions.get(id);
  if (original) return original;
  const match=typeof id==='string' && /^wait:([1-9]\d{0,7}):(.+)$/.exec(id);
  if (!match) return;
  const base=actions.get(match[2]),delay=Number(match[1]);
  if (base && delay>base.delayMs && delay<=86400000 && !base.component.pickup) return delayedCast(base,delay);
}

export function editableSkill(skill:ParsedSkill) {
  if (!skill.damage.some(d=>d.spiritMoves)) return skill;
  return {...skill,damage:skill.damage.filter(d=>!d.summon),legacyDamage:[...(skill.legacyDamage??[]),...skill.damage.filter(d=>d.summon)]};
}

export function indexCastParts(castPlans: RotationCastPlan[]) {
  const map = new Map<string, { plan: RotationCastPlan; index: number }>();
  for (const plan of castPlans) {
    plan.parts.forEach((part, index) => map.set(`${plan.actor}:${part.componentKey}`, { plan, index }));
  }
  return map;
}

const legacyOrders = [
  [95,572,11,14].map(el=>`10400113:0:hit:${el}`),
  [8,12,15].map(i=>`10100701:seg:${i}`),
  [0,1,2,3].map(i=>`11200121:seg:${i}`),
];
function legacyCastNext(parts: RotationSegment[], key: string) {
  return legacyOrders.some(order=>order[parts.length]===key && parts.every((p,i)=>p.component.key===order[i]));
}

/** 手填、导入和自动候选遵循同一施放分组、前置和付印规则。 */
export function assembleAxis(axis: AxisSegmentState[], rotationParsed: ParsedSkill[], actionMeta: Map<string, ActionMeta>,
  planPartMap: ReturnType<typeof indexCastParts>) {
  const result = resolveAxis(axis, rotationParsed);
  // 旧键可以由编译器映射到新行，但旧形态、参考行和失效技能不能从回放中静默消失。
  const unsupported = result.resolvedAxis.filter(item => item.component.reference || item.component.inactiveVariant || !actionMeta.has(item.component.key));
  const resolved = { ...result, unresolvedAxis: [...result.unresolvedAxis, ...unsupported] };
  type Group = { plan: RotationCastPlan; startIndex: number; nextIndex: number; parts: RotationSegment[] };
  const out: RotationSegment[] = [];
  let current: Group | null = null;
  const flush = () => {
    if (!current) return;
    const plan = current.plan;
    const first = current.parts[0];
    // 仅恢复施放边界；执行器按帧排序，编辑行顺序、行号、等待与目标数不变。
    const {parts}=current;
    const old=legacyOrders.some(order=>parts.length===order.length&&parts.every((p,i)=>p.component.key===order[i]));
    // 旧版激浪旋冲的 :0 保存整招。仅录入这一行时按相同目标数补收尾，仍绑定原行。
    if (plan.skillId==='50018602' && !current.startIndex && current.parts.length===1 && plan.parts.length===2) {
      current.parts.push({...plan.parts[1],id:first.id,targets:first.targets});
    }
    const fourth=first.component.nativeElementId===109001021 && plan.skillId==='10900101';
    const suffix=igniteRelease(parts)??((first.component.nativeElementId===109002021||first.component.nativeElementId===104001106)&&basicClock(parts)?.duration);
    // 芃芃精准防御接第三段，省去首发6帧和普二31帧。只识别完整的第三、四段。
    const third=first.component.nativeElementId===101007012&&parts.length===6&&parts[5].component.nativeElementId===101007185;
    const partial=plan.kind==='普攻'&&parts.length<plan.parts.length&&basicClock(plan.parts)&&!basicClock(parts);
    const duration=third?Math.round((Math.round(plan.durationMs*.06)-37)*1000/60):suffix|| (fourth && current.parts.every(p=>p.component.nativeSkillId==='10900104'||p.component.mark)
      ? first.durationMs : partial?Math.max(...plan.parts.filter(p=>!p.component.mark&&!p.component.markParent).map(p=>p.durationMs)):plan.durationMs);
    out.push({
      id: `cast:${first.id}`, actor: plan.actor, componentKey: first.componentKey, component: first.component,
      skillTitle: plan.skillTitle, kind: plan.kind, panel: first.panel, heroLevel: first.heroLevel,
      consume: {}, produce: {}, delayMs: first.delayMs, targets: first.targets,
      durationMs: duration, chainMs: third||fourth||partial||suffix?duration:plan.chainMs, cooldownMs: plan.cooldownMs, hitCooldownMs: plan.hitCooldownMs,
      energyCost: plan.energyCost, energyPool: plan.energyPool,
      skillId: plan.skillId, source: plan.source, selfMods: first.selfMods, heals: plan.segment.heals,
      parts: plan.kind === '星结合击' ? current.parts.map(part => ({ ...part, skillId: plan.skillId, skillTitle: plan.skillTitle, consume: {}, produce: {} })) : current.parts,
      ...(current.startIndex > 0 && !third && !fourth && !suffix && !old ? { prerequisiteMissing: plan.firstPartName } : {}),
    });
    current = null;
  };
  const byId = new Map(resolved.resolvedAxis.map(item => [item.id, item]));
  for (const segment of axis) {
    const found = byId.get(segment.id);
    if (!found || found.component.reference || found.component.inactiveVariant) continue;
    const meta = actionMeta.get(found.component.key);
    if (!meta) continue;
    const part: RotationSegment = {
      id: segment.id, actor: meta.actor, componentKey: segment.componentKey, component: found.component,
      skillTitle: meta.skillTitle, kind: found.component.category, panel: meta.panel, heroLevel: meta.heroLevel,
      consume: segment.consume, produce: segment.produce, delayMs: segment.delayMs ?? 0,
      keepPetMarks: segment.keepPetMarks,
      beforeAction: segment.beforeAction,
      targets: segment.hits ?? 1, durationMs: meta.durationMs, chainMs: meta.chainMs, cooldownMs: meta.cooldownMs,
      hitCooldownMs: meta.hitCooldownMs ?? meta.cooldownMs,
      energyCost: meta.energyCost, energyPool: meta.energyPool,
      skillId: meta.skillId, source: meta.source, selfMods: meta.selfMods,
    };
    if (part.component.balanceStage) {
      const timing=planPartMap.get(`${meta.actor}:${found.component.key}`)?.plan;
      if (timing) part.durationMs=part.chainMs=timing.durationMs;
    }
    if (meta.actor < 0 || meta.source === 'idle') {
      flush();
      out.push(part);
      continue;
    }
    const currentPlan:RotationCastPlan|undefined=(current as Group|null)?.plan;
    const paymentIndex:number=(found.component.mark || found.component.markParent) && currentPlan?.actor===meta.actor
      ? currentPlan.parts.findIndex(p=>p.componentKey===found.component.key) : -1;
    const info: {plan:RotationCastPlan;index:number}|undefined = currentPlan && paymentIndex>=0 ? {plan:currentPlan,index:paymentIndex} : planPartMap.get(`${meta.actor}:${found.component.key}`);
    if (!info) {
      flush();
      out.push(part);
      continue;
    }
    const samePayment = current && current.plan.id === info.plan.id && (found.component.mark || found.component.markParent)
      && info.index >= current.nextIndex;
    // 重复第三段的同一编辑键是继续连按。仍在同次施放，业火、最多四次和强化按每次操作检查。
    const repeatHand=current?.plan.id===info.plan.id&&found.component.ghostHand==='third'&&current.nextIndex===info.index+1&&
      current.parts[current.parts.length-1]?.component.ghostHand==='third';
    // v1 的整套星决按 95、572、11、14 保存。保留每行的键和手填条件，只按旧顺序识别同一次施放。
    const legacyNext = current?.plan.id === info.plan.id && legacyCastNext(current.parts, found.component.key);
    const omitHand=current&&info.index===current.nextIndex+1&&current.plan.parts[current.nextIndex]?.component.ghostHand;
    if (!current || current.plan.id !== info.plan.id || (!samePayment && !legacyNext && !repeatHand && !omitHand && current.nextIndex !== info.index)) {
      flush();
      current = { plan: info.plan, startIndex: info.index, nextIndex: info.index, parts: [] };
    }
    current.parts.push(part);
    current.nextIndex = legacyNext ? current.plan.parts.length : info.index + 1;
  }
  flush();
  return { resolved, segments: out };
}

/** 自动候选可重复使用同一动作，编辑行必须逐次分配唯一编号。 */
export function solutionToAxis(solution: Pick<RotationSolution, 'segments'>, prefix: string): AxisSegmentState[] {
  const flat = solution.segments.flatMap(segment => segment.parts?.length ? segment.parts : [segment]);
  return flat.map((segment, index) => ({
    id: `${prefix}-${index}`,
    componentKey: segment.componentKey,
    hits: segment.targets ?? 1,
    consume: { ...segment.consume },
    ...(segment.keepPetMarks ? { keepPetMarks: true } : {}),
    ...(segment.beforeAction ? { beforeAction: segment.beforeAction } : {}),
    produce: { ...segment.produce },
    groupId: null,
    delayMs: segment.delayMs ?? 0,
  }));
}
