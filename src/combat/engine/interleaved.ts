import type { prepareAxis } from '../../logic/axis';
import type { DamageComponent } from '../../logic/skills';
import type { HitGroup } from './critical';
import { actionOf, type castSequence } from './casts';
import { contactOf } from '../formulas/contacts';
import { followsParent } from '../rules/maple';

type Rows = ReturnType<typeof prepareAxis>['rows'];
type Casts = ReturnType<typeof castSequence>;

/** 两组的逐击事件必须相同（同一施放、同属性普通直击、无独立机制和收支）。
 * 编辑行和账本不动，只把依次生成的命中前快照按同一播放器的帧序分回两行。
 * 继承连击只读取父击，既不触发事件也不占用命中帧。 */
export function interleavedPair(rows: Rows, casts: Casts, index: number) {
  const first = rows[index];
  const next = index + (rows[index+1] && followsParent(rows[index+1]) ? 2 : 1);
  const second = rows[next];
  if (!second || first.time !== second.time || casts[index].cast !== casts[next].cast || second.parent !== first.parent + 1) return;
  const a = first.component, b = second.component;
  // 普通重击的两枚风弹早于五个直接框。按命中序号累计缘结，快照仍归原编辑行。
  if(a.nativeElementId===101010004&&b.nativeElementId===101010108&&a.hits===5&&b.hits===2&&
    [first,second].every(r=>!r.skipped&&!r.derived&&!r.breakAfterHit&&!r.restoreBefore&&!r.beforeAction&&
      !Object.keys(r.resources.requested).length&&(!Object.keys(r.resources.gained).length||r.signal?.kind==='bond'))&&!second.impacts)
    return {next,slots:[10,21,43,48,53,58,63].map((frame,i)=>({frame,index:i<2?next:index}))};
  if (!a.hitFrames || !b.hitFrames || contactOf(a)?.player!==contactOf(b)?.player || a.hitFrames[a.hitFrames.length - 1] <= b.hitFrames[0]
    || a.hitFrames[0]>b.hitFrames[0]&&a.earlierContactKey!==b.key || b.earlierContactKey===a.key
    || a.nativeHits || b.nativeHits || a.finalElement || b.finalElement
    || a.block !== b.block || a.nativeSkillId !== b.nativeSkillId || a.nativeElementId === b.nativeElementId
    || a.element !== b.element || a.canCrit !== b.canCrit || actionOf(a) !== actionOf(b)) return;
  for (const i of [index, next]) {
    const { component: d, resources, skipped, derived, signal, shield, triggeredWill, windGained } = rows[i];
    if ((i === next && rows[i].impacts) || rows[i].beforeAction || rows[i].restoreBefore || rows[i].breakAfterHit || skipped || derived || signal || shield || triggeredWill || windGained || casts[i].summon
      || d.type !== 'normal' || d.hits !== d.hitFrames?.length || d.secondary || d.mark || d.markParent
      || Object.keys(resources.requested).length || Object.keys(resources.gained).length || Object.keys(resources.overflow).length) return;
  }
  const slots = [...a.hitFrames.map(frame => ({ frame, index })), ...b.hitFrames.map(frame => ({ frame, index: next }))]
    .sort((x, y) => x.frame - y.frame);
  if (slots.some((slot, i) => i > 0 && slot.frame === slots[i - 1].frame)) return;
  return { next, slots };
}

/** 把顺序执行的槽位映射回实际命中源。日志、治疗、触发和属性范围共用这一份归属。 */
export function hitOrder(first:number,second:number,slots:{index:number}[],order=new Map<number,{index:number;hit:number}[]>()) {
  let a=0,b=0;
  const assigned=slots.map(({index})=>({index,hit:index===first?++a:++b}));
  return order.set(first,assigned.slice(0,a)).set(second,assigned.slice(a));
}

/** 先用命中序号推进暴击分支，再按原行汇总。相同快照只合并展示，仍逐击取整。 */
export function assignFrames<T>(pair: NonNullable<ReturnType<typeof interleavedPair>>, index: number, rows: Rows,
  parts: { component: DamageComponent; state: T }[][], resolve: (state: T) => HitGroup['snapshot'], split?: (hit: HitGroup) => HitGroup[]) {
  const first: HitGroup[] = [], second: HitGroup[] = [];
  let at = 0;
  for (const i of [index, pair.next]) for (const part of parts[i]) {
    const snapshot = resolve(part.state);
    for (let count = 0; count < part.component.hits; count++) {
      const target = pair.slots[at++].index;
      const group = target === index ? first : second;
      const hit = { component: { ...rows[target].component, hits: 1 }, snapshot, probability: 1 };
      const outcomes = split ? split(hit) : [hit];
      const previous = group[group.length - 1];
      if (outcomes.length === 1 && previous && (previous.branchCount??1)===1 && previous.snapshot === outcomes[0].snapshot) {
        // 此处只修改本次分配创建的副本，不能修改轴组件或缓存里的快照。
        previous.component.hits++;
      } else group.push(...outcomes);
    }
  }
  if (at !== pair.slots.length) throw Error(`交错帧与命中数不符 ${rows[index].component.key}`);
  return { first, second };
}
