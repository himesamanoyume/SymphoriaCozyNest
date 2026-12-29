// 技能描述解析：把文本里的伤害/治疗拆成可计算的段
// 参考 wiki 伤害计算器的正则思路，但做了归并，便于展示

import { markRatio, paymentClauses, type MarkRule } from '../combat/rules/marks';
import { markExtras } from '../combat/rules/markExtras';

export type DamageBasis = "ATK" | "DEF" | "MAXHP";
export type DamageType = "normal" | "overload" | "true";

export interface DamageComponent {
  heldVariant?: DamageComponent;
  chiyoThird?: boolean;
  ghostHand?: 'third' | 'fourth' | 'fifth' | 'jump';
  handStages?: readonly DamageComponent[];
  key: string;
  /** 游戏内的段名：绽放、露米、印记超限等；取不到时退回类别。 */
  name: string;
  label: string;
  basis: DamageBasis;
  ratio: number;
  hits: number;
  element: string;
  type: DamageType;
  category: string;
  canCrit: boolean;
  sourceText: string;
  requiredMarks?: Record<string, number>;
  mark?: MarkRule;
  /** 本体上的手填费用与独立超限行共用窗口，本身不是超限。 */
  directCost?: MarkRule;
  markParent?: string;
  /** 由对应技能等级原生元素行提供，不从重击倍率反推。 */
  bloom?: DamageComponent;
  /** 寒悠悠两段重击使用各自的引爆元素，不作为独立施放。 */
  firework?: DamageComponent;
  /** true = 已经拆成逐命中段；false/undefined = 正文合计段。 */
  native?: boolean;
  /** true = 该类别已有原生逐段时，正文合计只作参考，不计入输出轴。 */
  reference?: boolean;
  /** 独立合计键只关联展示及校验，不改变旧轴动作键、施放分组和形态。 */
  referenceKey?: string;
  /** 分支存在多个播放器时，由已核实的动作选择具体轨道，帧号相对该播放器。 */
  hitPlayer?: number;
  /** 同倍率多击的终结元素，碰撞时点未知时仍单独记录来源和回能。 */
  finalElement?: { id: number; recovery?: [number, number, number]; formula: NonNullable<DamageComponent['formula']> };
  /** 逐击使用不同元素的单行合计，按未应用定弦的数值校验。 */
  baseTotal?: number;
  /** 正文里最近的【标签】，用于把段挂回子动作（极限反击、精准防御…）。 */
  tag?: string;
  /** 本地段所属的参考父行 key，未核对齐的合计另列入战斗审计。 */
  block?: string;
  /** 多条独立倍率属于同一次施放时使用，不改变参考父行或存档键。 */
  castGroup?: string;
  /** 星携本体的交接时点，独立反击和派生段不继承。 */
  carryPhase?: import('../combat/engine/casts').CarryPhase;
  /** 原生段的动作标签（普攻/重击/…）与动作技能 id，供展示和校验。 */
  nativeAction?: string;
  nativeSkillId?: string;
  nativeElementId?: number;
  /** 元素固定百分比穿透，0 也是覆盖值；未指定才读面板29。 */
  penetrationBp?: number;
  /** 同一子动作内可核对的交错帧，仅用于实际录入完整相邻组时的快照分配。 */
  hitFrames?: readonly number[];
  /** 默认编辑顺序与首击先后相反时，只有原配对可跨行按帧结算。 */
  earlierContactKey?:string;
  /** 同一编辑行内的逐击帧、原生元素和倍率。行倍率只用于合计。 */
  nativeHits?: readonly (readonly [number,number,number])[];
  hitRecovery?:Record<number,[number,number,number]>;
  /** 首击来自发射动作，随后为地面子技能。 */
  launchHit?: {skill:string;formula:NonNullable<DamageComponent['formula']>};
  recovery?: [number, number, number];
  /** 原始元素名用于区分强化和追击变体，不能由同类技能描述推断。 */
  nativeLabel?: string;
  /** 施放者与命中者可不同，如兰香子施放星鸣、木棺负责命中。 */
  summon?: boolean;
  summonCast?: boolean;
  /** 兰香子二定弦，仅在首次召唤木棺时附加。 */
  coffinWave?: DamageComponent;
  /** 由召唤本体携带的三种形态周期，不把某一型的攻击回挂到自身。 */
  coffinCycles?: DamageComponent[][];
  /** 星决本体携带同级的降临、啃咬、撕裂和冰锥，排轴独立计时。 */
  spiritMoves?: DamageComponent[];
  automaticBasic?: DamageComponent[];
  /** 仅重击和星鸣的固定响应；普攻协同没有已知频率，仍用手填。 */
  lumiResponse?: DamageComponent;
  secondary?: boolean;
  /** 已由基础轨道覆盖的旧版并列分支，不参与施放分组。 */
  inactiveVariant?: boolean;
  /** 红宝石强化普攻的连段序号；旧版独立攻击组无序号。 */
  rubyStage?: number;
  /** 佩佩的四个强化形态，每段的地光组共用一次施放。 */
  balanceStage?: number;
  /** 正文段号与子动作编号不一致时，使用核过形态的连段序号。 */
  basicStage?: number;
  /** 仅施放，不伪造命中或最低一点伤害。 */
  castOnly?: boolean;
  /** 奇波特技每次施放只在一个段上结算印记。 */
  petGain?: Record<string, number>;
  petStage?: number;
  petSpend?: import('../combat/rules/petProgram').PetProgram['spend'];
  pickup?: { item: import('../combat/rules/seeds').Seed; all: boolean };
  /** 枫糖连击：按普攻所选档和二定弦的独立子动作取值。 */
  combo?: { hit: DamageComponent; burst?: DamageComponent };
  mapleField?: DamageComponent;
  /** 命中即消费的附加段；与「可消耗」不同。 */
  mandatoryMark?: DamageComponent;
  /** 佩佩和夏儿持印时替换对应伤害，不重复命中。 */
  chargedVariant?: DamageComponent;
  followHits?: DamageComponent[];
  discharge?: DamageComponent;
  /** 元素行改挂正文键后仍可读取旧版 seg 键，不额外创建可选行。 */
  legacyKey?: string;
  hitEvidence?: 'windows' | 'contacts' | 'label' | 'ratio' | 'description';
  formula?: { id: number; rows: number[]; ratio: number; baseRatio: number; gradeBonusBp: number };
}

export interface HealComponent {
  key: string;
  label: string;
  basis: DamageBasis;
  ratio: number;
  sourceText: string;
  trigger?: '每次拾取' | '每次命中' | '施放' | '周期' | '每段命中';
  ticks?: number;
  interval?: number;
  maximum?: boolean;
  evidence?: { formula: number; elementId: number; rows: number[] };
}

export interface ParsedSkill {
  id: string;
  kind: string;
  title: string;
  level: number;
  description: string;
  damage: DamageComponent[];
  /** 仅供读取旧轴，条件轨道及未确认的散段不与已列出的同招本体重复展示。 */
  legacyDamage?: DamageComponent[];
  heal: HealComponent[];
}

const ELEMENT_RE = /([火风地木冰水雷光暗])(?:属性|与|和)/g;
const DAMAGE_RE =
  /(\d+(?:\.\d+)?)\s*%\s*(攻击力|防御力|防御|生命值上限|生命上限)(?:的)?([^。；\n]*?伤害)/g;
// 不跨逗号读取后续攻击的倍率。忒拉拉同句既有 2% 自疗，又有派生重击伤害。
const HEAL_RE =
  /(?:恢复|回复|治疗)\s*(?:自身|全体|我方|队伍|友方)?[^。；\n，,]*?(\d+(?:\.\d+)?)\s*%\s*(攻击力|生命值上限|生命上限)(?!的?[^。；\n，,]*伤害)/g;

/** 取匹配所在的句子，用游戏专有名词给伤害段命名。 */
function segmentName(desc: string, index: number, category: string): string {
  const start = Math.max(desc.lastIndexOf("。", index), desc.lastIndexOf("\n", index), 0);
  const end = desc.indexOf("。", index);
  const sentence = desc.slice(start + 1, end < 0 ? desc.length : end);
  if (sentence.includes("绽放")) return "绽放";
  if (sentence.includes("露米")) return "露米";
  if (/派生/.test(sentence)) return "派生攻击";
  if (/追击/.test(sentence)) return "追击";
  if (/连携|合击/.test(sentence)) return "连携";
  if (/引爆/.test(sentence)) return "引爆";
  if (/蓄力/.test(sentence)) return "蓄力攻击";
  return category;
}

/** 伤害匹配所在的整句，用作悬停说明（只截一段百分比太没信息量）。 */
function sentenceAt(desc: string, index: number): string {
  const start = Math.max(desc.lastIndexOf("。", index), desc.lastIndexOf("\n", index));
  const end = desc.indexOf("。", index);
  return desc.slice(start < 0 ? 0 : start + 1, end < 0 ? desc.length : end).trim();
}

function elementsIn(text: string): string[] {
  const set = new Set<string>();
  let m: RegExpExecArray | null;
  ELEMENT_RE.lastIndex = 0;
  while ((m = ELEMENT_RE.exec(text))) set.add(m[1]);
  return [...set];
}

const KNOWN_CATEGORIES = new Set(["普攻", "重击", "闪击", "跃击", "星鸣技", "星决技", "星携技", "天赋技"]);

/** 取匹配位置前最近的【标签】作为真实类别（重击常写在普攻技能里） */
function categoryAt(desc: string, index: number, fallback: string): string {
  const head = desc.slice(0, index);
  const all = [...head.matchAll(/【([^】]+)】/g)];
  const last = all.length ? all[all.length - 1][1] : "";
  return KNOWN_CATEGORIES.has(last) ? last : fallback;
}

/** 匹配位置前最近的【标签】（不限已知类别），用来把段挂回「极限反击」「精准防御」这类子动作。 */
function tagAt(desc: string, index: number): string | undefined {
  const head = desc.slice(0, index);
  const all = [...head.matchAll(/【([^】]+)】/g)];
  return all.length ? all[all.length - 1][1] : undefined;
}

function basisOf(word: string): DamageBasis {
  if (word.startsWith("防御")) return "DEF";
  if (word.startsWith("生命")) return "MAXHP";
  return "ATK";
}

/** 从一段伤害描述里推断段数 */
function hitsOf(prefix: string, tail: string): number {
  const m1 = /(?:至多|最多)?\s*([1-9]\d*)\s*次\s*$/.exec(prefix);
  if (m1) return Number(m1[1]);
  // 段号、连段上限和前一句的次数都不是每段命中数。倍率为「总计」时不得再乘。
  const m2 = /([1-9]\d*)\s*段[，,]?每段(?:造成)?\s*$/.exec(prefix);
  if (m2) return Number(m2[1]);
  const m3 = /共\s*([1-9]\d*)\s*击/.exec(tail);
  if (m3) return Number(m3[1]);
  return 1;
}

/**
 * 解析单个技能（指定等级）的描述
 */
export function parseSkill(
  skill: { id: string; kind: string; title: string },
  levelDescription: string,
  level: number
): ParsedSkill {
  const desc = levelDescription || "";
  const damage: DamageComponent[] = [];
  const heal: HealComponent[] = [];

  let m: RegExpExecArray | null;
  DAMAGE_RE.lastIndex = 0;
  let idx = 0;
  while ((m = DAMAGE_RE.exec(desc))) {
    const ratio = Number(m[1]);
    const basisWord = m[2];
    const tail = m[3] || "";
    const prefix = desc.slice(Math.max(0, m.index - 40), m.index);
    const els = elementsIn(tail);
    const isTrue = /真实伤害/.test(tail);
    const isOverload = /超限伤害/.test(tail);
    const sourceText = sentenceAt(desc, m.index);
    const field = skill.id === '19900813' && sourceText.includes('每秒') && /法阵内敌方/.test(sourceText);
    const ticks = field ? /持续(\d+)秒，\s*每秒/.exec(sourceText) : null;
    const hits = hitsOf(prefix, tail) * Number(ticks?.[1] ?? 1);
    const category = categoryAt(desc, m.index, skill.kind);
    // 三个明确的段倍率共用末尾的「攻击力」字样。旧数字键仍指第三段，新增前两段不能挤动后续键。
    const chain = skill.id === '11100101' ? '追击' : skill.id === '10700301' ? '重击第三型' : undefined;
    const ratios = chain && /三段(?:追击分别对敌方造成|伤害，每段造成)([\d.]+)%\/([\d.]+)%\/([\d.]+)%攻击力/.exec(sourceText);
    if (chain && ratios && Number(ratios[3]) === ratio) {
      for (const [i, word] of ['一', '二', '三'].entries()) {
        const value = Number(ratios[i + 1]);
        const name = `${chain} 第${word}段`;
        damage.push({ key: i === 2 ? `${skill.id}:${idx}` : `${skill.id}:${chain === '追击' ? 'chase' : 'charge'}:${i + 1}`,
          name, label: `${name} · ${value}%`, ratio: value, hits: 1, category, tag: chain === '追击' ? '追击' : category,
          castGroup: chain === '追击' ? undefined : `${skill.id}:${idx}`,
          basis: basisOf(basisWord), element: els.join('/') || '无', type: 'normal', canCrit: true, sourceText });
      }
      idx++;
      continue;
    }
    damage.push({
      key: `${skill.id}:${idx}`,
      name: field ? '法阵持续伤害' : isOverload ? `${els[0] ?? "无"}印记超限` : segmentName(desc, m.index, category),
      ...(field ? { secondary: true, hitEvidence: 'description' as const } : {}),
      label: `${category} · ${ratio}%`,
      basis: basisOf(basisWord),
      ratio,
      hits,
      element: els.length ? els.join("/") : "无",
      type: isTrue ? "true" : isOverload ? "overload" : "normal",
      category: categoryAt(desc, m.index, skill.kind),
      tag: tagAt(desc, m.index),
      canCrit: !isTrue,
      sourceText,
    });
    idx++;
  }

  // 兰香子重击省略基准。三组同级元素都是公式 2，独立命名以免后续旧键移位。
  if (skill.id === '10101401') {
    const heavy = /【重击】召唤魂影及魄影攻击敌方，并造成([\d.]+)%冰属性伤害/.exec(desc);
    if (heavy) damage.push({ key: `${skill.id}:heavy`, name: '重击', label: `重击 · ${heavy[1]}%`, ratio: Number(heavy[1]),
      basis: 'ATK', hits: 1, element: '冰', type: 'normal', category: '重击', tag: '重击', canCrit: true, sourceText: heavy[0] });
  }
  // 诺诺只写「总伤害…%」，只能结合对应蓄力子技能的公式确认基准，不能全局默认攻击力。
  if (skill.id === '19900301') {
    const stages: DamageComponent[] = [];
    for (const match of desc.matchAll(/蓄力段数达到([一二三])段时，造成总伤害([\d.]+)%的地属性伤害/g)) {
      const stage = '一二三'.indexOf(match[1]) + 1, name = `重击 · 第${match[1]}段蓄力`;
      stages.push({ key: `19900301:charge:${stage}`, name, label: `${name} · ${match[2]}%`, ratio: Number(match[2]),
        basis: 'ATK', hits: 1, element: '地', type: 'normal', category: '重击', tag: '重击', canCrit: true, sourceText: match[0] });
    }
    if (stages.length === 3) damage.splice(1, 0, ...stages);
  }

  HEAL_RE.lastIndex = 0;
  let hidx = 0;
  while ((m = HEAL_RE.exec(desc))) {
    const ratio = Number(m[1]);
    heal.push({
      key: `${skill.id}:heal:${hidx}`,
      label: `${skill.title} · 治疗 ${ratio}%`,
      basis: basisOf(m[2]),
      ratio,
      sourceText: desc.slice(m.index, m.index + m[0].length),
    });
    hidx++;
  }

  // 印记超限：描述里没有百分比，游戏内固定每枚 40% 攻击力
  if (!damage.some((d) => d.type === "overload")) {
    for (const [index, trigger] of paymentClauses(skill.id, desc).entries()) {
      const { mark } = trigger;
      // 同页第二种费用保留独立键，原键仍表示原先的消费，不能将两种上限相加。
      const prefix = index ? `${skill.id}:cost:${index + 1}` : skill.id;
      const form = skill.id === '11200101' ? (index ? '重击第三型 · ' : '重击第二型 · ') : '';
      for (const [element, count] of Object.entries(mark.options)) {
        const key = `${prefix}:mark:${element}`;
        const name = `${form}${element}印记超限`;
        damage.push({
          key, name,
          label: `${skill.title} · ${name}（${count}枚）`,
          basis: "ATK",
          mark,
          ratio: markRatio(element) * (mark.perMark ? 1 : count),
          hits: mark.perMark ? count : 1,
          element,
          type: "overload",
          category: categoryAt(desc, trigger.index, skill.kind),
          canCrit: true,
          sourceText: trigger.text,
          requiredMarks: { [element]: count },
        });
        damage.push(...markExtras(prefix, element, count));
      }
    }
  }

  // 反向语序：「每次恢复米砂生命值上限12.6%的生命值」。不能把治疗量当攻击倍率。
  for (const match of desc.matchAll(/(?:恢复|回复|治疗)[^。；\n，,]{0,16}?(生命值上限|生命上限|攻击力|防御力)\s*([\d.]+)%的?生命值/g)) {
    const ratio = Number(match[2]);
    const basis = basisOf(match[1]);
    const sourceText = sentenceAt(desc, match.index!);
    if (heal.some(h => h.sourceText === sourceText && h.ratio === ratio && h.basis === basis)) continue;
    heal.push({ key: `${skill.id}:heal:${hidx++}`, label: `${skill.title} · 治疗 ${ratio}%`, basis, ratio, sourceText });
  }

  return {
    id: skill.id,
    kind: skill.kind,
    title: skill.title,
    level,
    description: desc,
    damage,
    heal,
  };
}
