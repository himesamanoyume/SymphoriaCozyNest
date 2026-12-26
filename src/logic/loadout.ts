// 装备/属性数据加载与类型定义
// 角色等级成长、好感和四件套动态条款仍走现有资源包。装备数值与词条由客户端表生成。

import { registerEnemy, registerGlossary } from '../glossary';
import { dataUrl, DataVersionError, fetchJSON } from '../data/client';
import { gear, heroCosts, heroGrades, heroProfiles } from '../data/combatRules';

export interface AttrDef {
  id: string;
  name: string;
  ratio: boolean;
  baseId: string | null;
  groupType: number;
  section: number;
  order: number;
}

export interface MainStat {
  id: string;
  name: string;
  battleInfo: string;
  ratio: boolean;
  levels: { level: number; value: number }[];
}

export interface QualityDef {
  grade: number;
  name: string;
  multiplier: number;
  increase: number;
}

export interface EquipEntryRef {
  id: string;
  level: number;
  star: number;
}

export interface SetEffect {
  pieces: number;
  id: string;
  name: string;
  description: string;
  attributes: Record<string, number>;
  conditional: boolean;
}

export interface EquipSet {
  id: string;
  name: string;
  effects: SetEffect[];
}

export interface Equipment {
  id: string;
  name: string;
  slot: number;
  rarityLabel: string;
  professionName: string;
  maxLevel: number;
  maxStar: number;
  quality: QualityDef[];
  main: MainStat[];
  attributeNames: string[];
  entries: EquipEntryRef[];
  set: EquipSet | null;
  image: string | null;
  icon?: string | null;
  professionMatch: { id: string; bonus: number } | null;
}

export interface HeroData {
  id: string;
  name: string;
  profession: string;
  base: Record<string, number>[];
  favorability: { level: number; attributes: Record<string, number> }[];
  grades: {
    grade: number;
    name: string;
    description: string;
    attributes: Record<string, number>;
  }[];
  recommendations: unknown;
}

export interface AffixEntry {
  id: string;
  level: number;
  name: string;
  description: string;
  attributes: Record<string, number>;
  conditional: boolean;
}

export interface LoadoutData {
  attributes: AttrDef[];
  heroes: HeroData[];
  equipment: Equipment[];
  entries: AffixEntry[];
}

export interface HeroSkillLevel {
  level: number;
  description: string;
  cooldownSeconds: number | null;
  energyCost: number | null;
}

export interface HeroSkill {
  id: string;
  kind: string;
  title: string;
  body: string;
  icon?: string | null;
  levels: HeroSkillLevel[];
}

export function selectedSkillLevel<T extends { level: number }>(
  skill: { id?: string; levels: T[] },
  levels: Readonly<Record<string, number>> = {},
): T | undefined {
  const selected = skill.id ? levels[skill.id] : undefined;
  return skill.levels.find((level) => level.level === selected) ?? skill.levels[skill.levels.length - 1];
}

export interface HeroSkillData {
  name: string;
  category: string;
  tags: string[];
  image: string | null;
  avatar?: string | null;
  skills: HeroSkill[];
}

export type HeroSkillsMap = Record<string, HeroSkillData>;

export interface EnemyLevelRow {
  0: number; // level
  1: number; // defense
  2: number; // hp
}

export interface Enemy {
  id: string;
  name: string;
  category: string;
  element: string;
  icon: string | null;
  maxLevel: number;
  critRate: number;
  critDamage: number;
  /** [等级, 防御, 生命] */
  levels: number[][];
  world: { map: string; wl: number; lv: number }[];
}

let enemyPromise: Promise<Enemy[]> | null = null;
export function loadEnemies(): Promise<Enemy[]> {
  // Wiki 有 3 条只有名字、没有等级表的占位敌人；选中它们会得到 0 防御，直接排除。
  if (!enemyPromise) enemyPromise = fetchJSON<Enemy[]>(dataUrl("enemies")).then((list) => {
    const enemies = list.filter((e) => e.levels.length > 0);
    for (const e of enemies) registerEnemy(e.id, {
      title: `敌人 · ${e.name}`,
      body: `【${e.category}】${e.element}属性\n最高等级 ${e.maxLevel}`,
    });
    return enemies;
  });
  return enemyPromise;
}

/** 本地 TDEnemyTable 的架势数据：只有条长，没有每段削韧值。 */
export interface EnemyBreak {
  /** 架势条上限；0 = 不能破架势 */
  break: number;
  canBreak: boolean;
  /** get_kinsAtkPoint 原值（单位未确认，暂不参与计算） */
  kins: number[];
  /** 抗性表 id（对应 enemyPropertyskill） */
  property: string;
}

let enemyBreakPromise: Promise<Record<string, EnemyBreak>> | null = null;
export function loadEnemyBreak(): Promise<Record<string, EnemyBreak>> {
  if (!enemyBreakPromise) {
    enemyBreakPromise = fetchJSON<{ enemies?: Record<string, EnemyBreak> }>(dataUrl("enemy-break"))
      .then((payload) => payload.enemies ?? {});
  }
  return enemyBreakPromise;
}

/** 取某个等级的防御值 */
export function enemyDefense(enemy: Enemy, level: number): number {
  if (!enemy.levels.length) return 0;
  const lv = Math.min(enemy.maxLevel, Math.max(1, Math.round(level)));
  let row = enemy.levels[0];
  for (const r of enemy.levels) {
    if (r[0] <= lv) row = r;
  }
  return row[1];
}

/** 敌人的属性组合（可能双属性） */
export function enemyElements(enemy: Enemy): string[] {
  return String(enemy.element || "无")
    .split(/[、,，/]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

let loadoutPromise: Promise<LoadoutData> | null = null;
let skillsPromise: Promise<HeroSkillsMap> | null = null;

// Wiki separates the two appearances. Their combat stats and skill levels are identical.
const STAR_TRAVELER = "199001";
const STAR_TRAVELER_ALTERNATE = "199002";
const STAR_TRAVELER_NAME = "星临者";
const STAR_TRAVELER_AVATAR = "/data/media/heroes/star-traveler.webp";

export function normalizeHeroRoster(data: LoadoutData): LoadoutData {
  const hasPrimary = data.heroes.some(({ id }) => id === STAR_TRAVELER);
  const catalog = new Map(data.equipment.map(item => [item.id, item]));
  const equipment = Object.entries(gear.items).map<Equipment>(([id, item]) => {
    const { setId, main: curves, ...profile } = item;
    const previous = catalog.get(id);
    const main = curves.map(({ values, ...stat }) => ({ ...stat, levels: values.map((value, level) => ({ level, value })) }));
    let set: EquipSet | null = null;
    if (setId !== '0') {
      const source = gear.sets[setId];
      const full = previous?.set?.effects.find(e => e.pieces === 4 && e.id === source.full);
      if (!full) throw new DataVersionError('accessorySet');
      set = { id: setId, name: source.name, effects: [{ id: source.pair, pieces: 2, name: source.name,
        description: source.description, attributes: source.attributes, conditional: false }, full] };
    }
    return { ...profile, id, main, set, quality: gear.quality, attributeNames: main.map(m => m.name),
      professionName: '全职业通用', professionMatch: null, image: previous?.image ?? null, icon: previous?.icon };
  });
  return {
    ...data,
    equipment, entries: gear.entries,
    heroes: data.heroes.flatMap((hero) => {
      if (hero.id === STAR_TRAVELER_ALTERNATE && hasPrimary) return [];
      const traveler = hero.id === STAR_TRAVELER || hero.id === STAR_TRAVELER_ALTERNATE;
      const id = traveler ? STAR_TRAVELER : hero.id;
      const grades = heroGrades[id];
      const profile = heroProfiles[id];
      if (!grades || !profile) throw new DataVersionError('hero-grade');
      return [{ ...hero, id, ...profile, grades: Object.values(grades) }];
    }),
  };
}

export function normalizeHeroSkills(skills: HeroSkillsMap): HeroSkillsMap {
  const { [STAR_TRAVELER]: primary, [STAR_TRAVELER_ALTERNATE]: alternate, ...rest } = skills;
  const entry = primary ?? alternate;
  const roster = entry ? { ...rest, [STAR_TRAVELER]: { ...entry, name: STAR_TRAVELER_NAME, avatar: STAR_TRAVELER_AVATAR } } : rest;
  return Object.fromEntries(Object.entries(roster).map(([id, hero]) => [id, { ...hero, name: heroProfiles[id]?.name ?? hero.name, skills: hero.skills.map(skill => {
    const cost = heroCosts[skill.id];
    if (!cost) throw new DataVersionError('hero-skills');
    return { ...skill, levels: skill.levels.map(lv => ({ ...lv, cooldownSeconds: cost.cooldownMs / 1000, energyCost: cost.energyCost })) };
  }) }]));
}

export function heroGlossaryEntry({ name, profession }: Pick<HeroData, 'name' | 'profession'>) {
  return [name, { title: name, body: `角色 · ${PROFESSION_NAMES[profession] ?? "未知职业"}` }] as const;
}

export function loadLoadout(): Promise<LoadoutData> {
  if (!loadoutPromise) {
    loadoutPromise = fetchJSON<LoadoutData>(dataUrl("loadout")).then(normalizeHeroRoster).then((data) => {
      const items: (readonly [string, { title: string; body: string }])[] = data.heroes.map(heroGlossaryEntry);
      for (const eq of data.equipment) {
        const set = eq.set ? `\n套装：${eq.set.name}` : "";
        items.push([eq.name, {
          title: `装备 · ${eq.name}`,
          body: `【${SLOT_NAMES[eq.slot] ?? "装备"}】${eq.rarityLabel}${eq.professionName ? ` · ${eq.professionName}` : ""}${set}`,
        }]);
      }
      registerGlossary(items);
      return data;
    });
  }
  return loadoutPromise;
}

export function loadHeroSkills(): Promise<HeroSkillsMap> {
  if (!skillsPromise) {
    skillsPromise = fetchJSON<HeroSkillsMap>(dataUrl("hero-skills")).then(normalizeHeroSkills).then((map) => {
      const items: (readonly [string, { title: string; body: string }])[] = [];
      for (const hero of Object.values(map)) {
        for (const skill of hero.skills) {
          const last = skill.levels[skill.levels.length - 1];
          const text = (last?.description ?? skill.body ?? '').trim();
          if (!skill.title || !text) continue;
          const level = last ? `满级 Lv${last.level}\n` : '';
          items.push([skill.title, {
            title: `${skill.title} · ${skill.kind}`,
            body: `${level}${text}`,
          }]);
        }
      }
      registerGlossary(items);
      return map;
    });
  }
  return skillsPromise;
}

export const SLOT_NAMES: Record<number, string> = {
  1: "武器",
  2: "上装",
  3: "下装",
  4: "耳环",
  5: "戒指",
};

/**
 * 角色职业 id → 名称。
 * hero.position 与 soulessence.validProfession 使用相同编号。
 * 1=爆发、2=破坏、3=猛攻、4=增幅、5=赋予，别按顺序去猜。
 */
export const PROFESSION_NAMES: Record<string, string> = {
  "1": "爆发",
  "2": "破坏",
  "3": "猛攻",
  "4": "增幅",
  "5": "赋予",
};
