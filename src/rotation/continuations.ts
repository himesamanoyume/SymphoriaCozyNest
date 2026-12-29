import { heavyChain } from '../combat/rules/derivedHeavy';
import { actionOf } from '../combat/engine/casts';
import { wingFollowEnd, type FormMemory } from '../combat/rules/forms';
import type { DamageComponent } from '../logic/skills';
import type { RotationActorBuild, RotationSegment } from './types';

/** 紧接动作只保留最后一次施放。限时形态单独记录，不受后台队友出手影响。 */
export interface FollowState extends FormMemory {
  fastHeavy?:boolean;
  waterCharge?:number;
  previous?: { actor: number; kind: string; skill: string; owner?: string; block: string; element?: number };
  courage?: number;
  skillUntil?: number;
  shield?: number;
  radiance?: number;
  charged?: number;
  wing?: {next:number;remaining:number;until:number;echoChain:boolean};
  enhancedEcho?: boolean;
  secondFire?: boolean;
  balanceUntil?: number;
  balanceNext?: number;
  ignite?: number;
  combo?: number;
  comboBurst?: DamageComponent;
  second?: number;
}

export function interruptFollow(prior:FollowState={}):FollowState {
  return {...prior,previous:undefined,balanceNext:1,wing:undefined,
    bond:prior.bond && {...prior.bond,canFollow:false},ruby:prior.ruby && {...prior.ruby,chain:false}};
}

export function separateFollow(d: DamageComponent) {
  return d.castGroup === '19900812:follow' || d.key === '19900112:1' || d.nativeElementId === 109001302;
}

export function missingFollow(state: FollowState, actor: RotationActorBuild, d: DamageComponent, time: number, bridge?:string) {
  const prev = state.previous?.actor === actor.index ? state.previous : undefined;
  const block = d.block ?? d.key;
  const chain = heavyChain(actor.heroId ?? '');
  const stage = chain?.stage(d);
  if(d.nativeElementId===104001106&&(bridge!=='10400103'||!prev||!(prev.owner==='10400149'||
    prev.owner==='10400112'&&(actor.grade??0)>=1||prev.block==='10400101:3'&&(actor.grade??0)>=2||prev.owner==='10400113'&&actor.grade===6)))
    return '直接派生普攻第三段需在完美招架、一定弦星鸣、二定弦满蓄或六定弦星决的衔接窗口内';
  if (d.balanceStage) {
    if (time >= (state.balanceUntil??0)) return '强化重击需要阴阳聚气';
    if (d.balanceStage!==1 && d.balanceStage!==state.balanceNext) return '强化重击需按顺序续接';
  }
  if (actor.heroId==='111001' && actionOf(d)==='追击') {
    const step=block==='11100101:chase:1'?1:block==='11100101:chase:2'?2:3;
    if (!state.wing || state.wing.next!==step || state.wing.until<=time || !state.wing.remaining) return '追击需要前置动作、连按次数与有效窗口';
  }
  if (stage && chain && (!prev || !chain.next(prev.kind, actor.grade ?? 0, prev.owner).includes(stage))) {
    return `重击第${stage === 2 ? '二' : '三'}型需要对应的前置动作，每次只能派生一次`;
  }
  if (block === '10900201:3' && time >= (state.courage ?? 0)) return '重击第二型需要勇毅';
  if(d.nativeElementId===109002021&&prev?.block!=='10900201:3'&&prev?.owner!=='10900221')return '直接派生普攻第五段需紧接投枪或入场星携';
  if (block === '10800101:2' && time >= (state.ignite ?? 0)) return '派生重击需要炽腾';
  if (d.nativeElementId===108003125 && state.fastHeavy) return '星决加速期间只开放未蓄和满蓄，不能接小蓄';
  if (block === '10100701:2' && prev?.owner !== '10100704') return '派生重击需紧接普攻第四段';
  if(d.nativeElementId===101007012&&prev?.owner!=='10100749')return '直接派生普攻第三段需紧接精准防御';
  if (block === '19900101:2' && prev?.owner !== '19900104' && prev?.owner !== '19900105') return '派生重击需紧接普攻第四或第五段';
  if (d.key === '19900101:3' && prev?.block !== '19900101:2') return '需要紧接派生重击命中';
  if (d.key === '19900112:1' && prev?.block !== '19900112:0') return '需要紧接星鸣本体命中';
  if (d.nativeElementId === 109001302 && (!prev || prev.skill !== d.key.split(':')[0] || !['星鸣技', '星携技'].includes(prev.kind))) return '需要紧接对应的星鸣或入场星携';
  if (d.nativeElementId===109001021 && prev?.element!==109001302) return '直接派生普攻第四段需要紧接末音追击';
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
    if (block === '10900201:3') state.courage = 0;
  }
  if (first && actor.heroId==='101008') {
    if (kind==='星鸣技' || kind==='星携技' && (actor.grade??0)>=2) state.balanceUntil=time+15000;
    state.balanceNext=d.balanceStage ? d.balanceStage%4+1 : 1;
  }
  if (actor.heroId==='111001' && (first || kind==='星鸣技'&&!actor.grade)) {
    if (kind==='追击' && state.wing) {
      const {next,remaining,until,echoChain}=state.wing;
      state.wing={next:next%3+1,remaining:remaining-1,echoChain,until:echoChain&&next<3?time+wingFollowEnd(next):until};
    }
    else {
      const enhanced=(actor.grade??0)>=1 && (kind==='星鸣技'||kind==='星决技');
      state.wing={next:1,echoChain:!enhanced&&kind==='星鸣技',remaining:enhanced?6:['普攻','星鸣技','星携技','完美招架'].includes(kind)?3:0,
        until:enhanced?time+20000:kind==='星鸣技'?time+2000:Infinity};
    }
  }
  if (actor.heroId==='101007' && block==='10100701:2') state.enhancedEcho=true;
  if (actor.heroId==='101003' && kind==='星鸣技') state.secondFire=true;
  if (actor.heroId==='109001' && kind==='追击' && first) state.radiance=time+8000;
  if (actor.heroId === '108001') {
    if (block === '10800101:2') state.ignite = 0;
    if (first && ['星鸣技', '星决技', '星携技', '精准防御'].includes(kind)) {
      state.ignite = time + 15000;
      return true;
    }
  }
  if (actor.heroId === '199008' && first) {
    if (['星决技', '重击', '极限反击', '完美招架'].includes(kind)) {
      state.combo = time + ((actor.grade ?? 0) >= 1 ? 24000 : 10000);
      state.comboBurst = d.combo?.burst;
    }
    if (d.key === '19900812:cast') state.second = time < (state.combo ?? 0) ? time + 10000 : 0;
    if (d.castGroup === '19900812:follow') state.second = 0;
  }
  return false;
}
