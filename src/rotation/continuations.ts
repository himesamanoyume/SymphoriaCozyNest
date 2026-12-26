import { heavyChain } from '../combat/rules/derivedHeavy';
import type { DamageComponent } from '../logic/skills';
import type { RotationActorBuild, RotationSegment } from './types';

/** 紧接动作只保留最后一次施放。限时形态单独记录，不受后台队友出手影响。 */
export interface FollowState {
  previous?: { actor: number; kind: string; skill: string; owner?: string; block: string; element?: number };
  courage?: number;
  ignite?: number;
  combo?: number;
  second?: number;
}

export function separateFollow(d: DamageComponent) {
  return d.castGroup === '19900812:follow' || d.key === '19900112:1' || d.nativeElementId === 109001302;
}

export function missingFollow(state: FollowState, actor: RotationActorBuild, d: DamageComponent, time: number) {
  const prev = state.previous?.actor === actor.index ? state.previous : undefined;
  const block = d.block ?? d.key;
  const chain = heavyChain(actor.heroId ?? '');
  const stage = chain?.stage(d);
  if (stage && chain && (!prev || !chain.next(prev.kind, actor.grade ?? 0, prev.owner).includes(stage))) {
    return `重击第${stage === 2 ? '二' : '三'}型需要对应的前置动作，每次只能派生一次`;
  }
  if (block === '10900201:3' && time >= (state.courage ?? 0)) return '重击第二型需要勇毅';
  if (block === '10800101:2' && time >= (state.ignite ?? 0)) return '派生重击需要炽腾';
  if (block === '10100701:2' && prev?.owner !== '10100704') return '派生重击需紧接普攻第四段';
  if (block === '19900101:2' && prev?.owner !== '19900104' && prev?.owner !== '19900105') return '派生重击需紧接普攻第四或第五段';
  if (d.key === '19900101:3' && prev?.block !== '19900101:2') return '需要紧接派生重击命中';
  if (d.key === '19900112:1' && prev?.block !== '19900112:0') return '需要紧接星鸣本体命中';
  if (d.nativeElementId === 109001302 && (!prev || prev.skill !== d.key.split(':')[0] || !['星鸣技', '星携技'].includes(prev.kind))) return '需要紧接对应的星鸣或入场星携';
  if (d.castGroup === '19900812:follow' && time >= (state.second ?? 0)) return '需要在喵喵连击期间先施放星鸣第一段';
  if (block === '11200201:2' && prev?.element !== 112002008 && prev?.kind !== '精准防御' &&
    !(prev?.kind === '星鸣技' && (actor.grade ?? 0) >= 2)) return '重击第二型需紧接普攻第三段、精准防御或二定弦星鸣技';
}

export function rememberAction(state: FollowState, actor: RotationActorBuild, part: RotationSegment, kind: string,
  time: number, first: boolean) {
  const d = part.component;
  if (d.secondary || d.mark || d.markParent) return false;
  const block = d.block ?? d.key;
  state.previous = { actor: actor.index, kind, skill: part.skillId, owner: d.nativeSkillId, block, element: d.nativeElementId };
  if (actor.heroId === '109002') {
    if ((first && (kind === '星鸣技' || kind === '星决技')) || d.basicStage === 6 || d.nativeElementId === 109002326) state.courage = time + 8000;
    if (block === '10900201:3') state.courage = 0;
  }
  if (actor.heroId === '108001') {
    if (block === '10800101:2') state.ignite = 0;
    if (first && ['星鸣技', '星决技', '星携技', '精准防御'].includes(kind)) {
      state.ignite = time + 15000;
      return true;
    }
  }
  if (actor.heroId === '199008' && first) {
    if (['星决技', '重击', '极限反击', '完美招架'].includes(kind)) state.combo = time + ((actor.grade ?? 0) >= 1 ? 24000 : 10000);
    if (d.key === '19900812:cast') state.second = time < (state.combo ?? 0) ? time + 10000 : 0;
    if (d.castGroup === '19900812:follow') state.second = 0;
  }
  return false;
}
