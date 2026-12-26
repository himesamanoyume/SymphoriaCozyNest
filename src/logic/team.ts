// 旧资料的文本适配器；已迁移的奇波效果优先走结构化组件。
import { parseMarks } from '../combat/rules/marks';
import { carryPhase } from '../combat/engine/casts';
export { parseMarks };
import { resolvedAttributes, resolvedReduction, resolvedVulnerability, type EffectContext } from './effects';
import { estimateLayers, type KitFacts, type LayerInput } from './layers';
import { petEffectAt, petEffectGroup, petSkillEffects } from './petEffects';
import { contactLayers, petContactRules, techniqueHits } from '../combat/rules/petHits';
import { petProgram, type PetCastFacts } from '../combat/rules/petProgram';
import { petCondition } from '../combat/rules/petConditions';
import { computePetPanel, defaultPetBuild, petSkillText, selectedFactors, type PetBuild, type PetBuildData, type PetProfile } from './petBuild';
import { CATEGORY_ATTR, type TeamMods } from './damage';
import { selectedSkillLevel } from './loadout';
import { conditionMet, detectCondition, namedLayerCounts, scanKit } from './conditions';
import { dataUrl, DataVersionError, fetchJSON } from '../data/client';
import { heroCosts, petSkills } from '../data/combatRules';
import { echoCharges } from '../combat/rules/echo';

export interface PetFactor {
  id: string;
  name: string;
  rarity: number;
  type: string;
  description: string;
}

export interface PetSkill {
  id: string;
  title: string;
  slot: number | null;
  /** 「特技 / 技能 / 合击」这类分类文案（数据里是字符串） */
  category: string | number | null;
  cooldown: number | null;
  descriptions: string[][];
}

export interface PetSkillData {
  levels?: number[];
  name: string;
  element: string;
  factors: PetFactor[];
  specialFactors: { name: string; description: string }[];
  skills: PetSkill[];
}

export type PetSkillsMap = Record<string, PetSkillData>;

let promise: Promise<PetSkillsMap> | null = null;
export function loadPetSkills(): Promise<PetSkillsMap> {
  if (!promise) promise = fetchJSON<PetSkillsMap>(dataUrl("pet-skills")).then(map => {
    for (const [id, pet] of Object.entries(map)) {
      const binding = petSkills[id];
      const technique = pet.skills.find(s => s.category === '特技');
      const joint = pet.skills.find(s => s.category === '合击');
      if (!binding || !technique || technique.id !== binding.technique || joint?.id !== binding.joint) throw new DataVersionError('pet-skills');
      technique.cooldown = binding.cooldown;
    }
    return map;
  });
  return promise;
}

export interface TeamBuff {
  id: string;
  group: string;
  source: string;
  title: string;
  text: string;
  attributes: Record<string, number>;
  /** 结构化易伤使用百分数（1.5 表示 1.5%），面板属性用基点。 */
  vulnerability?: { all: number; elements: Record<string, number> };
  defenseReduction?: number;
  flatDefenseReduction?: number;
  overloadElement?: Record<string, number>;
  structured?: boolean;
}

export const TEAM_SCOPE = /友方|队伍|全队|全体|主控|搭档|出击角色/;

/** 「造成X属性伤害」这种伤害描述里的元素（要求前面有倍率百分比，避免把增益文本里的“X属性伤害提高”算进来）。 */
export function damageElementsOfText(text: string): Set<string> {
  const out = new Set<string>();
  for (const match of text.matchAll(/\d+(?:\.\d+)?%[^。；\n]{0,24}?([火风地木冰水雷光暗])属性(?:超限)?伤害/g)) {
    out.add(match[1]);
  }
  return out;
}

/** 角色靠自己技能能打出的伤害元素（含超限）。 */
export function heroDamageElements(skills?: { skills?: { levels?: { description?: string }[] }[] } | undefined): Set<string> {
  const out = new Set<string>();
  for (const skill of skills?.skills ?? []) {
    for (const level of skill.levels ?? []) {
      for (const element of damageElementsOfText(level.description ?? "")) out.add(element);
    }
  }
  return out;
}

/** 「携带者/自身造成 X 属性伤害后…」这类条件：携带者得真能打出该属性。 */
const CARRIER_TRIGGER = /(携带者|自身|该角色)[^。；\n]{0,24}?(?:造成|引发|施加)([火风地木冰水雷光暗])属性(?:超限)?伤害/;

/**
 * 去掉携带者满足不了的条件句（例如莉莉没有任何「暗属性伤害」，一梦千约的暗属性触发就不该计）。
 * 传 undefined 表示不做过滤（保持旧行为，供没有角色信息的调用方使用）。
 */
export function filterTriggerableText(text: string, carrierElements?: Iterable<string>): string {
  if (!text || !carrierElements) return text;
  const set = carrierElements instanceof Set ? carrierElements : new Set(carrierElements);
  const kept: string[] = [];
  for (const sentence of text.split(/[。；\n]/)) {
    const hit = CARRIER_TRIGGER.exec(sentence);
    if (hit && !set.has(hit[2])) continue;
    kept.push(sentence);
  }
  return kept.join("。");
}

/** 明确限定元素的对象：「火属性搭档」「水属性友方」等 */
const ELEMENT_SCOPE = /([火风地木冰水雷光暗])属性(?:搭档|友方|队友|角色|成员)/;

const ELEMENTS = ["火", "风", "地", "木", "冰", "水", "雷", "光", "暗", "无"] as const;

/** 从角色 tags 里取出元素（tags 形如 ["弓","4星","猛攻","风","木","木精灵族"]） */
export function elementsFromTags(tags?: string[] | null): string[] {
  return (tags || []).filter((t) => (ELEMENTS as readonly string[]).includes(t));
}

export interface BuffParseOptions {
  /** 受益者（主控）的元素；句子里限定了「X属性搭档/友方」时只有匹配才生效 */
  elements?: string[];
  /** 奇波的搭档就是携带它的角色，不是全队。 */
  isPartner?: boolean;
  /** 默认计算主控面板，逐人受疗时也会查询后台成员。 */
  isMain?: boolean;
}

/** 这句话是否适用于当前受益者 */
export function appliesTo(sentence: string, opts?: BuffParseOptions): boolean {
  if (/友方奇波/.test(sentence) && !/友方全体|友方角色|搭档|主控/.test(sentence)) return false;
  if (/搭档/.test(sentence) && !/友方|队伍|全队|主控|出击角色/.test(sentence) && opts?.isPartner === false) return false;
  const m = ELEMENT_SCOPE.exec(sentence);
  if (!m) return true;
  return !!opts?.elements?.includes(m[1]);
}

const ELEMENT_ATTR: Record<string, string> = {
  火: "52",
  风: "53",
  地: "54",
  木: "55",
  冰: "56",
  水: "57",
  雷: "58",
  光: "59",
  暗: "60",
  无: "51",
};

/** 百分比类属性：存的是「万分之一」 */
const PERMIL: Record<string, string> = {
  攻击力: "1001",
  防御力: "1003",
  生命值上限: "1005",
  生命上限: "1005",
  暴击率: "7",
  暴击伤害: "8",
  超限会心率: "231",
  防御穿透: "29",
  伤害: "21",
};

/** 点数类属性：原样累加 */
const FLAT: Record<string, string> = {
  攻击力: "2001",
  防御力: "2003",
  生命值上限: "2005",
  生命上限: "2005",
  超限强度: "2229",
};

/** 解析一段文本里的团队增益（结果按「文本 + 受益者元素」缓存，求解时会被调用上万次） */
/** 整段文字里明确写过的一次触发层数（「获得 3 层」），跨句子取最大。 */
function grantIn(text: string): number {
  let best = 1;
  for (const match of text.matchAll(/(?:获得|赋予|施加|给予)\s*(\d+)\s*层/g)) {
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > best) best = Math.trunc(value);
  }
  return best;
}

const buffCache = new Map<string, { attributes: Record<string, number>; notes: string[]; blocked: { label: string; reason: string }[] }>();

export function parseBuffText(
  text: string,
  opts?: BuffParseOptions,
  layers: LayerInput = {},
): { attributes: Record<string, number>; notes: string[]; blocked: { label: string; reason: string }[] } {
  if (!text) return { attributes: {}, notes: [], blocked: [] };
  const key = `${opts?.isPartner !== false}:${(opts?.elements || []).join(",")}|${JSON.stringify(layers)}|${text}`;
  const hit = buffCache.get(key);
  if (hit) return hit;

  const attributes: Record<string, number> = {};
  const notes: string[] = [];
  // 条件不成立时整句不计入，并把原因带回界面，不再默认生效。
  const blocked: { label: string; reason: string }[] = [];

  const sentences = text.split(/[。；\n]/).map((s) => s.trim()).filter(Boolean);

  for (const s of sentences) {
    if (!TEAM_SCOPE.test(s)) continue;
    if (!appliesTo(s, opts)) continue;
    const condition = detectCondition(s);
    if (condition) {
      const result = conditionMet(condition.id, layers, s);
      if (!result.met) {
        blocked.push({ label: condition.label, reason: result.reason });
        continue;
      }
    }

    // 叠层默认只吃第一层；「上限不超过 X%」是满层天花板，不再当实际值。
    const stacks = estimateLayers(s, { ...layers, grant: Math.max(layers.grant ?? 1, grantIn(text)) }).layers;
    if (!stacks) continue;

    // 同一条句子里同一个属性只取一次（「每 100 点额外提高」和「上限」都是同一条属性的修饰）
    const local: Record<string, number> = {};
    const put = (id: string, value: number) => {
      local[id] = Math.max(local[id] || 0, value);
    };

    let m: RegExpExecArray | null;
    const elemRe = /([火风地木冰水雷光暗]属性伤害(?:(?:和|与|、)[火风地木冰水雷光暗]属性伤害)*)提高\s*([\d.]+)\s*%/g;
    while ((m = elemRe.exec(s))) {
      const value = Number(m[2]) * stacks * 100;
      for (const el of m[1].matchAll(/([火风地木冰水雷光暗])属性伤害/g)) {
        put(ELEMENT_ATTR[el[1]], value);
      }
    }

    const dmgRe = /(?:造成的?|全队|友方全体|主控角色)伤害提高\s*([\d.]+)\s*%/g;
    while ((m = dmgRe.exec(s))) put('21', Number(m[1]) * stacks * 100);
    for (const bonus of s.matchAll(/((?:普攻|重击|星鸣技|跃击|星决技)(?:(?:与|和|、)(?:普攻|重击|星鸣技|跃击|星决技))*)伤害提高\s*([\d.]+)%/g)) {
      for (const kind of bonus[1].split(/[与和、]/)) put(CATEGORY_ATTR[kind], Number(bonus[2]) * stacks * 100);
    }

    const statRe =
      /(攻击力|防御力|生命值上限|生命上限|暴击率|暴击伤害|超限会心率|防御穿透|超限强度)提高\s*([\d.]+)\s*(%|点)?/g;
    while ((m = statRe.exec(s))) {
      const name = m[1];
      const raw = Number(m[2]);
      const unit = m[3] || "";
      const v = raw * stacks;

      if (name === "超限强度") {
        // 「超限强度提高 X%」是百分比加成（1229），「提高 X 点」才是固定值（2229）
        if (unit === "%") put("1229", v * 100);
        else put(FLAT["超限强度"], v);
        continue;
      }
      if (unit === "%" || !unit) put(PERMIL[name], v * 100);
      else put(FLAT[name], v);
    }

    for (const [id, v] of Object.entries(local)) {
      attributes[id] = Math.max(attributes[id] || 0, v);
      notes.push(`${id} +${v}`);
    }
  }

  const result = { attributes, notes, blocked };
  buffCache.set(key, result);
  return result;
}

const SELF_STAT_ATTR: Record<string, string> = {
  攻击力: "1001",
  防御力: "1003",
  生命值上限: "1005",
  生命上限: "1005",
  暴击率: "7",
  暴击伤害: "8",
  超限会心率: "231",
  防御穿透: "29",
};

const SELF_FLAT_ATTR: Record<string, string> = {
  攻击力: "2001",
  防御力: "2003",
  生命值上限: "2005",
  生命上限: "2005",
  超限强度: "2229",
};

const selfBuffCache = new Map<string, { attributes: Record<string, number>; mods: TeamMods; blocked: { label: string; reason: string }[] }>();

/** 「自身 / 携带者」面板效果：灵子技能、套装 4 件等。团队句交给 parseBuffText。 */
export function parseSelfBuffText(text: string, layers: LayerInput = {}): { attributes: Record<string, number>; mods: TeamMods; blocked: { label: string; reason: string }[] } {
  if (!text) return { attributes: {}, mods: {}, blocked: [] };
  const cacheKey = `${JSON.stringify(layers)}|${text}`;
  const hit = selfBuffCache.get(cacheKey);
  if (hit) return hit;
  const attributes: Record<string, number> = {};
  const mods: TeamMods = {};
  const blocked: { label: string; reason: string }[] = [];
  const addAttr = (id: string | undefined, value: number) => {
    if (id && value) attributes[id] = (attributes[id] || 0) + value;
  };

  // 具名叠层（花舞/积累/威势…）：层数可能写在别的句子里，先合起来算。
  const named = namedLayerCounts(text, layers);
  for (const raw of text.split(/[。；\n]/)) {
    const s = raw.trim();
    if (!s) continue;
    if (!/自身|携带者/.test(s)) continue;
    if (/全队|友方全体|队友|队伍/.test(s)) continue;
    // 「奇波搭档」「受治疗角色」只作用于别人，不算到携带者身上。
    if (/奇波搭档|奇波造成|受治疗角色/.test(s)) continue;
    const namedName = /「([^」]+)」/.exec(s)?.[1];
    // 定义句：写着「每层 +X」和可叠加层数 → 按整套文字里实际拿到的层数算。
    const namedDef = Boolean(namedName) && /(?:可叠加|至多可叠加)\s*\d+\s*层/.test(s) && /提高\s*[\d.]+\s*%/.test(s);
    const namedCount = namedDef && namedName ? (named.layers.get(namedName) ?? 0) : 0;
    if (namedDef) {
      if (!namedCount) {
        const condition = detectCondition(s);
        blocked.push(condition?.id === 'elapsed' ? { label: condition.label, reason: condition.basis }
          : { label: `「${namedName}」层数`, reason: `这套循环拿不到「${namedName}」层数` });
        continue;
      }
    } else {
      const condition = detectCondition(s);
      if (condition) {
        const met = conditionMet(condition.id, layers, s);
        if (!met.met) {
          blocked.push({ label: condition.label, reason: met.reason });
          continue;
        }
      }
    }

    const n = namedDef
      ? namedCount
      : estimateLayers(s, { ...layers, grant: Math.max(layers.grant ?? 1, grantIn(text)) }).layers;
    if (!n) continue;
    const scaled = (x: number) => x * n;

    let m: RegExpExecArray | null;
    // 面板里的比率属性统一是「百分比 ×100」（与 parseBuffText / 装备同单位），
    // 少了这个 ×100 会让「自身造成的伤害提高 10%」只算 0.1%。
    const elemRe = /([火风地木冰水雷光暗])属性伤害提高\s*([\d.]+)\s*%/g;
    while ((m = elemRe.exec(s))) addAttr(ELEMENT_ATTR[m[1]], scaled(Number(m[2])) * 100);
    const catRe = /(普攻|重击|星鸣技|跃击|星决技)伤害提高\s*([\d.]+)\s*%/g;
    while ((m = catRe.exec(s))) addAttr(CATEGORY_ATTR[m[1]] ?? "21", scaled(Number(m[2])) * 100);
    const dmgRe = /造成的?伤害提高\s*([\d.]+)\s*%/g;
    while ((m = dmgRe.exec(s))) addAttr("21", scaled(Number(m[1])) * 100);
    if (/超限伤害提高/.test(s)) {
      const v = scaled(Number(/超限伤害提高\s*([\d.]+)\s*%/.exec(s)?.[1] ?? 0));
      mods.overloadDamage = (mods.overloadDamage || 0) + v;
    }
    if (/全属性伤害提高/.test(s)) {
      const v = scaled(Number(/全属性伤害提高\s*([\d.]+)\s*%/.exec(s)?.[1] ?? 0));
      mods.allElement = (mods.allElement || 0) + v;
    }
    const statRe = /(攻击力|防御力|生命值上限|生命上限|暴击率|暴击伤害|超限会心率|防御穿透|超限强度)提高\s*([\d.]+)\s*(%|点)?/g;
    while ((m = statRe.exec(s))) {
      const name = m[1];
      const unit = m[3] || "";
      const v = scaled(Number(m[2]));
      if (name === "超限强度") {
        if (unit === "%") addAttr("1229", v * 100);
        else addAttr(SELF_FLAT_ATTR[name], v);
        continue;
      }
      if (unit === "%" || !unit) addAttr(SELF_STAT_ATTR[name], v * 100);
      else addAttr(SELF_FLAT_ATTR[name], v);
    }
  }
  const result = { attributes, mods, blocked };
  selfBuffCache.set(cacheKey, result);
  return result;
}

export interface PlannedCast {
  id?: string;
  title: string;
  kind: string;
  text: string;
  times: number;
  /** 战斗计划只在解析星携主动作时读取一次，后续不再扫描叙述。 */
  phase?: ReturnType<typeof carryPhase>;
  /** 准备期按次拆开的充能施放序号，从 1 开始。 */
  charge?: number;
  produces: Record<string, number>;
  cooldown?: number | null;
  level?: number;
}

/** 仅认施放/充能次数，不把多段伤害、派生或冷却重置当成额外施放。 */
export function plannedCastCount(kind: string, text: string): number {
  const count = new RegExp(`${kind}\\s*(?:可|最多可?|至多可?)\\s*(?:充能|连续施放|连续释放|施放|释放)\\s*([1-9]\\d*|[一二两三四五])\\s*次`).exec(text)?.[1];
  return count ? ({ 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5 } as Record<string, number>)[count] ?? Number(count) : 1;
}

const scaledMarks = (marks: Record<string, number>, times: number) =>
  Object.fromEntries(Object.entries(marks).map(([element, count]) => [element, count * times]));

/** 只有完整星决按全中取得正文上限估算；缺少逐击产印时点，不按目标数或单个元素行发放。 */
export function cappedUltimate(id: string | undefined, text: string) {
  if (id !== '10100313' && id !== '10200113') return;
  const element = id === '10100313' ? '火' : '风';
  if (text.includes(`命中敌方后，至多获得3枚${element}印记`)) return { element, count: 3 };
}

/** 仅本体可直接获得的印记。编辑器与准备计划共用；勇气之灵降临的产出另排在星决支付后。 */
export function directMarks(id: string | undefined, text: string) {
  const body = text.split(/【(?:星结合击|极限反击|精准防御|完美招架)】/)[0];
  const base = id === '19900812' ? body.split('在「喵喵连击」')[0] : body;
  const source = base.split(/[。；\n]/).filter(s => !/下次|每两次|每次|至多获得|若|蓄力段数|施放派生/.test(s)).join('。');
  return { ...parseMarks(source).produces };
}

/** 已收录的星鸣技按技能表取初始充能，定弦额外次数在 gradedCasts 中处理。 */
export function teammateCasts(skills: readonly { id?: string; title: string; kind?: string; levels: { level: number; description: string; cooldownSeconds?: number | null }[] }[], levels?: Readonly<Record<string, number>>): PlannedCast[] {
  return ['星鸣技', '星决技'].flatMap(kind => {
    const skill = skills.find(s => s.kind === kind && !/^被动技能\d+$/.test(s.title));
    const rec = skill && selectedSkillLevel(skill, levels);
    if (!skill || !rec) return [];
    // 枫糖的星鸣第二段需要先获得喵喵连击，准备顺序中尚未放星决或重击。
    const text = skill.id === '19900812' ? rec.description.split('在「喵喵连击」')[0] : rec.description;
    const times = kind === '星鸣技' && skill.id && heroCosts[skill.id] ? echoCharges(skill.id, 0) : plannedCastCount(kind, text);
    return [{ id: skill.id, title: skill.title, kind, text, times, produces: scaledMarks(directMarks(skill.id, text), times), cooldown: rec.cooldownSeconds, level: rec.level }];
  });
}

/** 准备阶段假设每位队友上场一次再离场。仅加入星携本体，不连带极限反击、格挡或合击。 */
export function supportCasts(skills: Parameters<typeof teammateCasts>[0], levels?: Parameters<typeof teammateCasts>[1]) {
  const plan = teammateCasts(skills, levels).map(c => {
    const text = c.text.split('【星结合击】')[0];
    const capped = cappedUltimate(c.id, text);
    return { ...c, text, produces: capped ? { [capped.element]: capped.count } : c.produces };
  });
  const skill = skills.find(s => s.kind === '星携技');
  const rec = skill && selectedSkillLevel(skill, levels);
  if (!skill || !rec) return plan;
  const text = rec.description.split(/【(?:极限反击|精准防御|完美招架)】/)[0];
  const cast: PlannedCast = { id: skill.id, title: skill.title, kind: '星携技', text, times: 1,
    produces: parseMarks(text).produces, cooldown: rec.cooldownSeconds, level: rec.level };
  const phase = carryPhase(text);
  cast.phase = phase;
  if (phase === 'enter') plan.unshift(cast);
  else if (phase === 'leave') plan.push(cast);
  return plan;
}

export function petTechniques(pet: PetSkillData | undefined, level = 100) {
  const skills = (pet?.skills ?? []).filter(s => s.category === '特技');
  if (!pet?.levels) return skills;
  const count = Math.max(1, pet.levels.filter(min => min <= level).length);
  return skills.map(s => count >= s.descriptions[0].length ? s : { ...s, descriptions: [s.descriptions[0].slice(0, count)] });
}

export function petTechniqueCasts(pet: PetSkillData | undefined, profile?: PetProfile, petLevel?: number): PlannedCast[] {
  return petTechniques(pet, petLevel).slice(0, 1).map(s => {
    const text = petSkillText(s);
    const level = s.descriptions?.[0]?.length ?? 0;
    const program = petProgram(s);
    // 缺少编译记录的兼容预览只读取档案。正式目录按整次施放给印，不按命中再乘。
    const produces = { ...program?.gain };
    if (!program) for (const m of profile?.marks ?? []) {
      if (['获得', '添加'].includes(m.action) && m.skillId === s.id && m.levels.includes(level)) produces[m.element] = m.count;
    }
    return { id: s.id, title: s.title, kind: '奇波特技', text, times: 1, produces, cooldown: s.cooldown, level };
  });
}

export function layersFromCasts(plan: readonly PlannedCast[]): LayerInput {
  const castsByKind: Record<string, number> = {};
  const marks = (cast: PlannedCast) => Object.values(cast.produces).reduce((a, b) => a + b, 0);
  for (const cast of plan) castsByKind[cast.kind] = (castsByKind[cast.kind] ?? 0) + cast.times;
  return {
    casts: plan.reduce((sum, cast) => sum + cast.times, 0),
    castsByKind,
    castReason: plan.map(cast => `${cast.kind}「${cast.title}」×${cast.times}`).join('、'),
    marksGained: plan.reduce((sum, cast) => sum + marks(cast), 0),
    marksBeforeUltimate: plan.filter(cast => cast.kind === '星鸣技').reduce((sum, cast) => sum + marks(cast), 0),
    ultimateHeal: plan.some(cast => cast.kind === '星决技' && scanKit([cast.text]).heal),
    carryPhase: carryPhase(plan.find(c => c.kind === '星携技')?.text ?? ''),
    // 有产出不代表实际花掉；这里没有主控轴的消耗记录。
    ...kitOf(plan.map(cast => cast.text)),
  };
}

/** 计划里的技能文字决定能触发哪些状态（追击/护盾/治疗…）。 */
function kitOf(texts: readonly string[]): { chase: number; kit: KitFacts } {
  const facts = scanKit(texts);
  return { chase: facts.chase, kit: facts };
}

/** 汇总一只奇波能提供的团队增益 */
// 同一版本也可能修订源脉或因子。让每份培养数据和物种档案各有自己的缓存，
// 旧版无培养资料的预览不与实际面板共用。数据快照只读，切换后允许整批被回收。
const petBuffCache = new WeakMap<PetSkillData, Map<string, TeamBuff[]>>();
const petSourceIds = new WeakMap<PetBuildData | PetProfile, number>();
let nextSourceId = 0;
function petSourceId(source: PetBuildData | PetProfile) {
  let id = petSourceIds.get(source);
  if (id === undefined) petSourceIds.set(source, id = ++nextSourceId);
  return id;
}

export function petTeamBuffs(
  pet: PetSkillData | undefined,
  opts?: BuffParseOptions,
  setup?: { data: PetBuildData; profile: PetProfile; build?: PetBuild; facts?: PetCastFacts; inherited?: Readonly<Record<string, number>>; technique?: import('./skills').ParsedSkill; eventAxis?: boolean },
  battle?: { broken?: boolean; breakable?: boolean },
): TeamBuff[] {
  if (!pet) return [];
  let cache = petBuffCache.get(pet);
  if (!cache) petBuffCache.set(pet, cache = new Map());
  const cacheKey = `${opts?.isMain !== false}:${opts?.isPartner !== false}:${(opts?.elements || []).join(",")}:${battle ? JSON.stringify(battle) : '-'}:${setup ? JSON.stringify([petSourceId(setup.data), petSourceId(setup.profile), setup.build ?? null, setup.facts, setup.inherited, setup.technique?.level, setup.eventAxis]) : 'legacy'}`;
  const hit = cache.get(cacheKey);
  if (hit) return hit;
  const out: TeamBuff[] = [];
  const build = setup ? setup.build ?? defaultPetBuild(setup.profile) : null;
  const factors = setup && build ? selectedFactors(setup.data, setup.profile, build) : null;
  const panel = setup && build && factors ? computePetPanel(setup.data, setup.profile, build, factors, setup.inherited) : null;
  // 正式培养已有实际次数和条件，只有缺培养档案的旧预览需要从文字猜测触发能力。
  const petLayers: LayerInput = setup ? {} : { ...layersFromCasts(petTechniqueCasts(pet)), ...battle };
  const effectContext: EffectContext = {
    targetKind: 'hero', targetElements: opts?.elements ?? [], isPartner: opts?.isPartner !== false, isMain: opts?.isMain !== false,
    sourceBase: panel?.base ?? {}, sourceTotal: panel?.total ?? {},
  };
  const addSource = (title: string, text: string, id: string, level = 1) => {
    if (['50060901', '50061001', '50061101'].includes(id)) return; // 「缘」由固有特性统一结算
    const facts = setup?.facts;
    if (id === '533802') {
      const choice = petCondition(id, facts)?.debuff;
      if (choice && choice !== 'attack') out.push({ id, title, group: `${id}:${choice}`, source: pet.name, text, attributes: {}, structured: true,
        ...(choice === 'defense' ? { flatDefenseReduction: 480 } : { vulnerability: { all: 10, elements: {} } }) });
      return;
    }
    const explicit = petEffectAt(id, level);
    // 未迁移的六维缩放不再按上限冒充实际数值。
    if (setup && !explicit) return; // 正式配装只执行具体规则，禁止文字把自身/条件增益发给主控。
    const structured = Boolean(explicit && (panel || !petSkillEffects.has(id)));
    const parts = setup?.technique?.damage ?? (setup?.eventAxis ? [] : undefined);
    const contacts = !petContactRules.has(id) ? undefined : setup?.eventAxis ? 1 : parts
      ? contactLayers(id, parts.reduce((sum, part) => sum + part.hits, 0), parts)
      : techniqueHits(petTechniques(pet, panel?.level)[0], id, facts, setup?.profile.traits);
    if (contacts === 0) return;
    if (id === '5101307' && !setup?.eventAxis && !(parts ? parts.some(p => p.petGain?.木) : petTechniqueCasts(pet, setup?.profile).some(c => c.produces['木']))) return;
    if (['532071', '532072', '532073'].includes(id) && (facts?.elapsed ?? 0) >= 10) return;
    const priorCasts = facts?.normalCasts ?? 0, techniques = 1 + (facts?.priorTechniques ?? 0);
    if (id === '5101304' && !priorCasts) return;
    const fate = ['520190', '520189', '520174'].includes(id);
    // 既有缘聚才授权本次追加攻击，施放后叠满只给后续主控增益。
    // 飞绒的叠层来自本次领域的周期，不是此前特技施放次数。无时刻时只按一次有效脉冲估算。
    const layers = id === '50012402' || id === '50012502' || (fate && setup?.eventAxis) ? 1 : contacts ?? (fate ? facts?.fateReady ? 9 : Math.min(9, techniques * 4 + priorCasts)
      : id === '5101304' ? priorCasts : id === '533820' ? priorCasts + techniques : setup ? techniques : estimateLayers(text ?? '', petLayers).layers);
    const context: EffectContext = { ...effectContext, layers };
    const attributes = structured && explicit ? resolvedAttributes(explicit, context)
      : (setup && /本奇波每有/.test(text)) ? {} : parseBuffText(text, opts, petLayers).attributes;
    if (fate && layers >= 9 && structured) attributes['52'] = (attributes['52'] ?? 0) + 500;
    // 结构化效果里的「敌方受到 X 伤害提高」要走易伤通道，属性通道装不下。
    const vulnerability = structured && explicit ? resolvedVulnerability(explicit, context) : { all: 0, elements: {} };
    const hasVulnerability = vulnerability.all !== 0 || Object.keys(vulnerability.elements).length > 0;
    const defenseReduction = structured && explicit ? resolvedReduction(explicit, layers) : 0;
    const overloadElement: Record<string, number> = {};
    if (structured) for (const effect of explicit!.effects) if (effect.kind === 'overloadElement' && effect.target.scope === 'party' && effect.target.kind === 'hero') {
      overloadElement[effect.element] = (overloadElement[effect.element] ?? 0) + effect.amount;
    }
    // 只给独立乘区（如「光超限伤害提高」）而不落面板属性的效果也要列出来，
    // 否则它们既进不了增益列表，也永远不会被 mergeMods 计入。
    const scalarMod = !structured && TEAM_SCOPE.test(text) && appliesTo(text, opts) &&
      /超限伤害提高|全属性伤害提高/.test(text);
    const hasOverload = Object.keys(overloadElement).length > 0;
    if (Object.keys(attributes).length || scalarMod || hasVulnerability || hasOverload || defenseReduction) {
      out.push({
        id, group: petEffectGroup(id), source: pet.name, title, text, attributes, structured,
        ...(defenseReduction ? { defenseReduction } : {}),
        ...(hasOverload ? { overloadElement } : {}),
        ...(hasVulnerability ? { vulnerability } : {}),
      });
    }
  };

  // 无培养档案的旧预览只有先天候选池，同名取最高档。实际配装直接使用全部已选因子。
  const family = new Map<string, PetFactor>();
  for (const f of pet.factors || []) {
    const base = (f.name || "").split("·")[0];
    const cur = family.get(base);
    if (!cur || (f.rarity ?? 0) > (cur.rarity ?? 0)) family.set(base, f);
  }

  for (const f of factors ?? family.values()) addSource(`因子 · ${f.name}`, f.description, f.id);
  for (const t of setup?.profile.traits ?? []) addSource(`固有特性 · ${t.title}`, t.body, t.id);
  for (const s of petTechniques(pet, panel?.level).slice(0, 1)) addSource(s.title, petSkillText(s), s.id, s.descriptions[0].length);

  if (cache.size >= 128) cache.clear();
  cache.set(cacheKey, out);
  return out;
}
