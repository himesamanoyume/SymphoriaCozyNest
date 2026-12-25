import type { DamageComponent } from '../logic/skills';

export const SYMPHORIA_HERO_ID = '107001';

/** 西芙莉雅：普攻、闪击与极限反击箭矢命中累计风语，10 层进入风息；风息持续 15 秒。 */
export const SYMPHORIA_WIND_MS = 15_000;

export const SYMPHORIA_BLOOM_ELEMENT_ID = 107001285;

export interface SymphoriaState {
  whispers: number;
  wind: boolean;
  windEnd: number;
  bloom: number;
}

export function createSymphoriaState(): SymphoriaState {
  return { whispers: 0, wind: false, windEnd: 0, bloom: 0 };
}

export function isSymphoriaHero(heroId: string | undefined): boolean {
  return heroId === SYMPHORIA_HERO_ID;
}

/** 普攻给 1 层；二定弦后移动射击命中敌人也能叠风语。 */
export function isSymphoriaWhisperHit(nativeElementId: number | undefined, grade = 0): boolean {
  if (nativeElementId === undefined) return false;
  if ([107001001, 107001010, 107001009, 107001187, 107001147].includes(nativeElementId)) return true;
  return grade >= 2 && nativeElementId === 107001186;
}

/** 拥有风息时，重击命中叠绽放；绽放 4 层后额外触发一次木属性范围伤害。 */
export function isSymphoriaHeavyHit(nativeElementId: number | undefined): boolean {
  return nativeElementId === 107001081 || nativeElementId === 107001000;
}

export function isSymphoriaBloomComponent(component: DamageComponent): boolean {
  return component.nativeElementId === SYMPHORIA_BLOOM_ELEMENT_ID || component.key === '10700101:4';
}
