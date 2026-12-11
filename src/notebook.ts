import { useSyncExternalStore } from 'react';
import type { PetBuild } from './logic/petBuild';
import type { EquipChoice } from './logic/stats';
import type { SoulChoice } from './logic/soulessence';
import { FACILITY_BY_ID } from './logic';
import type { TrackedFacility } from './types';

export type Fields = Record<string, string>;
export interface PetGoal {
  level: string;
  shiny: '' | 'yes' | 'no';
  /** 游戏内的六维训练评级 F–SSS；数值面板本身推不出评级。 */
  grades: Fields;
  stats: Fields;
  factors: string[];
  potentials: Fields;
  work?: { score: string; talent: string; level: string };
}
export interface HeroGoal {
  level: string;
  grade: string;
  skills: Fields;
  equipment: (EquipChoice | null)[];
  soul: SoulChoice | null;
}
export type Note = { id: string } & (
  | { kind: 'egg'; eggId: string; attempts: number; obtained: boolean }
  | { kind: 'pet'; petId: string; current: PetGoal; target: PetGoal }
  | { kind: 'hero'; heroId: string; current: HeroGoal; target: HeroGoal }
);
export const blankPetGoal = (): PetGoal => ({ level: '', shiny: '', grades: {}, stats: {}, factors: Array(8).fill(''), potentials: {} });
export const blankHeroGoal = (): HeroGoal => ({ level: '', grade: '', skills: {}, equipment: Array(5).fill(null), soul: null });
export const noteId = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function petGoalFromBuild(build: PetBuild, totals: Record<string, number>): PetGoal {
  const statIds = ['5', '1', '3', '230', '7', '229'];
  return {
    level: String(build.level), shiny: build.shiny ? 'yes' : 'no', grades: {},
    stats: Object.fromEntries(statIds.filter(id => Number.isFinite(totals[id])).map(id => [id, String(id === '7' ? Number((totals[id] / 100).toFixed(2)) : Math.round(totals[id]))])),
    factors: [...[build.innate ?? ''], ...(build.shiny ? [build.shinyFactor ?? ''] : []), ...build.learned, ...Array<string>(8).fill('')].slice(0, 8),
    potentials: Object.fromEntries(statIds.map(id => [id, String(build.potentials[id] ?? 3)])),
  };
}

export function numericGap(label: string, current: string, target: string, unit = ''): string | null {
  if (target === '') return null;
  if (current === '') return `${label}待填写（目标 ${target}${unit}）`;
  const gap = Number(target) - Number(current);
  return gap > 1e-8 ? `${label}差 ${Number(gap.toFixed(4))}${unit}` : null;
}

const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const fields = (x: unknown): x is Fields => object(x) && Object.values(x).every(v => typeof v === 'string');
const numericFields = (x: unknown): x is Fields => fields(x) && Object.values(x).every(v => v === '' || (Number.isFinite(Number(v)) && Number(v) >= 0));
const choice = (x: unknown, equipment: boolean) => object(x) && typeof x.id === 'string' && Number.isInteger(x.level) && Number.isInteger(x.star) && (!equipment || Number.isInteger(x.quality));
const petGoal = (x: unknown) => object(x) && numericFields({ level: x.level }) && fields(x.grades ?? {}) && numericFields(x.stats) && numericFields(x.potentials) &&
  ['', 'yes', 'no'].includes(String(x.shiny)) && Array.isArray(x.factors) && x.factors.length === 8 && x.factors.every(v => typeof v === 'string') &&
  (x.work === undefined || (object(x.work) && numericFields({ score: x.work.score, level: x.work.level }) && typeof x.work.talent === 'string'));
const heroGoal = (x: unknown) => object(x) && numericFields({ level: x.level, grade: x.grade }) && numericFields(x.skills) &&
  Array.isArray(x.equipment) && x.equipment.length === 5 && x.equipment.every(v => v === null || choice(v, true)) && (x.soul === null || choice(x.soul, false));

function isNote(x: unknown): x is Note {
  if (!object(x) || typeof x.id !== 'string') return false;
  if (x.kind === 'egg') return typeof x.eggId === 'string' && Number.isInteger(x.attempts) && Number(x.attempts) >= 0 && typeof x.obtained === 'boolean';
  if (x.kind === 'pet') return typeof x.petId === 'string' && petGoal(x.current) && petGoal(x.target);
  return x.kind === 'hero' && typeof x.heroId === 'string' && heroGoal(x.current) && heroGoal(x.target);
}

function readNotes(): Note[] {
  try {
    const value = JSON.parse(localStorage.getItem('symphoria.notes.v1') ?? '[]');
    return Array.isArray(value) ? value.filter(isNote) : [];
  } catch { return []; }
}
let notes = readNotes();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const snapshot = () => notes;
export const useNotes = () => useSyncExternalStore(subscribe, snapshot);

export function replaceNotes(next: Note[]) {
  try { localStorage.setItem('symphoria.notes.v1', JSON.stringify(next)); } catch { /* 存储满或被禁用时仍保持当前页面可用 */ }
  notes = next;
  listeners.forEach(fn => fn());
}
export const appendNotes = (items: Note[]) => replaceNotes([...notes, ...items]);
export const changeNote = (item: Note) => replaceNotes(notes.map(n => n.id === item.id ? item : n));
export const removeNote = (id: string) => replaceNotes(notes.filter(n => n.id !== id));

function isFacility(value: unknown): value is TrackedFacility {
  return object(value) && typeof value.uid === 'string' && typeof value.fac === 'string' && FACILITY_BY_ID.has(value.fac) &&
    Array.isArray(value.slots) && value.slots.every(slot => object(slot) && (slot.key === null || typeof slot.key === 'string') &&
      (slot.pet === null || typeof slot.pet === 'string') && typeof slot.score === 'string' && typeof slot.talent === 'string' && typeof slot.lv === 'number');
}

export function decodeNotebook(value: unknown): { facilities: TrackedFacility[]; notes?: Note[] } {
  if (Array.isArray(value) && value.every(isFacility)) return { facilities: value };
  if (object(value) && value.version === 1 && Array.isArray(value.facilities) && value.facilities.every(isFacility) &&
    Array.isArray(value.notes) && value.notes.every(isNote) && new Set(value.notes.map(n => n.id)).size === value.notes.length) {
    return { facilities: value.facilities, notes: value.notes };
  }
  throw new Error('备份结构不符或包含未知设施');
}
