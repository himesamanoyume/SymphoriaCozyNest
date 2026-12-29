import type { DamageComponent } from '../../logic/skills';
import { jessieFullHit, jessieReleaseIndex } from './derivedHeavy';

/** 在已授权的动作上标记施放、逐击和终结事件。每组只解析一次，命中循环不再识别角色 ID。 */
interface Contacts {
  enhancedBasic?: boolean;
  thorns?: number;
  fourthBasic?: boolean;
  shadow?: 'each' | 'first';
  enhancedHeavy?: boolean;
  finishIndex?: number;
  finish?: 'fullCharge' | 'waterSpirit' | 'chargeRelease' | 'detonate' | 'finishHit' | 'spearImpact' | 'skillEffect';
}
export function isElectricRelease(d: DamageComponent) {
  return d.nativeElementId === 108003124 || d.nativeElementId === 108003125 || d.nativeElementId === 108003126;
}
const rules: Record<string, (d: DamageComponent, action: string) => Contacts | undefined> = {
  '10900212': d=>d.nativeElementId===109002116?{finish:'spearImpact'}:undefined,
  '10100301': d => d.nativeElementId === 101003110 || d.nativeElementId === 101003111 ? { finish: 'detonate' } : undefined,
  '10100701': d => d.nativeSkillId === '10100704' && d.nativeElementId!==101007185 ? { fourthBasic: true } : undefined,
  '10700313': d => d.nativeElementId===107003150 || d.nativeElementId===107003424 ? terminal : undefined,
  '10100801': d => d.balanceStage || d.nativeLabel?.startsWith('强化重击') ? { enhancedHeavy: true } : undefined,
  // 重击同时召唤魂影与魄影，未能区分分组归属，按首次命中触发一次魂影，不将七击全部算成魂影。
  '10101401': d => d.nativeSkillId === '10101410' ? { shadow: 'first' } : undefined,
  '10101412': d => d.block === '10101412:3' ? { shadow: 'each' } : undefined,
  '10101422': d => d.nativeElementId === 101014097 ? { shadow: 'each' } : undefined,
  '10300201': (d, action) => action === '普攻' && (d.rubyStage || d.nativeAction === '强化普攻' || d.nativeLabel?.includes('爆发普攻'))
    ? { enhancedBasic: true, finish: 'finishHit' } : undefined,
  '10700201': d => d.nativeElementId===107002242 ? {thorns:1} : d.nativeElementId===107002224 ? {thorns:3} : undefined,
  '10700222': d => d.nativeElementId===107002263 ? {thorns:1} : undefined,
  '10800201': d => d.nativeElementId === 108002253 ? { finish: 'waterSpirit' } : undefined,
  '10800301': d => isElectricRelease(d) ? { finish: 'chargeRelease' } : undefined,
  '19900301': d => d.nativeElementId===199003151 ? {finish:'skillEffect'} : undefined,
  '11200101': d => jessieFullHit(d) ? { finish: 'fullCharge',finishIndex:jessieReleaseIndex(d,112001264) } : undefined,
};
// 仅这些末组可证明终结击命中，不能按编辑行的相邻关系猜测。
const finishes: Record<string, number> = {
  // 红宝石二定弦 103002420 在两套播放器均挂第300帧爆炸，后面四击已受益。
  '10100713': 101007120, '10300213': 103002184, '10800101': 108001186, '10900212': 109002155, '19900301': 199003213,
};
const terminal: Contacts = { finish: 'finishHit' };
export function contactEvents(skill: string, d: DamageComponent, action: string) {
  if (d.type !== 'normal' || !d.hits || d.castOnly || d.reference || d.inactiveVariant) return;
  if (d.nativeElementId && finishes[skill] === d.nativeElementId) return terminal;
  return rules[skill]?.(d, action);
}
