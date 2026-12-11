// 装备/属性数据加载与类型定义
// 数据来源：promilia.wiki /content/v2/hero-loadout.json（已精简到 public/data）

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
  if (!enemyPromise) enemyPromise = fetchJSON<Enemy[]>("/data/enemies.json").then((list) => list.filter((e) => e.levels.length > 0));
  return enemyPromise;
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

/** 数据版本：改动 public/data 下的文件后递增，避免浏览器用旧缓存 */
const DATA_VERSION = "4";

async function fetchJSON<T>(url: string): Promise<T> {
  const r = await fetch(`${url}?v=${DATA_VERSION}`);
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return (await r.json()) as T;
}

// Wiki separates the two appearances. Their combat stats and skill levels are identical.
const STAR_TRAVELER = "199001";
const STAR_TRAVELER_ALTERNATE = "199002";
const STAR_TRAVELER_NAME = "星临者";
const STAR_TRAVELER_AVATAR = "/heroes/star-traveler.webp";

export function normalizeHeroRoster(data: LoadoutData): LoadoutData {
  const hasPrimary = data.heroes.some(({ id }) => id === STAR_TRAVELER);
  return {
    ...data,
    heroes: data.heroes.flatMap((hero) => {
      if (hero.id === STAR_TRAVELER_ALTERNATE && hasPrimary) return [];
      if (hero.id !== STAR_TRAVELER && hero.id !== STAR_TRAVELER_ALTERNATE) return [hero];
      return [{ ...hero, id: STAR_TRAVELER, name: STAR_TRAVELER_NAME }];
    }),
  };
}

export function normalizeHeroSkills(skills: HeroSkillsMap): HeroSkillsMap {
  const { [STAR_TRAVELER]: primary, [STAR_TRAVELER_ALTERNATE]: alternate, ...rest } = skills;
  const entry = primary ?? alternate;
  return entry ? { ...rest, [STAR_TRAVELER]: { ...entry, name: STAR_TRAVELER_NAME, avatar: STAR_TRAVELER_AVATAR } } : rest;
}

export function loadLoadout(): Promise<LoadoutData> {
  if (!loadoutPromise) loadoutPromise = fetchJSON<LoadoutData>("/data/loadout.json").then(normalizeHeroRoster);
  return loadoutPromise;
}

export function loadHeroSkills(): Promise<HeroSkillsMap> {
  if (!skillsPromise) skillsPromise = fetchJSON<HeroSkillsMap>("/data/hero-skills.json").then(normalizeHeroSkills);
  return skillsPromise;
}

export const SLOT_NAMES: Record<number, string> = {
  1: "武器",
  2: "上装",
  3: "下装",
  4: "耳环",
  5: "戒指",
};

/** 角色职业 id → 名称 */
export const PROFESSION_NAMES: Record<string, string> = {
  "1": "增幅",
  "2": "破坏",
  "3": "猛攻",
  "4": "赋予",
  "5": "爆发",
};
