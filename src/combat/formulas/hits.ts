import evidence from '../../data/hit-windows.json';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';

const windows: Readonly<Record<string, { hits: number; levels: number }>> = evidence.rows;
const observed: Readonly<Record<string, { owner: string; frames: number[]; levels: number }>> = evidence.observed;

/** 单元素可核窗口不代表整招已核齐，缺少子弹次数的动作继续保留合计差异。 */
export function observedHits(owner: string, el: number, level: number) {
  const row = observed[el];
  if (row?.owner === owner && (row.levels & (1 << level))) return row.frames.length;
}

// 只保留已明确区分归属的投射物推导。次数是对同一动作各级正文的假设，不把每级商取整当证据。
const projectileCounts: Record<string, number> = {
  '48005601:107001099': 3, '48005602:107001137': 5, '48005603:107001138': 5,
  '10700142:107001188': 5, '10700149:107001000': 2,
  // 独立子动作仅有一组同属性直伤，12 档同一整数倍均与正文吻合（包含整数显示的舍入）。
  '10100325:101003191': 3, '10700215:107002158': 3, '10800315:108003130': 3,
  '19900810:199008007': 5, '19900822:199008029': 10, '19900849:199008042': 5,
};
export function projectileHits(child: DamageComponent, text: DamageComponent) {
  const count = projectileCounts[`${child.nativeSkillId}:${child.nativeElementId}`];
  if (!count || text.hits !== 1 || child.hits !== 1 || Math.abs(count * child.ratio - text.ratio) > 0.501) return;
  return count;
}

/** hit2/4~6 表示四次接触而非 2 到 6 全部命中。只接受完整、递增、无重叠的编号。 */
export function hitSequence(text: string): number[] | undefined {
  const sequence = /hit\s*(\d+(?:\s*[~～-]\s*\d+)?(?:\s*[/、]\s*\d+(?:\s*[~～-]\s*\d+)?)+)/i.exec(text)?.[1];
  if (!sequence) return;
  const result: number[] = [];
  for (const range of sequence.split(/[/、]/)) {
    const [from, to = from] = range.split(/[~～-]/).map(Number);
    if (from <= (result[result.length - 1] ?? 0) || to < from || to > 256) return;
    for (let n = from; n <= to; n++) result.push(n);
  }
  return result;
}

/** 米蒂正文直接写明三段箭矢数，每段同时核对所属技能、元素行及合计。 */
export function arrowHits(text: DamageComponent, children: DamageComponent[], indexes: number[]) {
  if (text.key !== '10800301:0') return;
  const match = /分别射出(\d+)\/(\d+)\/(\d+)支箭矢/.exec(text.sourceText);
  if (!match) return;
  const block = [108003002, 108003123, 108003005].map((el, i) => indexes.find(index =>
    children[index].nativeElementId === el && children[index].nativeSkillId === `1080030${i + 1}`) ?? -1);
  const counts = match.slice(1).map(Number);
  if (block.includes(-1) || counts.some(n => !n)) return;
  const total = block.reduce((sum, index, i) => sum + counts[i] * children[index].ratio, 0);
  if (Math.abs(total - text.ratio) <= 0.501) return { block, counts };
}

// 每组依次为元素、接触数、可选子动作、可选正文段号。一个子动作可能含多个独立施放形态。
const tracks: Record<string, { owner: string; sequence: number[][]; levels: number }> = evidence.contacts;
/** 原生轨道的接触窗口不等于一定命中；只在整套接触倍率吻合时按全部命中估算。 */
export function contactHits(skill: ParsedSkill, text: DamageComponent, children: DamageComponent[], indexes: number[]) {
  const track = tracks[text.key];
  if (!track || !(track.levels & (1 << skill.level)) || text.hits !== 1 || text.mark || text.markParent) return;
  const block = track.sequence.map(([el, , owner]) => indexes.find(i => children[i].nativeSkillId === String(owner ?? track.owner)
    && children[i].nativeElementId === el) ?? -1);
  if (block.includes(-1)) return;
  const counts = track.sequence.map(([, count]) => count);
  const total = block.reduce((sum, index, i) => sum + counts[i] * children[index].ratio, 0);
  if (Math.abs(total - text.ratio) > 0.501) return;
  return { block, counts, groupedByOwner: track.sequence.every(part => part.length >= 3), stages: track.sequence.map(part => part[3]) };
}

type HitTracks = Record<string, { owner: string; levels: number; sequence: number[][] }>;
const ordered: HitTracks = evidence.ordered, interleaved: HitTracks = evidence.interleaved;

export function interleavedFrames(row: DamageComponent, level: number) {
  const track = row.block && interleaved[row.block];
  if (!track || track.owner !== row.nativeSkillId || !(track.levels & (1 << level))) return;
  const group = track.sequence.find(([el]) => el === row.nativeElementId);
  if (!group) return;
  if (group.length !== row.hits + 1 || !['windows', 'contacts'].includes(row.hitEvidence ?? '')) {
    throw Error(`交错组与实际段不符 ${row.key} Lv${level}`);
  }
  return group.slice(1);
}

/** 旧键按动作生成，不能按排序后的下标重编。只对同一轨道上完整且不交错的命中组调整目录顺序。 */
function windowOrder(skill: ParsedSkill, text: DamageComponent, children: DamageComponent[], indexes: number[]) {
  const order = ordered[text.key];
  if (!order || !(order.levels & (1 << skill.level))) return indexes;
  const block = order.sequence.map(([el, ...frames]) => indexes.find(i => {
    const child = children[i];
    return child.nativeSkillId === order.owner && child.nativeElementId === el
      && windows[`${skill.id}:${order.owner}:${el}`]?.hits === frames.length;
  }) ?? -1);
  if (block.length !== indexes.length || block.includes(-1)) throw Error(`命中组与动作不符 ${text.key} Lv${skill.level}`);
  return block;
}

/** 必须完整覆盖同一种动作的候选且与本级正文吻合，拒绝随意拼接不同形态。 */
export function verifiedHits(skill: ParsedSkill, text: DamageComponent, children: DamageComponent[], indexes: number[]) {
  if (!indexes.length || text.hits !== 1 || text.mark || text.markParent) return;
  const block = windowOrder(skill, text, children, indexes);
  const counts: number[] = [];
  let sum = 0;
  for (const index of block) {
    const child = children[index];
    const row = windows[`${skill.id}:${child.nativeSkillId}:${child.nativeElementId}`];
    if (!row || !(row.levels & (1 << skill.level))) return;
    counts.push(row.hits);
    sum += child.ratio * row.hits;
  }
  if (Math.abs(sum - text.ratio) > 0.501) return;
  return { block, counts };
}
