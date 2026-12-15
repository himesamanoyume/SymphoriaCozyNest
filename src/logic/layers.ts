/**
 * 叠层次数：从「一次循环里能触发几次」算出来，而不是默认 1 层或直接吃满。
 *
 * 依据只有两类可数的东西：
 *   - 印记：本循环里该角色获得 / 消耗了几枚（输出轴 + 队友技能产出）
 *   - 技能：本循环里该角色 / 该奇波施放了几个技能
 * 已知没有该触发就返回 0；未建模的触发保留一次触发的估算，并标注原因。
 */
/** 这套技能/奇波能提供的触发来源，由 conditions.scanKit 扫描文字得出。 */
export interface KitFacts {
  /** 本轮能触发追击的次数（0 = 这套技能里没有来源） */
  chase: number;
  shield: boolean;
  heal: boolean;
  summon: boolean;
  pickup: boolean;
  /** 这套技能会生成、可以被拾取的东西（按原文名字） */
  pickupItems: string[];
}

export interface LayerInput {
  /** 动态效果由逐事件结算接管，不在静态预览中再次预付。 */
  eventAxis?: boolean;
  /** 是否提供了明确的行间时间。 */
  timedAxis?: boolean;
  healthEvents?: boolean;
  shieldEvents?: boolean;
  ultimateHeal?: boolean;
  /** 准备期按实际技能分别登记治疗次数；空表表示未触发。 */
  skillHeals?: Record<string, number>;
  carryPhase?: 'enter' | 'leave';
  spentElements?: Record<string, number>;
  /** 已执行的拾取，空记录表示明确未拾取，区别于旧预览的生成能力。 */
  pickups?: Record<string, number>;
  pickupEnergy?: number;
  pickupHeals?: number;
  /** 本循环该角色获得的印记枚数 */
  marksGained?: number;
  /** 本循环该角色消耗的印记枚数 */
  marksSpent?: number;
  /** 本循环施放的技能次数 */
  casts?: number;
  castsByKind?: Record<string, number>;
  castReason?: string;
  /** 携带者施放星决技前，已证实由自身星鸣技获得的印记。 */
  marksBeforeUltimate?: number;
  /** 一次技能里的命中次数 */
  hits?: number;
  /** 本轮能触发追击的次数 */
  chase?: number;
  /** 目标此刻是否处于架势被破坏状态（来自「全程破架势」开关） */
  broken?: boolean;
  /** 敌人有没有可破坏的架势条 */
  breakable?: boolean;
  /** 玩家战斗状态（由目标敌人卡片上的开关决定） */
  hurt?: boolean;
  dodge?: boolean;
  kill?: boolean;
  highHp?: boolean;
  lowHp?: boolean;
  /** 这套配置能提供的触发来源 */
  kit?: KitFacts;
  /** 整段文字里明确写过的一次触发层数（「获得 3 层」），跨句子取最大。 */
  grant?: number;
}

export interface LayerResult {
  layers: number;
  /** 上限（没写「至多 N 层」时为 1） */
  max: number;
  /** 给界面看的理由 */
  reason: string;
}

const capOf = (text: string): number => {
  const hit = /(?:至多)?可?叠(?:加)?\s*(\d+)\s*层/.exec(text);
  return hit ? Math.max(1, Number(hit[1])) : 1;
};

/** 一次触发给几层：「获得 3 层」这种按原文，其余按 1。 */
const grantOf = (text: string): number => {
  let best = 0;
  for (const match of text.matchAll(/(?:获得|赋予|施加|给予)\s*(\d+)\s*层/g)) {
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > best) best = Math.trunc(value);
  }
  return best >= 1 ? best : 1;
};

export function estimateLayers(text: string, input: LayerInput = {}): LayerResult {
  const max = capOf(text);
  if (/每秒获得\s*\d+\s*层/.test(text)) return { max, layers: 0, reason: '缺少经过秒数，不预付周期叠层' };
  if (max <= 1) return { layers: 1, max: 1, reason: "不叠层" };

  const grant = Math.max(grantOf(text), input.grant ?? 1);
  const counted = (label: string, value: number | undefined): LayerResult => {
    const times = Math.max(0, Math.floor(value ?? 0));
    // 「获得 3 层」是一次触发就 3 层，哪怕没有可数的触发次数也按 3 层；
    // 有次数时按 次数 × 每次层数，且不超过上限。
    const layers = Math.min(max, value === undefined ? grant : times * grant);
    const reason = value !== undefined
      ? `${label} ${times} 次${grant > 1 ? ` × 每次 ${grant} 层` : ""} → ${layers} 层（上限 ${max}）`
      : `没找到可数的${label}，保守按一次触发估算 ${layers} 层（上限 ${max}）`;
    return { layers, max, reason };
  };

  if (/获得[^。；\n]{0,8}印记/.test(text)) return counted("获得印记", input.marksGained);
  if (/消耗[^。；\n]{0,8}印记/.test(text)) return counted("消耗印记", input.marksSpent);
  if (/(?:施放|释放)[^。；\n]{0,10}(技能|星鸣技|星决技|星携技|普攻|重击|特技|必杀技|大招)/.test(text) || /每次施放/.test(text)) {
    const kinds = [...new Set(text.match(/星鸣技|星决技|星携技|普攻|重击|奇波特技/g) ?? [])];
    if (kinds.length && input.castsByKind) {
      return counted(`施放${kinds.join('或')}`, kinds.reduce((sum, kind) => sum + (input.castsByKind?.[kind] ?? 0), 0));
    }
    return counted(input.castReason ?? "施放技能", input.casts);
  }
  if (/每次拾取/.test(text) && input.pickups) {
    const names = Object.keys(input.pickups).filter(name => text.includes(`「${name}」`));
    return counted('拾取', names.reduce((n, name) => n + input.pickups![name], 0));
  }
  if (/(?:触发|发起)追击/.test(text)) return counted("触发追击", input.chase);
  if (/命中|造成伤害/.test(text)) return counted("命中", input.hits);
  return counted("触发", 1);
}
