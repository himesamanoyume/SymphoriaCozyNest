import evidence from '../../data/hit-windows.json';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';

const windows: Readonly<Record<string, { hits: number; levels: number }>> = evidence.rows;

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

/** 窗口只作次数证据。必须完整覆盖同一种动作的候选且与本级正文吻合，拒绝随意拼接不同形态。 */
export function verifiedHits(skill: ParsedSkill, text: DamageComponent, children: DamageComponent[], indexes: number[]) {
  if (!indexes.length || text.hits !== 1 || text.mark || text.markParent) return;
  const counts: number[] = [];
  let sum = 0;
  for (const index of indexes) {
    const child = children[index];
    const row = windows[`${skill.id}:${child.nativeSkillId}:${child.nativeElementId}`];
    if (!row || !(row.levels & (1 << skill.level))) return;
    counts.push(row.hits);
    sum += child.ratio * row.hits;
  }
  if (Math.abs(sum - text.ratio) > 0.501) return;
  return counts;
}
