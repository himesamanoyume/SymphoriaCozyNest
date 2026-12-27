import { contactFrames } from '../../data/combatRules';
import type { DamageComponent } from '../../logic/skills';

/** 仅使用同一子动作直接注入到目标的伤害。判定区间按首次接触估计，
 * 多次碰撞、持续伤害或分支数量与已核对的攻击数不同时不填补缺帧。 */
export function contactOf(d:DamageComponent) {
  if (!d.nativeSkillId || !d.nativeElementId || d.castOnly || d.secondary || d.mark || d.markParent || d.inactiveVariant) return;
  if (d.hitPlayer !== undefined && d.hitFrames?.length === d.hits) return { player: d.hitPlayer, frames: d.hitFrames };
  if (d.nativeHits?.length===d.hits) return {player:d.nativeSkillId==='10700310'?2:d.key==='11200101:4'?3:0,frames:d.nativeHits.map(h=>h[0])};
  const track=contactFrames[d.nativeSkillId]?.[d.nativeElementId];
  if (track?.frames.length===d.hits) return track;
}

export function bindContactFrames(d:DamageComponent) {
  const track=contactOf(d);
  if (!track || d.reference) return;
  d.hitFrames=track.frames;
  d.hitEvidence='windows';
}
