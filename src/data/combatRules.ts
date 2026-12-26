import rules from './combat-rules.json';
import type { HeroData } from '../logic/loadout';

// 来自同一批客户端表。两页和求解 Worker 共用，不需为毕业搭配下载整份排轴数据。
export const combatVersion = rules.version;
export const heroProfiles: Readonly<Record<string, { name: string; profession: string }>> = rules.heroProfiles;
export const minCooldownBp = rules.minCooldownBp;
export const soulEffects: Readonly<Record<string, readonly number[]>> = rules.soulEffects;
export const soulHash = rules.soulHash;
export const equalHitGroups: Readonly<Record<string, { elements: number[]; hits: number }>> = rules.equalHitGroups;
export const heroGrades: Readonly<Record<string, Record<number, HeroData['grades'][number]>>> = rules.heroGrades;
export const heroCosts: Readonly<Record<string, { cooldownMs: number; energyCost: number; charges?: number }>> = rules.heroCosts;
export const petSkills: Readonly<Record<string, { technique: string; joint: string; cooldown: number; special: boolean }>> = rules.petSkills;
export const restraint: Readonly<Record<string, Record<string, number>>> = rules.restraint;
