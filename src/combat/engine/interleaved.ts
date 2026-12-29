import type { prepareAxis } from '../../logic/axis';
import type { DamageComponent } from '../../logic/skills';
import type { HitGroup } from './critical';
import { actionOf, type castSequence } from './casts';
import { contactOf } from '../formulas/contacts';
import { followsParent } from '../rules/maple';

type Rows = ReturnType<typeof prepareAxis>['rows'];
type Casts = ReturnType<typeof castSequence>;

/** 同一施放的普通直击按帧推进。跨属性只接纳已核对的同播放器组合。
 * 编辑行和账本不动，把命中前快照按来源分回原行。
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
    return {indices:[index,next],slots:[10,21,43,48,53,58,63].map((frame,i)=>({frame,index:i<2?next:index}))};
  const mixed=a.nativeElementId===109001280&&b.nativeElementId===109001134 || a.nativeElementId===109001313&&b.nativeElementId===109001285 ||
    a.nativeElementId===101008125&&b.nativeElementId===101008117 || a.nativeElementId===101008027&&b.nativeElementId===101008041;
  if (!a.hitFrames || !b.hitFrames || contactOf(a)?.player!==contactOf(b)?.player || a.hitFrames[a.hitFrames.length - 1] <= b.hitFrames[0]
    || a.hitFrames[0]>b.hitFrames[0]&&a.earlierContactKey!==b.key || b.earlierContactKey===a.key
    || a.nativeHits || b.nativeHits || a.finalElement || b.finalElement
    || !mixed&&(a.block !== b.block || a.element !== b.element) || a.nativeSkillId !== b.nativeSkillId || a.nativeElementId === b.nativeElementId
    || a.canCrit !== b.canCrit || actionOf(a) !== actionOf(b)) return;
  const indices=[index,next];
  // 星临者普通重击存档顺序 39、16、33；不能只交换前两组。
  const third=next+(rows[next+1]&&followsParent(rows[next+1])?2:1);
  if(a.nativeElementId===199001054&&b.nativeElementId===199001095&&rows[third]?.component.nativeElementId===199001121&&
    casts[third].cast===casts[index].cast){
    if(rows[third].time!==first.time||rows[third].parent!==second.parent+1||contactOf(rows[third].component)?.player!==0)return;
    indices.push(third);
  }
  for (const i of indices) {
    const { component: d, resources, skipped, derived, signal, shield, triggeredWill, windGained } = rows[i];
    const opening=signal?.kind==='fullCharge'&&signal.afterHit===0&&d.nativeElementId===199001151;
    const courage=signal?.kind==='courage'&&signal.afterHit===1&&a.nativeElementId===109002371&&b.nativeElementId===109002056;
    const deposit=d.nativeElementId===101008027&&resources.gained.地===1&&Object.keys(resources.gained).length===1;
    if ((i !== index && rows[i].impacts) || rows[i].beforeAction || rows[i].restoreBefore || rows[i].breakAfterHit || skipped || derived || signal&&!opening&&!courage || shield || triggeredWill || windGained || casts[i].summon
      || d.type !== 'normal' || d.hits !== d.hitFrames?.length || d.secondary || d.mark || d.markParent
      || Object.keys(resources.requested).length || !deposit&&Object.keys(resources.gained).length || Object.keys(resources.overflow).length) return;
  }
  const slots = indices.flatMap(index=>rows[index].component.hitFrames!.map(frame=>({frame,index})))
    .sort((x, y) => x.frame - y.frame);
  if (slots.some((slot, i) => i > 0 && slot.frame === slots[i - 1].frame)) return;
  return { indices, slots };
}

/** 把顺序执行的槽位映射回实际命中源。日志、治疗、触发和属性范围共用这一份归属。 */
export function hitOrder(indices:number[],slots:{index:number}[],order=new Map<number,{index:number;hit:number}[]>()) {
  const counts=new Map<number,number>();
  const assigned=slots.map(({index})=>{
    const hit=(counts.get(index)??0)+1;
    counts.set(index,hit);
    return {index,hit};
  });
  let offset=0;
  for(const i of indices){
    const end=offset+counts.get(i)!;
    order.set(i,assigned.slice(offset,end));
    offset=end;
  }
  return order;
}

/** 先用命中序号推进暴击分支，再按原行汇总。相同快照只合并展示，仍逐击取整。 */
export function assignFrames<T>(pair: NonNullable<ReturnType<typeof interleavedPair>>, rows: Rows,
  parts: { component: DamageComponent; state: T }[][], output:HitGroup[][], resolve: (state: T) => HitGroup['snapshot'], split?: (hit: HitGroup) => HitGroup[]) {
  for(const index of pair.indices)output[index]=[];
  let at = 0;
  for (const i of pair.indices) for (const part of parts[i]) {
    const snapshot = resolve(part.state);
    for (let count = 0; count < part.component.hits; count++) {
      const target = pair.slots[at++].index;
      const group = output[target];
      const hit = { component: { ...rows[target].component, hits: 1 }, snapshot, probability: 1 };
      const outcomes = split ? split(hit) : [hit];
      const previous = group[group.length - 1];
      if (outcomes.length === 1 && previous && (previous.branchCount??1)===1 && previous.snapshot === outcomes[0].snapshot) {
        // 此处只修改本次分配创建的副本，不能修改轴组件或缓存里的快照。
        previous.component.hits++;
      } else group.push(...outcomes);
    }
  }
  if (at !== pair.slots.length) throw Error(`交错帧与命中数不符 ${rows[pair.indices[0]].component.key}`);
}
