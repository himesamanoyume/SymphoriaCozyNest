/**
 * 本地伤害段：把客户端元素表（TDSkillsubEleValueTable）逐行导出转成可展示、可计算的段。
 *
 * 数据来源（全部本地只读导出）：
 * - hero-damage-local.json   技能 → 等级 → [[elementId, 每次命中百分比]]
 * - hero-element-names.json  elementId → [elementName, describe]
 * - hero-skill-tree.json     skillId → [名称, 父技能]
 * - hero-element-attrs.json  elementId → [属性, 伤害类型, 倍率基准]
 *
 * 命名规范：有分段标「第N段」，段内有多次命中标「第M击」，中间带空格；
 * 只有一击不写「击」，没有分段不写「段」。
 */
import { DataVersionError, dataUrl, fetchJSON } from "../data/client";
import { equalHitGroups } from '../data/combatRules';
import { resolveHeroFormula, type HeroFormulas } from "../combat/formulas/hero";
import { compileSummons } from '../combat/formulas/summons';
import { compileFireworks } from '../combat/rules/fireworks';
import { compileRuby } from '../combat/rules/ruby';
import { compileChiyo } from '../combat/rules/chiyo';
import { arrowHits, contactHits, hitSequence, interleavedFrames, observedHits, projectileHits, verifiedHits } from '../combat/formulas/hits';
import type { DamageComponent, DamageType, ParsedSkill } from "./skills";

export interface LocalDamageData {
  schema: number;
  source: string;
  note: string;
  skills: Record<string, Record<string, [number, number][]>>;
}

export interface ElementNames {
  schema: number;
  source: string;
  note: string;
  elements: Record<string, [string, string]>;
}

export interface SkillTree {
  schema: number;
  source: string;
  note: string;
  /** [名称, 父技能, 是否有自己的等级数值] */
  skills: Record<string, [string, string, 0 | 1]>;
}

export interface ElementAttrs {
  schema: number;
  source: string;
  note: string;
  /** [damageElementalType(0..9，-1 无效), damageType(0..7，-1 无效), 动作名（来自 types 的动作码）] */
  elements: Record<string, [number, number, string]>;
}

const CN = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
/** 1..99 的中文数字；再大就保留阿拉伯数字。 */
export function cn(value: number): string {
  if (!Number.isFinite(value) || value < 0) return String(value);
  if (value <= 10) return CN[value];
  if (value < 20) return `十${CN[value - 10]}`;
  if (value < 100) return `${CN[Math.floor(value / 10)]}十${value % 10 ? CN[value % 10] : ""}`;
  return String(value);
}

function parseCn(text: string): number {
  const digit = Number(text);
  if (Number.isFinite(digit)) return digit;
  if (!text.includes("十")) return Math.max(0, CN.indexOf(text));
  const [head, tail] = text.split("十");
  return (head ? CN.indexOf(head) : 1) * 10 + (tail ? CN.indexOf(tail) : 0);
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

/**
 * 动作 → 展示名与类别。客户端元素名各家写法不同（大招 / 小技能 / 物理标准 / 红宝石 普攻1），
 * 所以这里都是非锚定匹配，取最早出现的那个动作词。
 */
const ACTIONS: { test: RegExp; name: string; category: string }[] = [
  { test: /普攻位移射击/, name: "普攻位移射击", category: "普攻" },
  { test: /重击开花/, name: "重击开花", category: "重击" },
  { test: /重击/, name: "重击", category: "重击" },
  { test: /闪A|闪击/, name: "闪击", category: "闪击" },
  { test: /下落攻击|下落砸地|跃击|下落/, name: "跃击", category: "跃击" },
  { test: /E技能|小技能|小技/, name: "星鸣技", category: "星鸣技" },
  { test: /必杀技|大招/, name: "星决技", category: "星决技" },
  { test: /入场技/, name: "星携技", category: "星携技" },
  { test: /极限反击/, name: "极限反击", category: "星携技" },
  { test: /魔女闪反击|格挡反击|反制/, name: "魔女闪反击", category: "星携技" },
  { test: /宠物合击|合击/, name: "星结合击", category: "星结合击" },
  { test: /留场技/, name: "留场技", category: "留场技" },
  { test: /小精灵/, name: "小精灵", category: "露米" },
  { test: /平A|平a|普攻/, name: "普攻", category: "普攻" },
];

/** 描述里出现这些词，说明该动作属于这个技能。 */
const ACTION_KEYWORDS: Record<string, RegExp> = {
  普攻: /普攻/,
  重击: /重击/,
  闪击: /闪击/,
  跃击: /跃击|下落攻击/,
  星鸣技: /星鸣技|E技能/,
  星决技: /星决技|必杀技/,
  星携技: /星携技|入场技/,
  星结合击: /星结合击|合击/,
  留场技: /留场技/,
  露米: /露米/,
};

export interface Segment {
  el: number;
  owner: string;
  /** 索引在过滤治疗、非伤害元素之前确定，避免旧轴的键移位。 */
  legacyIndex?: number;
  nativeLabel?: string;
  formula?: DamageComponent['formula'];
  basis?: DamageComponent['basis'];
  /** 每次命中百分比 */
  ratio: number;
  hits: number;
  action: string;
  category: string;
  /** 1 起；0 = 无分段 */
  stage: number;
  /** 名字里自带的命中序号，0 = 没有 */
  hitFrom: number;
  hitTo: number;
  variant: string;
  name: string;
  describe: string;
}

const stripDecor = (value: string) =>
  value
    .replace(/【([^】]+)】/g, "$1")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/[\u3000\s]+/g, " ")
    .trim();

/** 从元素名拆出变体标签（60层 / 66层以上 / 风残响大↑0 …）。层数是叠层条件，不是技能等级。 */
function takeVariant(text: string): { variant: string; rest: string } {
  const leading = /^(66层以上|\d+层以上|60层|60级|风残响大[↑↓\d%]*|小龙卷风[\d]*)/.exec(text);
  if (leading) return { variant: leading[1], rest: text.slice(leading[0].length) };
  const inline = /(?:^|\s)(\d+层|60级)(?:\s|$)/.exec(text);
  if (inline) return { variant: inline[1], rest: text.replace(inline[1], " ") };
  return { variant: "", rest: text };
}

export function parseElementLabel(raw: string, heroName: string): Omit<Segment, "el" | "owner" | "ratio" | "hits" | "describe"> {
  let text = raw || "";
  if (heroName) text = text.replace(new RegExp(`^${heroName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[-–—·]\\s*`), "");
  text = stripDecor(text);
  // 「普攻1|无|风」这类用竖线分段的名字，只取动作那一段。
  text = text.split("|")[0].trim();

  const { variant, rest } = takeVariant(text);
  text = rest;

  // 显式段号：重击-第一段攻击效果。
  let stage = 0;
  const explicit = /第([一二三四五六七八九十\d]+)\s*段/.exec(text);
  if (explicit) {
    stage = parseCn(explicit[1]);
    text = text.replace(explicit[0], " ");
  } else {
    const numbered = /段数\s*(\d+)/.exec(text);
    if (numbered) {
      stage = Number(numbered[1]);
      text = text.replace(numbered[0], " ");
    }
  }

  // 「重击-连击」这类：破折号前是动作，后面是表现描述。
  const hyphen = /^([^-–—]+)[-–—]/.exec(text);
  if (hyphen && ACTIONS.some((entry) => entry.test.test(hyphen[1].trim()))) text = hyphen[1].trim();

  let hitFrom = 0;
  let hitTo = 0;
  const range = /hit\s*(\d+)\s*[~～-]\s*(\d+)/i.exec(text);
  const single = /hit\s*(\d+)/i.exec(text);
  if (range) {
    hitFrom = Number(range[1]);
    hitTo = Number(range[2]);
  } else if (single) {
    hitFrom = hitTo = Number(single[1]);
  }
  text = text.replace(/hit\s*\d*(\s*[~～-]\s*\d+)?/gi, " ").replace(/\s+/g, " ").trim();

  // 动作名后面跟的是弹道/部位描述，截断（「位移射击」是动作名的一部分，不能当描述）。
  const cut = /(子弹|伤害|地面|扇形|直伤|攻击效果|连击|物理标准|\d+%)/.exec(text);
  if (cut && cut.index > 0) text = text.slice(0, cut.index);

  text = text.replace(/\s+/g, " ").trim();
  if (!stage) {
    const staged = /^(.*?)(\d+)$/.exec(text);
    if (staged && staged[1].trim()) {
      stage = Number(staged[2]);
      text = staged[1].trim();
    }
  } else {
    text = text.trim();
  }

  const known = ACTIONS.find((entry) => entry.test.test(text));
  // 纯拉丁/数字片段（S、S6、Skill6）是客户端占位名，不是动作：动作留给元素配置的动作码。
  const placeholder = !known && /^[A-Za-z0-9\s._-]*$/.test(text);
  const action = known?.name ?? (placeholder ? "" : text ?? "");
  const category = known?.category ?? "";
  return { action, category, stage: placeholder ? 0 : stage, hitFrom, hitTo, variant, name: "" };
}

/** 命中次数：名字里的 hit 区间 > describe 的「NHit」 > 「N颗子弹」。 */
function hitsOf(label: { hitFrom: number; hitTo: number }, describe: string): number {
  if (label.hitFrom > 0 && label.hitTo >= label.hitFrom) return label.hitTo - label.hitFrom + 1;
  const text = describe ?? "";
  const hitCount = /(\d+)\s*Hit/i.exec(text);
  if (hitCount) return Math.max(1, Number(hitCount[1]));
  const bullets = /(\d+)\s*颗/.exec(text);
  if (bullets) return Number(bullets[1]);
  return 1;
}

function mentioned(action: string, category: string, description: string, kind: string): boolean {
  const key = ACTION_KEYWORDS[category];
  if (key) return key.test(description) || kind === category;
  if (!action) return false;
  return description.includes(action) || kind === category;
}

/** 同动作同段有明确基础轨道时，不用正文倍率挑选60层、66层等条件形态。
 * 只有一个标签的子动作保留原键供专属规则核对；多个条件形态无基础段时须重新核查。 */
function pickVariants(segments: Segment[]) {
  const variants = new Map<string, Set<string>>();
  const key = (s: Segment) => `${s.action}|${s.stage}`;
  for (const s of segments) {
    const tags = variants.get(key(s)) ?? new Set<string>();
    tags.add(s.variant);
    variants.set(key(s), tags);
  }
  return segments.filter(s => {
    const tags = variants.get(key(s))!;
    if (tags.size === 1 || !s.variant) return true;
    if (!tags.has('')) throw Error(`缺少明确的基础形态 ${s.owner}/${s.el}`);
    return false;
  });
}

export type HeroSegmentBundle = {
  /** 当批导出没有逐击轨道时，只使用动作标签、技能正文与同级倍率。 */
  localOnly?: boolean;
  local: LocalDamageData;
  names: ElementNames;
  tree: SkillTree;
  attrs: ElementAttrs;
  formulas?: HeroFormulas;
};

/** 技能自身 + 所有子技能（父技能指针）。 */
function subtree(tree: SkillTree, skillId: string): Set<string> {
  const children = new Map<string, string[]>();
  for (const [id, [, parent]] of Object.entries(tree.skills)) {
    const list = children.get(parent) ?? [];
    list.push(id);
    children.set(parent, list);
  }
  const seen = new Set<string>([skillId]);
  const queue = [skillId];
  while (queue.length) {
    const current = queue.shift() as string;
    for (const child of children.get(current) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      queue.push(child);
    }
  }
  return seen;
}

// 西芙莉雅星结合击和星决的形态1与形态0同帧；忒拉拉残响和夏儿条件投枪有独立元素。
// 这些元素从未分配 v1 独立键。按身份排除，不能因正文或等级倍率调整而突然成为基础攻击。
const alternateOnly = new Set([107001244, 107001233, 107001237, 107001241, 108001263, 108001261, 109002439]);

/** 采集候选行：本技能子树 + （没有自己数值的模板技能里）同类别的动作。 */
export function buildSegments(
  heroId: string,
  skillId: string,
  level: number,
  parsed: ParsedSkill,
  data: HeroSegmentBundle,
  heroName: string,
  grade = 0,
): Segment[] {
  const prefix = heroId.slice(0, 6);
  const owned = subtree(data.tree, skillId);
  // 这个技能（含子技能）没有任何本地行时不做挂靠：天赋/被动描述里提到普攻，但伤害属于别的技能。
  const hasRows = [...owned].some((sid) => data.local.skills[sid]?.[String(level)]?.length);
  if (!hasRows) return [];
  // 兰香子留场正文在这四档向下取整，旧版没有给本体分配 seg 键。
  const restored = skillId === '10101422' && level >= 2 && level <= 5;

  const seen = new Set<number>();
  const segments: Segment[] = [];
  for (const [sid, levels] of Object.entries(data.local.skills)) {
    // 召唤物技能（4800xxxx）的元素归属主角色，前缀与主角色不同，交给下面的 summon 判定。
    if (sid.slice(0, 6) !== prefix && !/^48/.test(sid)) continue;
    const list = levels[String(level)];
    if (!list) continue;
    const meta = data.tree.skills[sid];
    const name = meta?.[0] ?? "";
    // 生活技能 / 备用技能 / 被动 不是战斗段。但客户端会把「下落攻击」的行塞进
    // 名为生活技能 / Skill6 的子技能里（19900811、10200111…），这类行单独放行。
    const lifeSkill = /生活技能|备用技能|被动|定弦/.test(name);
    const inTree = owned.has(sid);
    // 新版将智慧之灵的图腾和冲刺挂到星鸣。它们是并列的召唤物行为，不能吞掉星鸣本体或叠加三套图腾。
    if (skillId === '10800212' && (sid === '48006101' || sid.startsWith('480068'))) continue;
    const template = meta?.[2] === 0 && sid.slice(0, 6) === prefix;
    // 召唤物（露米/小精灵）：技能名是「小精灵普攻/重击/技能」，正文里以「露米」出现。
    const summon = /^小精灵/.test(name) && parsed.description.includes("露米");
    const summonKind = summon ? (/普攻/.test(name) ? "普攻" : /重击/.test(name) ? "重击" : /技能/.test(name) ? "星鸣技" : "") : "";
    for (const [el, ratio] of list) {
      if (seen.has(el)) continue;
      const entry = data.names.elements[String(el)];
      if (!entry) continue;
      // 风残响是叠层变体，不是基础段。
      if (/风残响/.test(entry[0])) continue;
      const label = parseElementLabel(entry[0], heroName ?? "");
      // 动作来源优先级：技能名（重击、闪A…）> 元素名 > 元素配置的动作码（types）> 自己的行按技能类型。
      const named = ACTIONS.find((action) => action.test.test(name));
      const attrAction = data.attrs.elements[String(el)]?.[2] ?? "";
      const fromAttr = attrAction ? ACTIONS.find((action) => action.name === attrAction) : undefined;
      const kindAction = ACTIONS.find((action) => action.category === parsed.kind);
      const ownRow = sid === skillId;
      let action = named?.name || label.action || fromAttr?.name || "";
      let category = named?.category || label.category || fromAttr?.category || "";
      if (!action) {
        // 元素名里没有任何动作词（「物理标准1 65%」「S2 hit 2~3」）：自己的行按技能类型归位。
        action = ownRow ? kindAction?.name ?? "" : "";
        category = ownRow ? parsed.kind : "";
      } else if (ownRow && !mentioned(action, category, parsed.description, parsed.kind) && kindAction) {
        // 自己的行标着别的动作（11200113 的元素名写成「普攻5」），正文只讲本技能 → 以技能类型为准。
        action = kindAction.name;
        category = kindAction.category;
      }
      if (summon) {
        if (!summonKind) continue;
        action = "露米";
        category = summonKind;
      }
      // 芃芃、莉莉缺 314 动作标签；只放行逐级核过 Wiki 跃击归属与命中帧的两行。
      const verifiedFall = !data.localOnly && ((sid === '10100711' && el === 101007094) || (sid === '10200111' && el === 102001048));
      if (verifiedFall) action = category = '跃击';
      if (!action) continue;
      // 下落攻击是全角色通用动作：不受「生活技能」和子树归属的限制。
      const heroFall = (verifiedFall || attrAction === "跃击") && sid.slice(0, 6) === prefix;
      if (lifeSkill && !heroFall) continue;
      if (!inTree && !summon && !heroFall && !(template && category === parsed.kind)) continue;
      if (!mentioned(action, category, parsed.description, parsed.kind)) continue;
      if (alternateOnly.has(el)) continue;
      seen.add(el);
      const hits = hitsOf(label, entry[1]);
      segments.push({
        ...label,
        owner: sid,
        nativeLabel: entry[0],
        action,
        category,
        el,
        ratio,
        hits,
        describe: entry[1] ?? "",
        name: "",
      });
    }
  }

  const kept = pickVariants(segments);
  const attacks: Segment[] = [];
  // v1 键在取整修复前已经分配。恢复的单段使用正文键，不挤占旧反击的 seg 序号。
  let legacyIndex = 0;
  for (const segment of kept.sort(compareSegments)) {
    const index = restored && segment.el === 101014097 ? kept.length : legacyIndex++;
    const { el, owner, ratio } = segment;
    const type = data.attrs.elements[el]?.[1];
    if (ratio <= 0 || ![1, 2, 6, 7].includes(type) || data.names.elements[el]?.[0] === '<nil>') continue;
    segment.legacyIndex = index;
    // 条件轨道与基础轨道同挂在一个星决下，不能把两套命中混为一次施放。
    if (skillId === '10101013' && /风共鸣足够|层数足够/.test(segment.nativeLabel ?? '')) continue;
    // 旧轴序号已锁定，此后才按原生动作和形态纠正归属。不能把正文提及的后续普攻当成本体。
    if (owner === '11200121' && data.attrs.elements[el]?.[2] === '星携技') segment.action = segment.category = '星携技';
    if (owner === '10800202' && el === 108002005) segment.action = segment.category = '普攻';
    if (owner === '10900143' && el === 109001302) segment.action = '追击';
    // 法兰塔正文普攻只有四段；原生第五组属于按键派生，不能放进普攻或按每击触发扬翼。
    if (owner === '11100105') segment.action = '追击';
    // 寒悠悠第四、五段由球体和炸弹命中组成，48 前缀在此不是召唤物。
    if (owner === '48005901' || owner === '48006001') segment.stage = owner === '48005901' ? 4 : 5;
    if (owner === '11200110') segment.action = segment.category = '重击';
    if (owner === '10900112' && segment.nativeLabel?.includes('雷残响60层')) continue;
    if (owner === '10900121' && segment.nativeLabel?.includes('调谐足够')) continue;
    if (skillId === '10100713' && [101007150, 101007222, 101007224].includes(el)) continue; // 无动作窗的同倍率副本
    if (skillId === '10300201' && segment.nativeLabel?.includes('爆发普攻')) {
      segment.action = el === 103002140 ? '强化普攻终结' : '强化普攻';
    }
    if (data.formulas) {
      const ref = { skillId: owner, elementId: el, level };
      const rule = resolveHeroFormula(data.formulas, ref, grade);
      if (rule?.kind !== 'damage' || rule.baseRatio !== ratio) continue;
      segment.basis = rule.basis;
      segment.formula = {
        id: rule.evidence.formula, rows: rule.evidence.rows,
        ratio: rule.ratio, baseRatio: rule.baseRatio, gradeBonusBp: rule.gradeBonusBp,
      };
    }
    // 在旧索引已经确定后修正非连续命中；不能因为名称解析升级而让 v1 存档串段。
    const sequence = hitSequence(data.names.elements[el][0]);
    if (sequence) segment.hits = sequence.length;
    attacks.push(segment);
  }
  // 只调展示顺序，不移动 seg 键。芃芃前两组同倍率交替命中，最后才是终结段。
  if (skillId === '10100301') attacks.sort(compareSegments);
  if (skillId === '19900301' || skillId === '10101401') attacks.sort((a, b) => actionRank(a.action) - actionRank(b.action) || a.owner.localeCompare(b.owner) || compareSegments(a, b));
  if (skillId === '10100713') attacks.sort((a, b) => Number(a.el === 101007120) - Number(b.el === 101007120));
  if (skillId === '10900121') attacks.sort((a, b) => a.owner.localeCompare(b.owner) || a.el - b.el);
  return scoreNames(attacks, parsed.description);
}

const ACTION_RANK: Record<string, number> = {
  普攻: 0,
  普攻位移射击: 1,
  重击: 2,
  重击开花: 3,
  闪击: 4,
  跃击: 5,
  星鸣技: 6,
  星决技: 7,
  星携技: 8,
  极限反击: 9,
  魔女闪反击: 10,
  星结合击: 11,
  留场技: 12,
};

/** 展示顺序：动作按游戏里的先后，其次段号、命中序号。 */
function actionRank(action: string): number {
  return ACTION_RANK[action] ?? 100;
}

function compareSegments(a: Segment, b: Segment): number {
  return (
    actionRank(a.action) - actionRank(b.action) ||
    a.stage - b.stage ||
    (a.hitFrom || 99) - (b.hitFrom || 99) ||
    a.el - b.el
  );
}

/** 命中序号：只有一击写「第三击」，多击一律写区间「第一击~第四十六击」。
 *  逐个列成第一/二/三…击时，46 击的普攻会把轴上一行撑成三行。 */
export function hitLabel(from: number, count: number): string {
  const start = from > 0 ? from : 1;
  if (count <= 1) return `第${cn(start)}击`;
  return `第${cn(start)}击~第${cn(start + count - 1)}击`;
}

/** 展示名：动作 + 第N段 + 第M击（可省略） + 变体。 */
function displayName(segment: Segment, hits: number, forceHit: boolean, action: string, ordinal: number, staged: boolean): string {
  const parts = [action];
  if (staged && segment.stage > 0) parts.push(`第${cn(segment.stage)}段`);
  if (hits > 1) {
    // 多段命中从 1 起编号，写区间而不是逐个列。
    parts.push(hitLabel(segment.hitFrom, hits));
  } else if (forceHit) {
    parts.push(`第${cn(segment.hitFrom > 0 ? segment.hitFrom : ordinal)}击`);
  }
  if (segment.variant) parts.push(`（${segment.variant}）`);
  return parts.join(" ");
}

/** 哪些动作按「第N段」写：元素名带段号、段数与正文声明一致时。 */
function stagedActions(segments: Segment[], description: string): Set<string> {
  const byAction = new Map<string, Segment[]>();
  for (const segment of segments) {
    const list = byAction.get(segment.action) ?? [];
    list.push(segment);
    byAction.set(segment.action, list);
  }
  const staged = new Set<string>();
  for (const [action, list] of byAction) {
    const stages = [...new Set(list.map((segment) => segment.stage))].filter((value) => value > 0);
    if (stages.length === list.length && stages.length > 1 && statedStages(description) === stages.length) staged.add(action);
  }
  return staged;
}

/** 生成展示名：动作 + 第N段 + 第M击（可省略） + 变体。 */
function scoreNames(segments: Segment[], description: string): Segment[] {
  const byAction = new Map<string, Segment[]>();
  for (const segment of segments) {
    const list = byAction.get(segment.action) ?? [];
    list.push(segment);
    byAction.set(segment.action, list);
  }
  const staged = stagedActions(segments, description);
  const names = new Map<Segment, string>();
  for (const [action, list] of byAction) {
    let order = 0;
    for (const segment of list) {
      order += 1;
      const forceHit = !staged.has(action) && list.length > 1;
      names.set(segment, displayName(segment, segment.hits, forceHit, action, order, staged.has(action)));
    }
  }
  return segments.map((segment) => ({ ...segment, name: names.get(segment) ?? segment.action }));
}

/** 正文声明的段数（「至多三段多段攻击」→ 3），没有就返回 0。 */
function statedStages(description: string): number {
  const match = /([一二三四五六七八九十\d]+)\s*段/.exec(description);
  return match ? parseCn(match[1]) : 0;
}

function asComponent(skillId: string, segment: Segment, index: number, attrs: ElementAttrs): DamageComponent {
  const attr = attrs.elements[String(segment.el)];
  const elemental = attr?.[0] ?? 0;
  const element = elemental >= 0 ? ELEMENT_BY_ID[elemental] ?? "无" : "无";
  const damageType = attr && attr[1] >= 0 ? attr[1] : 2;
  return {
    key: `${skillId}:seg:${segment.legacyIndex ?? index}`,
    name: segment.name,
    label: `${segment.name} · ${segment.ratio}%${segment.hits > 1 ? ` ×${segment.hits}` : ""}`,
    basis: segment.basis ?? 'ATK',
    formula: segment.formula,
    nativeElementId: segment.el,
    ...(skillId === '10100301' && ['48005901','48006001'].includes(segment.owner)
      ? { summon: false, castGroup: `${skillId}:basic:${segment.stage}` } : {}),
    ...(skillId === '10800101' && segment.category === '普攻' ? { castGroup: segment.owner } : {}),
    nativeLabel: segment.nativeLabel,
    ratio: segment.ratio,
    hits: segment.hits,
    hitEvidence: segment.hits > 1 ? 'label' : undefined,
    element,
    type: (damageType === 6 ? "true" : "normal") as DamageType,
    category: segment.category,
    canCrit: damageType !== 6 && damageType !== 7,
    // describe 有时只有一个「hit」，没有信息量，退回段名。
    sourceText: segment.describe && segment.describe !== 'hit' ? segment.describe : segment.name,
    native: true,
    nativeAction: segment.action,
    nativeSkillId: segment.owner,
  };
}

const actionNames: Record<string, string> = {
  '10100701:2': '派生重击', '10700301:2': '重击第二型', '10101001:3': '强化重击',
  '19900101:1': '普通重击', '19900101:2': '派生重击',
  '10800101:2': '炽腾派生重击', '10900201:3': '勇毅 · 重击第二型',
  '10101001:1': '结缘普攻', '10101001:4': '特殊重击', '10101001:5': '强化特殊重击',
  '11200101:1': '普通重击', '11200101:2': '重击第二型 · 满蓄力', '11200101:3': '重击第二型 · 提前释放',
  '11200101:4': '重击第三型 · 满蓄力', '11200101:5': '重击第三型 · 提前释放',
};

const near = (value: number, target: number) => Math.abs(value - target) <= Math.max(0.5, target * 0.01);

/** 允许多组同时重复。以百分比的百分之一为单位，只接受唯一可行的增量组合。 */
export function uniqueExtraHits(ratios: number[], extra: number): number[] | undefined {
  const units = ratios.map(n => Math.round(n * 100));
  const target = Math.round(extra * 100);
  if (!units.length || units.some(n => n <= 0 || !Number.isSafeInteger(n)) || target <= 50 || target > 500000) return;
  // 至多记两条路径；按元素依次加入时，同一组合不会因排列重复计数。
  const sums = new Map<number, number[] | null>([[0, []]]);
  for (const [i, unit] of units.entries()) {
    const initial = [...sums];
    for (const [sum, prior] of initial) {
      for (let n = 1; sum + n * unit <= target + 50; n++) {
        const next = sum + n * unit;
        if (n >= 100 || sums.size > 4096) return;
        if (sums.has(next) || !prior) sums.set(next, null);
        else { const counts = [...prior]; counts[i] = n; sums.set(next, counts); }
        if (Math.abs(target - next) <= 50 && !sums.get(next)) return;
      }
    }
  }
  const matches = [...sums].filter(([sum]) => Math.abs(target - sum) <= 50);
  if (matches.length === 1 && matches[0][1]) return ratios.map((_, i) => matches[0][1]![i] ?? 0);
}

/** 同页、同属性、同动作类型仍有多个来源的行。按子动作和标签确认身份，倍率只作校验。 */
const actionParts: Readonly<Record<string, number>> = {
  '10700101:1': 107001186, // 位移射击，非普攻或露米
  '10700121:0': 107001209, '10700121:1': 107001210, // 箭矢命中敌方、地面
  '10800301:1': 108003124, '10800301:2': 108003125, '10800301:3': 108003127, // 未蓄、小蓄、弱球
  '10800301:4': 108003126, '10800301:5': 108003129, // 满蓄与强球
  '10800313:0': 108003136, '10800313:1': 108003137, // 落雷、闪电链
  '11200201:1': 112002078, '11200201:2': 112002116, // 普通重击、派生第二型
};

/**
 * 把本地段和正文行合并成一张表：
 * - 正文行与某个单段相等 → 用本地倍率替换，保留正文的名字（绽放、露米…）；
 * - 正文行是该动作的合计 → 标「参考」做父行，紧跟它的真实段；
 * - 正文行在本地没有对应 → 原样保留（露米、印记超限这类机制段）。
 */
export function mergeSegments(parsed: ParsedSkill, segments: Segment[], data: ElementAttrs | HeroSegmentBundle, grade = 0): DamageComponent[] {
  const localOnly = 'localOnly' in data && data.localOnly;
  if (parsed.id.startsWith('104001') && 'attrs' in data && data.formulas) return compileChiyo(parsed, data, grade);
  const attrs = 'attrs' in data ? data.attrs : data;
  const legacy = new Map<number, string>();
  if (parsed.id === '10101412' || parsed.id === '10101413') {
    segments = segments.filter(s => {
      if (!s.owner.startsWith('480141')) return true;
      if (parsed.id === '10101412' && s.legacyIndex !== undefined) legacy.set(s.el, `${parsed.id}:seg:${s.legacyIndex}`);
      return false;
    });
  }
  const summons = compileSummons(parsed, 'attrs' in data ? data : undefined, grade, legacy);
  const children = segments.map((segment, index) => asComponent(parsed.id, segment, index, attrs));
  const bondedChain = [101010124, 101010134, 101010125, 101010126, 101010127, 101010128];
  for (const child of children) {
    const el = child.nativeElementId!, owner = child.nativeSkillId!;
    if ('attrs' in data && child.formula) child.recovery = data.formulas?.elements[el]?.recovery;
    const count = localOnly ? undefined : observedHits(owner, el, parsed.level);
    if (count) {
      child.hits = count;
      child.hitEvidence = 'contacts';
    }
    if (['10900101', '19900801', '10800501', '19900301', '19900101', '10100801', '10700201', '11100101', '10200101'].includes(parsed.id)
      && child.category === '普攻' && child.nativeAction !== '追击') child.castGroup = owner;
    if (parsed.id === '10101401' && (child.category === '普攻' || child.category === '重击')) child.castGroup = owner;
    if (parsed.id === '10101001' && child.category === '普攻') {
      const enhanced = bondedChain.includes(el);
      child.castGroup = `${owner}:${enhanced ? '结缘' : '普通'}`;
      if (enhanced) child.nativeAction = '强化普攻';
    }
  }
  // 属性结构只覆盖维基出现过的元素；其余从正文同类段落取属性，避免显示成「无」。
  const textElement = new Map<string, string>();
  for (const text of parsed.damage) if (!textElement.has(text.category) && text.element !== "无") textElement.set(text.category, text.element);
  for (const child of children) {
    if (child.element !== "无") continue;
    child.element = textElement.get(child.category) ?? parsed.damage.find((text) => text.element !== "无")?.element ?? "无";
  }
  const used = new Set<number>();
  const rowFor = new Map<number, DamageComponent>();
  const fireworks = parsed.id === '10100301' ? compileFireworks(parsed, children, 'attrs' in data ? data.formulas : undefined) : undefined;
  if (fireworks) {
    children.forEach((d, i) => { if (fireworks.heavy.includes(d)) used.add(i); });
    parsed.legacyDamage = fireworks.legacy;
  }

  const compatible = (text: DamageComponent, child: DamageComponent) => {
    if (summons.has(text.key) || text.type !== child.type || text.element !== child.element || (child.formula && text.basis !== child.basis)) return false;
    // 同一技能页中的独立子动作不能因倍率接近抢占彼此的元素。
    if (actionParts[text.key]) return child.nativeElementId === actionParts[text.key];
    if (parsed.id === '10700101' && child.nativeElementId === 107001186) return false;
    if (parsed.id === '11100113' && child.nativeElementId === 111001334) return false; // 第五击引爆副本
    if (text.tag === '星结合击' || child.nativeAction === '星结合击') return text.tag === child.nativeAction;
    if (text.tag === '极限反击' || child.nativeAction === '极限反击') return text.tag === child.nativeAction;
    const counter = text.tag === '精准防御' || text.tag === '完美招架';
    if (counter || child.nativeAction === '魔女闪反击') return counter && child.nativeAction === '魔女闪反击';
    if (parsed.id === '10100712' && text.tag === '星鸣技') return [101007087, 101007122, 101007086].includes(child.nativeElementId!);
    if (parsed.id === '10900112' && text.sourceText.includes('派生追击') !== (child.nativeSkillId === '10900143')) return false;
    if (parsed.id === '11100101' && (text.tag === '追击') !== (child.nativeAction === '追击')) return false;
    // 第三型前两段存在长接触区、末段有并列形态。未确认每击次数前只用各段正文，不拆成猜测的命中。
    if (parsed.id === '10700301' && text.name.startsWith('重击第三型')) return false;
    if (parsed.id === '11200101' && text.category === '重击') {
      // 普通重击仅使用形态0，不能把形态3和4的并列轨道加到普通重击上。
      if (text.key.endsWith(':1')) return [112001151, 112001262, 112001154].includes(child.nativeElementId!);
      // 第二型两种终结元素倍率相同，只计一次。第三型欠缺完整的轨道，仍保留正文。
      if (text.key.endsWith(':2')) return [112001207, 112001263, 112001161].includes(child.nativeElementId!);
      return text.key.endsWith(':3') ? child.nativeElementId === 112001163
        : text.key.endsWith(':5') && child.nativeElementId === 112001186;
    }
    if (parsed.id === '10101001' && text.category === '普攻') {
      return child.category === '普攻' && (text.key === '10101001:1') === bondedChain.includes(child.nativeElementId!);
    }
    if (parsed.id === '19900101') {
      if (child.nativeElementId === 199001075 || text.key === '19900101:3') return false;
      if (text.key === '19900101:1') return [199001095, 199001121, 199001054].includes(child.nativeElementId!);
    }
    if (parsed.id === '10100801' && text.category === '重击') {
      return child.nativeSkillId === (text.key === '10100801:1' ? '10100810' : '10100843') && !child.nativeLabel?.includes('引爆');
    }
    if (parsed.id === '10100813' && child.nativeElementId === 101008190) return false;
    if (parsed.id === '19900313' && child.nativeElementId === 199003424) return false;
    if (parsed.id === '19900301' && text.category === '重击') {
      return child.nativeSkillId === `1990034${text.key.slice(-1)}` && child.nativeElementId !== 199003152;
    }
    if (parsed.id === '10800113' && child.nativeElementId !== 108001029 && child.nativeElementId !== 108001246) return false;
    if (parsed.id === '10800101' && text.category === '重击') {
      const derived = [108001185, 108001187, 108001206, 108001186];
      return (text.key.endsWith(':2') ? derived : [108001020, 108001024]).includes(child.nativeElementId ?? 0);
    }
    if (parsed.id === '10900201' && text.category === '重击') {
      const stage = text.key === '10900201:1' ? [109002096] : text.key === '10900201:2' ? [109002040] : [109002136, 109002339, 109002377];
      return stage.includes(child.nativeElementId ?? 0);
    }
    if (parsed.id === '10800201' && text.category === '重击') {
      const charge = /蓄力段数达到([一二三])段/.exec(text.sourceText)?.[1];
      if (charge && !child.nativeLabel?.startsWith(`重击${'一二三'.indexOf(charge)}蓄`)) return false;
    }
    return text.category === child.category || text.tag === child.nativeAction;
  };
  // 先预留整套接触轨道。星临者的星鸣突刺与本体单击倍率相近，但不是同一动作。
  const groups = new Map<number, number[]>();
  for (const [row, text] of parsed.damage.entries()) {
    const available = children.flatMap((child, i) => !used.has(i) && compatible(text, child) ? [i] : []);
    const equal = equalHitGroups[text.key];
    if (equal) {
      const indexes = equal.elements.map(el => available.find(i => children[i].nativeElementId === el));
      if (indexes.every(i => i !== undefined) && indexes.every(i => Math.abs(children[i].ratio * equal.hits - text.ratio) <= 0.501)) {
        // 星鸣奇偶、重击左右按交替分组；阿比的等倍率组只确认合计，均分用于保留原有轴键。
        indexes.forEach((index, i) => {
          children[index].hits = Math.floor((equal.hits + indexes.length - 1 - i) / indexes.length);
          children[index].hitEvidence = 'ratio';
          used.add(index);
        });
        groups.set(row, indexes);
        continue;
      }
    }
    const contact = localOnly ? undefined : contactHits(parsed, text, children, available);
    if (contact) {
      contact.block.forEach((index, i) => {
        if (contact.stages[i]) {
          children[index].basicStage = contact.stages[i];
          children[index].castGroup = `${text.key}:stage:${contact.stages[i]}`;
        } else if (contact.groupedByOwner) children[index].castGroup = children[index].nativeSkillId;
        children[index].hits = contact.counts[i];
        children[index].hitEvidence = 'contacts';
        used.add(index);
      });
      groups.set(row, contact.block);
    }
  }
  // 机制段只由消费规则产生，不能仅凭相近倍率吸收普通攻击或持续伤害。
  parsed.damage.forEach((text, row) => {
    if (groups.has(row) || text.key.includes(':mark:')) return;
    const pool = children
      .map((child, index) => ({ child, index }))
      .filter(({ child, index }) => !used.has(index) && compatible(text, child));
    if (pool.length !== 1 || !near(pool[0].child.ratio, text.ratio)) return;
    const { child, index: exact } = pool[0];
    if (child.nativeElementId === 112002053) child.legacyKey = child.key;
    if (text.secondary) {
      Object.assign(child, { secondary: true, name: text.name, hits: text.hits, hitEvidence: text.hitEvidence,
        label: `${text.name} · ${child.ratio}% ×${text.hits}` });
    }
    used.add(exact);
    rowFor.set(
      row,
      text.tag === child.nativeAction
        ? { ...child, key: text.key, sourceText: text.sourceText, native: true }
        : { ...text, ...child, key: text.key, name: text.name, sourceText: text.sourceText, basis: child.formula ? child.basis : text.basis },
    );
  });

  // 第二遍：按动作归属挂靠整组。未能对齐的合计保留在审计中，不按倍率选择子集。
  parsed.damage.forEach((text, row) => {
    if (groups.has(row) || rowFor.has(row)) return;
    // 印记超限是自成一体的机制段，不吸收任何动作段。
    if (text.type === "overload" || text.key.includes(':mark:')) return;
    // 正文行本身就是动作名（普攻/露米/重击…）时，只挂同名动作的段，
    // 避免「普攻 233%」把「露米 8.4%」也算进去。
    // 正文行的名字是动作时（闪击 / 重击 / 跃击 / 露米…），先按动作名找段：
    // 正文的类别标签来自段落，可能和动作本身不一致（「普攻」段落里的闪击）。
    const locked = text.name;
    const actionLocked = locked === "露米" || ACTIONS.some((action) => action.name === locked);
    const unused = children.map((_, index) => index).filter((index) => !used.has(index) && compatible(text, children[index]));
    const byCategory = unused.filter((index) => children[index].category === text.category);
    let candidates: number[] = [];
    if (actionLocked) candidates = unused.filter((index) => children[index].nativeAction === locked);
    if (!candidates.length) candidates = byCategory;
    if (!candidates.length) return;
    // 同一技能的末段可能有另一个动作名。先核窗口；不再跨动作混入反击凑总倍率。
    const owned = byCategory.filter(i => children[i].nativeSkillId === parsed.id);
    const attach = (block: number[], counts: number[], evidence: DamageComponent['hitEvidence']) => {
      block.forEach((index, i) => {
        children[index].hits = counts[i];
        children[index].hitEvidence = evidence;
        used.add(index);
      });
      groups.set(row, block);
    };
    if (parsed.id === '10300201' && text.sourceText.includes('强化普攻连段')) {
      const chain = byCategory.filter(i => children[i].nativeLabel?.includes('爆发普攻'));
      if (chain.length) {
        chain.forEach(i => used.add(i));
        groups.set(row, chain);
        return;
      }
    }
    if (!localOnly && ['10900101', '19900801', '10800501', '19900101'].includes(parsed.id) && text.category === '普攻') {
      // 末音风雷、枫糖不同动作的原生 hit 编号并非完整窗口数。
      const block = candidates.filter(i => children[i].hitEvidence === 'contacts');
      if (parsed.id === '19900101') {
        // 199001075 与第一段同帧，属并列轨道；先按动作，再按该动作内的帧排列。
        const order = [199001011, 199001016, 199001124, 199001017, 199001125, 199001076, 199001126,
          199001127, 199001018, 199001062, 199001079, 199001019, 199001083, 199001063];
        block.sort((a, b) => order.indexOf(children[a].nativeElementId!) - order.indexOf(children[b].nativeElementId!));
      } else if (parsed.id !== '10900101') block.sort((a, b) => children[a].nativeElementId! - children[b].nativeElementId!);
      const sum = block.reduce((n, i) => n + children[i].ratio * children[i].hits, 0);
      if (Math.abs(sum - text.ratio) > 0.501) throw Error(`${parsed.id}普攻${text.element}轨道与正文不符 Lv${parsed.level}`);
      block.forEach(i => used.add(i));
      groups.set(row, block);
      return;
    }
    if (parsed.id === '10101021' && text.tag === '完美招架') {
      candidates.sort((a, b) => Number(children[a].nativeElementId === 101010175) - Number(children[b].nativeElementId === 101010175));
    }
    if (!localOnly && parsed.id === '10101001' && text.category === '普攻') {
      const enhanced = text.key === '10101001:1';
      const order = enhanced ? bondedChain : [101010000, 101010084, 101010150, 101010091, 101010107, 101010099];
      const block = order.map(el => candidates.find(i => children[i].nativeElementId === el) ?? -1);
      if (block.includes(-1)) throw Error(`涂山小玉普攻形态缺少元素 ${text.key}@${parsed.level}`);
      if (enhanced && Math.abs(block.reduce((sum, i) => sum + children[i].hits * children[i].ratio, 0) - text.ratio) > 0.501) {
        throw Error(`涂山小玉结缘普攻倍率不符 ${text.key}@${parsed.level}`);
      }
      block.forEach(i => used.add(i));
      groups.set(row, block);
      return;
    }
    if (parsed.id === '10200101' && text.category === '普攻' || parsed.id === '10200113') {
      // 组序取技能内首次命中帧，保留原 seg 键。第五段的两种元素交替，不声称是逐帧实测。
      const order = parsed.id === '10200113' ? [102001126, 102001123, 102001059]
        : [102001149, 102001002, 102001113, 102001102, 102001015, 102001091, 102001101, 102001024, 102001028, 102001103];
      candidates.sort((a, b) => order.indexOf(children[a].nativeElementId!) - order.indexOf(children[b].nativeElementId!));
    }
    if (parsed.id === '10100712' && text.tag === '星鸣技') {
      const order = [101007087, 101007122, 101007086];
      candidates.sort((a, b) => order.indexOf(children[a].nativeElementId!) - order.indexOf(children[b].nativeElementId!));
    }
    const arrows = arrowHits(text, children, candidates);
    if (arrows) return attach(arrows.block, arrows.counts, 'description');
    if (localOnly && text.hits === 1 && !text.mark && !text.markParent) {
      const sum = candidates.reduce((n, i) => n + children[i].hits * children[i].ratio, 0);
      const extra = uniqueExtraHits(candidates.map(i => children[i].ratio), text.ratio - sum);
      if (extra) return attach(candidates, candidates.map((i, j) => children[i].hits + extra[j]), 'ratio');
    }
    if (!localOnly) for (const block of [candidates, owned]) {
      const verified = verifiedHits(parsed, text, children, block);
      if (verified) return attach(verified.block, verified.counts, 'windows');
    }
    const projectiles = candidates.filter(i => projectileHits(children[i], text));
    if (projectiles.length === 1) return attach(projectiles, [projectileHits(children[projectiles[0]], text)!], 'ratio');
    candidates.forEach(index => used.add(index));
    groups.set(row, candidates);
  });

  const out: DamageComponent[] = [];
  const staged = stagedActions(segments, parsed.description);
  parsed.damage.forEach((text, row) => {
    if (fireworks && text.category === '重击') {
      if (text.key === '10100301:1') out.push(...fireworks.actions);
      return;
    }
    const summon = summons.get(text.key);
    if (summon) { out.push(...summon); return; }
    const rowChildren = groups.get(row);
    if (rowChildren) {
      const hits = rowChildren.map((index) => children[index].hits);
      out.push({ ...text, reference: true });
      // 分组按元素而非逐帧排序。多组的局部编号可能重复或交替，不能一律从第一击重新编号。
      let nextHit = 1;
      const groupedHits = hits.some(n => n > 1) && rowChildren.some((index, i) => {
        const mismatch = segments[index].hitFrom !== nextHit;
        nextHit += hits[i];
        return mismatch;
      });
      // 倍率基准跟着正文行（防御力/生命值上限），元素表只给倍率。
      rowChildren.forEach((index, at) => {
        const child = children[index];
        const segment = segments[index];
        // 元素名里的动作不是游戏术语（例如内部的「魔女闪反击」）时，用正文的【标签】。
        const visible = segment.action.startsWith('强化普攻') || parsed.description.includes(segment.action) ? segment.action : text.tag || segment.action;
        const forceHit = rowChildren.length > 1 && !staged.has(segment.action);
        const charge = ['10800201', '19900301'].includes(parsed.id) && /蓄力段数达到([一二三])段/.exec(text.sourceText)?.[1];
        const action = charge ? `重击 ${charge}段蓄力` : text.tag === '追击' ? text.name : actionNames[text.key] ?? visible;
        const name = (equalHitGroups[text.key] || (groupedHits && forceHit && (child.hitEvidence === 'contacts' || child.hitEvidence === 'windows')))
          ? `${action} 第${cn(at + 1)}组（${hits[at]}击）`
          : displayName(segment, hits[at], forceHit || hits[at] > 1, action, at + 1, staged.has(segment.action));
        out.push({
          ...child,
          name,
          label: `${name} · ${child.ratio}%${hits[at] > 1 ? ` ×${hits[at]}` : ""}`,
          hits: hits[at],
          block: text.key,
          tag: text.tag,
          basis: text.basis,
          canCrit: child.canCrit && text.canCrit,
          sourceText: rowChildren.length > 1
            ? `${text.sourceText} · 该攻击第 ${at + 1} 段（共 ${rowChildren.length} 段）`
            : text.sourceText,
        });
      });
      return;
    }
    const result = rowFor.get(row) ?? text;
    const name = actionNames[text.key];
    out.push(name ? { ...result, name, label: `${name} · ${result.ratio}%` } : result);
  });

  // 剩下没挂上任何正文行的段：插到同类目最后一行后面，保持分组不散落。
  children.forEach((child, index) => {
    if (used.has(index)) return;
    let at = -1;
    for (let i = out.length - 1; i >= 0; i -= 1) {
      // 印记超限这类机制段不是动作的归属行，跳过。
      if (out[i].category === child.category && out[i].type !== "overload") {
        at = i + 1;
        break;
      }
    }
    if (at < 0) out.push(child);
    else out.splice(at, 0, child);
  });
  if (parsed.id === '10100701') {
    for (const d of out) if (d.block === '10100701:0') {
      const stage = Number(d.nativeSkillId!.slice(-2));
      const phase = [101007152, 101007017, 101007116, 101007204, 101007185].indexOf(d.nativeElementId!);
      const suffix = phase >= 0 ? ['起手', '持续连按前三组', '持续连按第四组', '持续连按第五组', '收尾'][phase]
        : stage === 2 ? (d.nativeElementId === 101007007 ? '前两击' : '末击') : '';
      d.name = `普攻 第${cn(stage)}段${suffix ? ` · ${suffix}` : ''}`;
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
      if (phase >= 0) d.sourceText += localOnly ? ' · 连按次数无法由总倍率唯一确定，当前只计可识别的攻击组。' : ' · 第四段按连续按键至收尾估算，长按转派生时只录入已完成的攻击组。';
    }
  }
  if (parsed.id === '10800101' || parsed.id === '10900201') {
    const counts = new Map<number, number>();
    for (const d of out) if (d.block === `${parsed.id}:0`) {
      const stage = d.basicStage ?? Number(d.nativeSkillId!.slice(-2)), group = (counts.get(stage) ?? 0) + 1;
      counts.set(stage, group);
      d.name = `普攻 第${cn(stage)}段 · 第${group}组（${d.hits}击）`;
      if (d.basicStage) d.sourceText += ' · 按普攻2和2.5的独立轨道依次施放估算六段，未实测段序。';
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
      if (d.nativeElementId === 108001120) {
        d.hitEvidence = 'label';
        d.sourceText += ' · 末组按第五段原生标签单击估算，缺独立帧窗。';
      }
    }
  }
  if (parsed.id === '10900101') {
    // 旧风合计键只作参考。新轴按五段分组，相邻的雷风轨道共用施放边界。
    const order = [109001081, 109001306, 109001018, 109001137, 109001280, 109001134,
      109001021, 109001135, 109001328, 109001313, 109001285, 109001117];
    const basic = out.filter(d => d.block === '10900101:0' || d.block === '10900101:1');
    const rank = (d: DamageComponent) => order.indexOf(d.nativeElementId!);
    basic.sort((a, b) => rank(a) - rank(b));
    for (const d of basic) {
      const stage = Number(d.nativeSkillId!.slice(-2));
      d.name = `普攻 第${cn(stage)}段 · ${d.element} ${d.hits}击`;
      if (stage === 4 && d.element === '雷') d.name += d.nativeElementId === 109001135 ? '（起跳）' : '（转圈）';
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
    }
    let next = 0;
    for (const [i, d] of out.entries()) if (basic.includes(d)) out[i] = basic[next++];
  }
  // 定弦只修正已识别攻击的倍率，不改变基础倍率匹配、命中次数和轴键。
  const result = out.map(row => {
    const frames = localOnly ? undefined : interleavedFrames(row, parsed.level);
    if (frames) row.hitFrames = frames;
    if (row.hitEvidence === 'contacts') row.sourceText += ' · 按动作接触窗口全部命中估算；无帧窗的配套元素暂计一次，组序非逐击实测。';
    if (row.hitEvidence === 'ratio') {
      const group = row.block && equalHitGroups[row.block];
      row.sourceText += group ? ` · 由十二档倍率推算共${group.hits}击，${group.elements.length === 3 ? '同倍率组按均分估算' : '按交替命中估算'}，实际命中顺序未知。`
        : ' · 击数由单击倍率与动作合计推算。';
    }
    if (!row.formula?.gradeBonusBp) return row;
    const ratio = row.formula.ratio;
    return { ...row, ratio, label: `${row.name} · ${ratio}%${row.hits > 1 ? ` ×${row.hits}` : ''}` };
  });
  if (!localOnly && parsed.id === '10300201' && 'attrs' in data && data.formulas) compileRuby(parsed, result, data.formulas, grade);
  return result;
}

let bundlePromise: Promise<HeroSegmentBundle | null> | null = null;

export function loadHeroSegments() {
  if (!bundlePromise) {
    bundlePromise = Promise.all([
      fetchJSON<LocalDamageData>(dataUrl("hero-damage-local")),
      fetchJSON<ElementNames>(dataUrl("hero-element-names")),
      fetchJSON<SkillTree>(dataUrl("hero-skill-tree")),
      fetchJSON<ElementAttrs>(dataUrl("hero-element-attrs")),
      fetchJSON<HeroFormulas>(dataUrl('hero-formulas')),
    ])
      .then(([local, names, tree, attrs, formulas]) => ({ local, names, tree, attrs, formulas }))
      .catch(error => {
        if (error instanceof DataVersionError) throw error;
        return null;
      });
  }
  return bundlePromise;
}
