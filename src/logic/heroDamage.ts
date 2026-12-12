import { dataUrl, fetchJSON } from "../data/client";
import type { DamageBasis, DamageComponent, DamageType, ParsedSkill } from "./skills";

/** hero-damage.json：Wiki 逐动作伤害组的紧凑表（见 scripts/wiki/heroes.mjs）。 */
export interface HeroDamageGroup {
  /** Wiki 组序号 */
  i: number;
  /** 组名，例如 "普攻1 hit1" */
  n: string;
  /** 动作标签，例如 "普攻" / "重击" / "子动作 10700142" */
  a: string;
  /** 动作所属技能 id */
  s: string;
  /** damagePercent，2 位小数；变量/条件组为 null */
  r: number | null;
  /** 原始伤害文本 */
  t: string;
  /** damageType：6 = 真实伤害，7 = 不可暴击，1/2/3/4 = 常规 */
  y: number;
  /** damageElementalType：0 无，1 火，2 风，3 地，4 木，5 冰，6 水，7 雷，8 光，9 暗 */
  e: number;
  b: string;
  /** confirmed / raw */
  st: string;
  /** 已核对命中次数 */
  h: number;
  /** [startFrame, frameCount, hitFrame, hitCount, condition] */
  w: (number | string | null)[][];
}

export interface HeroDamageLevel {
  notice: string;
  groups: HeroDamageGroup[];
}

export interface HeroDamageData {
  schema: number;
  source: string;
  gameVersion: string;
  resourceVersion: string;
  note: string;
  heroes: Record<
    string,
    {
      name: string;
      skills: Record<string, { title: string; kind: string; levels: Record<string, HeroDamageLevel> }>;
    }
  >;
}

const ELEMENT_BY_ID: Record<number, string> = {
  0: "无",
  1: "火",
  2: "风",
  3: "地",
  4: "木",
  5: "冰",
  6: "水",
  7: "雷",
  8: "光",
  9: "暗",
};

const KNOWN_CATEGORIES = new Set(["普攻", "重击", "闪击", "跃击", "星鸣技", "星决技", "星携技", "天赋技"]);

function categoryOf(group: HeroDamageGroup, skillKind: string): string {
  const action = group.a || "";
  if (/^普攻/.test(action)) return "普攻";
  if (KNOWN_CATEGORIES.has(action)) return action;
  const text = `${action} ${group.n || ""} ${group.t || ""}`;
  if (/E技能|星鸣技/.test(text)) return "星鸣技";
  if (/必杀技|星决技/.test(text)) return "星决技";
  if (/星携技|入场/.test(text)) return "星携技";
  if (/重击/.test(text)) return "重击";
  if (/跃击|下落/.test(text)) return "跃击";
  if (/闪击/.test(text)) return "闪击";
  if (/普攻/.test(text)) return "普攻";
  return KNOWN_CATEGORIES.has(skillKind) ? skillKind : "其他";
}

function basisOf(word: string): DamageBasis {
  if (word === "DEF") return "DEF";
  if (word === "MAXHP") return "MAXHP";
  return "ATK";
}

const CN_NUM = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const cn = (value: number) => CN_NUM[value] ?? String(value);

/** 正式段落名：普攻第N段 / E 的主段与后续段；重击、跃击等保持动作名。 */
function stageOf(group: HeroDamageGroup): string {
  const action = group.a || "";
  const basic = /^普攻第(\d+)段$/.exec(action);
  if (basic) return `第${cn(Number(basic[1]))}段`;
  if (action === "普攻") return "第一段";
  if (action === "星鸣技") return "第一段";
  if (/星鸣技后续/.test(action)) return "第二段";
  if (action.startsWith("子动作") && /E技能|星鸣技/.test(group.n || "")) return "第二段";
  if (["重击", "闪击", "跃击", "星结合击", "星决技", "星携技"].includes(action)) return action;
  if (action.startsWith("星鸣技")) return "第一段";
  return "";
}

function hitOf(group: HeroDamageGroup): string {
  const range = /hit\s*(\d+)\s*[~～-]\s*(\d+)/i.exec(group.n);
  if (range) return `第${cn(Number(range[1]))}~${cn(Number(range[2]))}击`;
  const single = /hit\s*(\d+)/i.exec(group.n);
  return single ? `第${cn(Number(single[1]))}击` : "";
}

function stageRank(stage: string): number {
  const match = /^第(.+)段$/.exec(stage);
  if (!match) return 100;
  const value = CN_NUM.indexOf(match[1]);
  return value > 0 ? value : 100;
}

function hitRank(hit: string): number {
  const match = /^第([零一二三四五六七八九十\d]+)/.exec(hit);
  if (!match) return 0;
  const value = CN_NUM.indexOf(match[1]);
  return value > 0 ? value : Number(match[1]) || 0;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 把 Wiki 原生的内部命名整理成正式名称（去角色名、方括号、hit 后缀）。 */
function prettyName(group: HeroDamageGroup, heroName: string): string {
  let text = group.n || "";
  if (heroName) {
    text = text.replace(new RegExp(`^${escapeRegExp(heroName)}\\s*[-–—·]\\s*`), "");
  }
  text = text
    .replace(/【([^】]+)】/g, "$1")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/hit\s*(\d+)\s*[~～-]\s*(\d+)/gi, " 第$1~$2击")
    .replace(/hit\s*(\d+)/gi, " 第$1击")
    .replace(/\s*hit\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  const parts = text
    .split(/\s*[·|]\s*/)
    .map((part) => part.trim())
    .filter((part) => part && part !== "无");
  return parts.length ? parts.join(" · ") : group.a || "伤害";
}

/** 只把 Wiki 已核对（confirmed）、带倍率与命中次数的组变成可加入输出轴的原生单段。 */
export function nativeHitComponents(
  skill: ParsedSkill,
  data: HeroDamageData | null | undefined,
  heroId: string,
): DamageComponent[] {
  if (!data) return [];
  const hero = data.heroes[heroId];
  const own = hero?.skills[skill.id]?.levels[String(skill.level)];
  if (!hero || !own) return [];

  // 同一个动作可能被 Wiki 挂在另一个技能的 damageDetails 下（例如 E 的 42%×4 挂在普攻）。
  const actionIds = new Set(own.groups.map((group) => group.s).filter(Boolean));
  const candidates: HeroDamageGroup[] = [];
  for (const detail of Object.values(hero.skills)) {
    const level = detail.levels[String(skill.level)];
    if (!level) continue;
    for (const group of level.groups) {
      if (group.s && actionIds.has(group.s)) candidates.push(group);
    }
  }

  const seen = new Set<string>();
  const eligible: HeroDamageGroup[] = [];
  const textCategories = new Set(skill.damage.filter((component) => !component.native).map((component) => component.category));
  for (const group of candidates) {
    if (group.st !== "confirmed") continue;
    if (group.r === null || !Number.isFinite(group.r) || !(group.h > 0)) continue;
    // 10 = 条件/叠层/超限占位；0 = 无伤害类型。真正的超限由正文的印记段负责。
    if (group.y === 10 || group.y === 0) continue;

    const category = categoryOf(group, skill.kind);
    if (textCategories.size && !textCategories.has(category)) continue;

    const dedupe = `${group.s}|${group.a}|${group.n}|${group.r}|${group.h}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    eligible.push(group);
  }

  // 同一段可能有多个 confirmed 分支（例如 E 的 42%/10%/20% 都打在同一组帧上）。
  // 优先保留总额能和正文某个倍率对上的分支；只有一个分支时原样保留。
  const textRatios = skill.damage.map((component) => component.ratio).filter(Number.isFinite);
  const byStage = new Map<string, HeroDamageGroup[]>();
  for (const group of eligible) {
    const stage = stageOf(group);
    const list = byStage.get(stage) ?? [];
    list.push(group);
    byStage.set(stage, list);
  }

  const selected: { group: HeroDamageGroup; stage: string; hit: string }[] = [];
  for (const [stage, groups] of byStage) {
    const byAction = new Map<string, HeroDamageGroup[]>();
    for (const group of groups) {
      const key = group.a || "";
      const list = byAction.get(key) ?? [];
      list.push(group);
      byAction.set(key, list);
    }
    let actionSets = [...byAction.values()];
    if (actionSets.length > 1) {
      const matching = actionSets.filter((set) =>
        textRatios.some((ratio) => Math.abs(set.reduce((sum, group) => sum + (group.r ?? 0) * group.h, 0) - ratio) <= 0.5),
      );
      if (matching.length) actionSets = matching;
    }

    for (const set of actionSets) {
      const byName = new Map<string, HeroDamageGroup[]>();
      for (const group of set) {
        const key = group.n || "";
        const list = byName.get(key) ?? [];
        list.push(group);
        byName.set(key, list);
      }
      for (const nameGroups of byName.values()) {
        let keep = nameGroups;
        // 同名、单次命中、倍率不同的组是同一击的变体（如 84%/2100%），按正文选一个。
        if (nameGroups.length > 1 && nameGroups.every((group) => group.h === 1) && new Set(nameGroups.map((group) => group.r)).size > 1) {
          const matching = nameGroups.filter((group) =>
            textRatios.some((ratio) => Math.abs((group.r ?? 0) - ratio) <= 0.5),
          );
          if (matching.length === 1) keep = matching;
        }
        for (const group of keep) selected.push({ group, stage, hit: hitOf(group) });
      }
    }
  }

  selected.sort((a, b) =>
    stageRank(a.stage) - stageRank(b.stage) ||
    hitRank(a.hit) - hitRank(b.hit) ||
    (a.group.n || "").localeCompare(b.group.n || "", "zh-CN"),
  );

  return selected.map(({ group, stage, hit }, index) => {
    const category = categoryOf(group, skill.kind);
    const cleanName = prettyName(group, hero.name);
    const body = stage && hit && stageRank(stage) < 100
      ? `${stage} ${hit}`
      : [stage, cleanName].filter(Boolean).join(" · ") || "伤害";
    return {
      key: `${skill.id}:native:${index}`,
      name: `原生 · ${body}`,
      label: `${category} · ${group.r}%${group.h > 1 ? ` ×${group.h}` : ""}`,
      basis: basisOf(group.b),
      ratio: group.r ?? 0,
      hits: group.h,
      element: ELEMENT_BY_ID[group.e] ?? "无",
      type: (group.y === 6 ? "true" : "normal") as DamageType,
      category,
      canCrit: group.y !== 6 && group.y !== 7,
      sourceText: group.t || group.n,
      native: true,
      nativeAction: group.a,
      nativeSkillId: group.s,
    };
  });
}

let damagePromise: Promise<HeroDamageData> | null = null;

export function loadHeroDamage(): Promise<HeroDamageData> {
  if (!damagePromise) damagePromise = fetchJSON<HeroDamageData>(dataUrl("hero-damage"));
  return damagePromise;
}
