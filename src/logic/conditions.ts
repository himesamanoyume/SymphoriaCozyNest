/**
 * 增益的触发条件：每一条都归到一个可判定的状态上。
 *
 * 判定原则：
 *   - 战斗事实（是否勾选全程破架势、敌人有没有架势条）
 *   - 这套配置里真的有来源（追击/护盾/治疗），来源只看携带者本轮的技能
 *   - 轴或计划里的施放、命中、印记次数
 *   - 游戏里由玩家操作、数据里没有的事件（受击、闪避、击杀、生命值门槛）
 *     一律不成立，并在界面上写明原因，不再默认生效。
 */
import type { KitFacts, LayerInput } from './layers';

export type ConditionId =
  | 'elapsed'
  | 'break'
  | 'chase'
  | 'shield'
  | 'heal'
  | 'hurt'
  | 'dodge'
  | 'kill'
  | 'lowHp'
  | 'highHp'
  | 'pickup'
  | 'castBasic'
  | 'castHeavy'
  | 'castEcho'
  | 'castUlt'
  | 'castCarry'
  | 'castJoint'
  | 'castTechnique'
  | 'spendMark'
  | 'gainMark'
  | 'hit';

export interface ConditionDef {
  id: ConditionId;
  /** 界面上的短名，如「破坏架势」 */
  label: string;
  /** 判定依据，写在悬停里 */
  basis: string;
}

const DEF = (id: ConditionId, label: string, basis: string): ConditionDef => ({ id, label, basis });

const CONDITIONS: Record<ConditionId, ConditionDef> = {
  elapsed: DEF('elapsed', '经过秒数', '缺少经过秒数，不预付周期叠层'),
  break: DEF('break', '破坏架势', '全程已破只证明目标状态，不能证明携带者本人或限时内发生了破坏'),
  chase: DEF('chase', '触发追击', '需要这套技能里有「触发追击」的来源'),
  shield: DEF('shield', '获得护盾', '需要这套技能里能产生护盾'),
  heal: DEF('heal', '受到治疗', '需要这套技能里能产生治疗'),
  hurt: DEF('hurt', '受到伤害', '受击时机没有数据，不计入'),
  dodge: DEF('dodge', '闪避/招架', '由玩家操作触发，没有数据，不计入'),
  kill: DEF('kill', '击杀', '轴里没有击杀事件，不计入'),
  lowHp: DEF('lowHp', '生命值过低', '轴里没有生命值曲线，不计入'),
  highHp: DEF('highHp', '生命值过高', '轴里没有生命值曲线，不计入'),
  pickup: DEF('pickup', '拾取', '拾取时机没有数据，不计入'),
  castBasic: DEF('castBasic', '施放普攻', '需要轴/轮转里真的施放普攻'),
  castHeavy: DEF('castHeavy', '施放重击', '需要轴/轮转里真的施放重击'),
  castEcho: DEF('castEcho', '施放星鸣技', '需要轴/轮转里真的施放星鸣技'),
  castUlt: DEF('castUlt', '施放星决技', '需要轴/轮转里真的施放星决技'),
  castCarry: DEF('castCarry', '施放星携技', '需要轴/轮转里真的施放星携技'),
  castJoint: DEF('castJoint', '星结合击', '需要轴/轮转里真的施放星结合击'),
  castTechnique: DEF('castTechnique', '奇波特技', '需要奇波真的放出特技'),
  spendMark: DEF('spendMark', '消耗印记', '需要这套循环里真的消耗印记'),
  gainMark: DEF('gainMark', '获得印记', '需要这套循环里真的获得印记'),
  hit: DEF('hit', '命中', '轴里就是命中结算，视为成立'),
};

export const conditionDef = (id: ConditionId): ConditionDef => CONDITIONS[id];

/** 命中类与入场类不需要额外条件：轴本身就是命中结算。 */
const ALWAYS: ConditionId[] = ['hit'];

/** 目标敌人卡片上的「战斗状态」开关：勾了就按条件成立算。 */
export interface BattleState {
  hurt?: boolean;
  dodge?: boolean;
  kill?: boolean;
  highHp?: boolean;
  lowHp?: boolean;
}

export interface BattleStateDef {
  id: keyof BattleState;
  label: string;
  title: string;
}

export const BATTLE_STATES: BattleStateDef[] = [
  { id: 'highHp', label: '生命值高', title: '点亮：所有「生命值高于 X% / 不低于 X%」类条件增益按成立计入。' },
  { id: 'lowHp', label: '生命值低', title: '点亮：所有「生命值低于 X% / 不足 X%」类条件增益按成立计入。' },
  { id: 'hurt', label: '受击', title: '点亮：所有「受到伤害时 / 受击后」类条件增益按成立计入。' },
  { id: 'dodge', label: '闪避·招架', title: '点亮：所有「完美闪避 / 精准防御 / 格挡 / 完美招架」类条件增益按成立计入。' },
  { id: 'kill', label: '击杀', title: '点亮：所有「击杀 / 击败敌人后」类条件增益按成立计入。' },
];

export interface ConditionResult {
  met: boolean;
  reason: string;
}

export function conditionMet(id: ConditionId, input: LayerInput = {}, sentence = ''): ConditionResult {
  if (ALWAYS.includes(id)) return { met: true, reason: '轴里就是命中结算' };
  switch (id) {
    case 'elapsed': return { met: false, reason: CONDITIONS.elapsed.basis };
    case 'break':
      if (/携带者破坏敌方架势|\d+秒内破坏敌方架势/.test(sentence)) return { met: false, reason: CONDITIONS.break.basis };
      if (input.broken === undefined) return { met: false, reason: '未指定是否破架势' };
      if (!input.broken) return { met: false, reason: '未勾选「全程破架势」' };
      if (input.breakable === false) return { met: false, reason: '当前敌人没有可破坏的架势条' };
      return { met: true, reason: '已勾选「全程破架势」' };
    case 'chase': {
      const times = input.chase ?? 0;
      return times > 0
        ? { met: true, reason: `这套技能可触发追击 ${times} 次` }
        : { met: false, reason: '这套技能里没有「触发追击」的来源' };
    }
    case 'shield':
      return input.kit?.shield
        ? { met: true, reason: '这套技能里能产生护盾' }
        : { met: false, reason: '这套技能里没有护盾来源' };
    case 'heal':
      return input.kit?.heal
        ? { met: true, reason: '这套技能里能产生治疗' }
        : { met: false, reason: '这套技能里没有治疗来源' };
    case 'pickup': {
      const clause = /拾取((?:「[^」]+」(?:或|与|、)?)+)/.exec(sentence)?.[1] ?? '';
      const wanted = [...clause.matchAll(/「([^」]+)」/g)].map((m) => m[1]);
      if (input.pickups) {
        const picked = Object.entries(input.pickups).filter(([name, n]) => n > 0 && (!wanted.length || wanted.includes(name)));
        return picked.length ? { met: true, reason: `计划拾取${picked.map(([name, n]) => `「${name}」×${n}`).join('、')}` }
          : { met: false, reason: '本次准备没有拾取对应生成物' };
      }
      // 无行动记录的旧预览只能判断是否具备生成能力。
      const items = input.kit?.pickupItems ?? [];
      const hit = wanted.filter((name) => items.includes(name));
      if (wanted.length && hit.length) return { met: true, reason: `这套技能会生成「${hit.join("」「")}」` };
      if (wanted.length) return { met: false, reason: `这套技能不会生成「${wanted.join("」「")}」` };
      return items.length ? { met: true, reason: `这套技能会生成「${items.join("」「")}」` } : { met: false, reason: CONDITIONS.pickup.basis };
    }
    case 'hurt':
      return input.hurt
        ? { met: true, reason: '已点亮「受击」状态' }
        : { met: false, reason: '未点亮「受击」状态' };
    case 'dodge':
      return input.dodge
        ? { met: true, reason: '已点亮「闪避·招架」状态' }
        : { met: false, reason: '未点亮「闪避·招架」状态' };
    case 'kill':
      return input.kill
        ? { met: true, reason: '已点亮「击杀」状态' }
        : { met: false, reason: '未点亮「击杀」状态' };
    case 'highHp':
      return input.highHp
        ? { met: true, reason: '已点亮「生命值高」状态' }
        : { met: false, reason: '未点亮「生命值高」状态' };
    case 'lowHp':
      return input.lowHp
        ? { met: true, reason: '已点亮「生命值低」状态' }
        : { met: false, reason: '未点亮「生命值低」状态' };
    case 'castBasic':
    case 'castHeavy':
    case 'castEcho':
    case 'castUlt':
    case 'castCarry':
    case 'castJoint':
    case 'castTechnique': {
      const kind = CAST_KIND[id];
      // 入场和离场型分别由实际的出入场计划记录，不能仅凭在队就认定触发。
      // 有轮转记录就以记录为准：没写这种技能就是没放；完全没有记录（没配轴）才按一次估。
      if (!input.castsByKind) {
        if (kind === '奇波特技') return { met: false, reason: '这只奇波没有放出特技' };
        return { met: true, reason: '还没有轮转记录，按会施放一次计' };
      }
      const times = input.castsByKind[kind] ?? 0;
      return times > 0
        ? { met: true, reason: `本轮施放${kind} ${times} 次` }
        : { met: false, reason: `本轮没有施放${kind}` };
    }
    case 'spendMark': {
      const times = input.marksSpent;
      if (times === undefined) return { met: true, reason: '没有印记记账，按一次消耗计' };
      return times > 0
        ? { met: true, reason: `本轮消耗印记 ${times} 枚` }
        : { met: false, reason: '本轮没有消耗印记' };
    }
    case 'gainMark': {
      const times = input.marksGained;
      if (times === undefined) return { met: true, reason: '没有印记记账，按一次获得计' };
      return times > 0
        ? { met: true, reason: `本轮获得印记 ${times} 枚` }
        : { met: false, reason: '本轮没有获得印记' };
    }
    default:
      return { met: true, reason: '' };
  }
}

const CAST_KIND: Record<string, string> = {
  castBasic: '普攻',
  castHeavy: '重击',
  castEcho: '星鸣技',
  castUlt: '星决技',
  castCarry: '星携技',
  castJoint: '星结合击',
  castTechnique: '奇波特技',
};

const CLAUSE = /[，,。；\n]/;

/** 第一个「给出数值」的子句：它之前的才是触发条件，之后都是效果。 */
const GRANT = /(?:提高|降低|增加|减少)\s*[\d一二两三四五六七八九十]|恢复[^，]{0,12}生命|获得[^，]{0,8}(?:效果|护盾)|赋予[^，]{0,10}(?:效果|护盾)/;

/** 只取给出数值之前的子句，避免把「恢复生命」「获得印记」这类效果误当成条件。 */
export function conditionScope(sentence: string): string {
  const clauses = sentence.split(/(?<=[，,；。])/);
  const kept: string[] = [];
  for (const clause of clauses) {
    if (GRANT.test(clause)) break;
    kept.push(clause);
  }
  // 一整句都在给数值、前面没有条件子句时，按整句判断。
  return (kept.join('') || sentence.split(CLAUSE)[0] || '').trim();
}

/**
 * 一句话里的触发条件。先认最严格的条件：一句话里同时写了「星决技命中后」和
 * 「如 12 秒内破坏敌方架势」，只有破架势成立才算。
 */
export function detectCondition(sentence: string): ConditionDef | null {
  if (!sentence) return null;
  if (/每秒获得\s*\d+\s*层/.test(sentence)) return CONDITIONS.elapsed;
  const scope = conditionScope(sentence);
  const tests: [ConditionId, RegExp][] = [
    ['break', /(?:破坏[^。；\n，,]{0,10}架势|架势[^。；\n，,]{0,8}(?:被破坏|破坏))/],
    ['chase', /(?:触发|发起)追击/],
    ['lowHp', /生命值?[^。；\n，,]{0,8}(?:低于|不足|少于)/],
    ['highHp', /生命值?[^。；\n，,]{0,8}(?:高于|大于|不低于|不少于|达到)/],
    ['shield', /护盾/],
    ['heal', /(?:治疗|恢复[^。；\n，,]{0,10}生命)/],
    ['pickup', /(?:拾取|采集)/],
    ['spendMark', /消耗[^。；\n，,]{0,8}印记/],
    ['gainMark', /(?:获得[^。；\n，,]{0,8}印记|获得[^。；\n，,]{0,4}种[^。；\n，,]{0,4}印记)/],
  ];
  for (const [id, test] of tests) if (test.test(scope)) return CONDITIONS[id];

  // 施放类：只看条件子句（第一句），别把后文的「命中」当成条件。
  const head = scope;
  if (/(?:施放|释放|引爆|使用)/.test(head)) {
    const kinds: [ConditionId, RegExp][] = [
      ['castUlt', /星决技|必杀技|大招/],
      ['castEcho', /星鸣技/],
      ['castCarry', /星携技/],
      ['castJoint', /星结合击|合击/],
      ['castTechnique', /奇波特技|特技/],
      ['castHeavy', /重击/],
      ['castBasic', /普攻/],
    ];
    for (const [id, test] of kinds) if (test.test(head)) return CONDITIONS[id];
  }

  const late: [ConditionId, RegExp][] = [
    ['hurt', /(?:受到[^。；\n，,]{0,8}伤害|受击)/],
    ['dodge', /(?:完美闪避|完美招架|精准防御|格挡|招架|闪避)/],
    ['kill', /(?:击杀|击败|消灭)/],
  ];
  for (const [id, test] of late) if (test.test(scope)) return CONDITIONS[id];
  return null;
}


/**
 * 具名叠层效果（「花舞」「积累」「威势」…）：数值写在定义句里（每层 +X），
 * 层数却可能由别的句子获得。这里先把「这套循环能拿几层」算出来，
 * 定义句就按这个层数计入，而不是因为定义句自己的触发没做就整条丢掉。
 */
export interface NamedLayerPlan {
  layers: Map<string, number>;
  /** 名称 → 能成立的获得来源，如「施放星鸣技或星决技 3 层」 */
  reasons: Map<string, string>;
}

export function namedLayerCounts(text: string, input: LayerInput = {}): NamedLayerPlan {
  const plans = new Map<string, { total: number; cap: number; from: string[] }>();
  for (const raw of text.split(/[。；\n]/)) {
    const sentence = raw.trim();
    if (!sentence) continue;
    const grants = [...sentence.matchAll(/获得\s*(\d+)\s*层「([^」]+)」/g)];
    if (!grants.length) continue;
    const cap = Number(/可叠加\s*(\d+)\s*层/.exec(sentence)?.[1] ?? 0);
    const def = detectCondition(sentence);
    const met = !def || conditionMet(def.id, input, sentence).met;
    for (const grant of grants) {
      const name = grant[2];
      const entry = plans.get(name) ?? { total: 0, cap: 0, from: [] };
      entry.cap = Math.max(entry.cap, cap || Number(grant[1]));
      if (met) {
        // 没有经过秒数时，周期来源不会通过条件；同名的一次性来源仍独立生效。
        entry.total += Number(grant[1]);
        const source = def ? `${def.label} ${grant[1]} 层` : `${grant[1]} 层`;
        entry.from.push(source);
      }
      plans.set(name, entry);
    }
  }
  const layers = new Map<string, number>();
  const reasons = new Map<string, string>();
  for (const [name, plan] of plans) {
    const count = Math.min(plan.cap || plan.total, plan.total);
    if (!count) continue;
    layers.set(name, count);
    reasons.set(name, `${plan.from.join("、")} → ${count} 层`);
  }
  return { layers, reasons };
}

/** 这条描述里第一个不成立的条件；没有条件或全部成立时返回 null。 */
export function unmetCondition(text: string, input: LayerInput = {}): { id: ConditionId; label: string; reason: string } | null {
  const named = namedLayerCounts(text, input);
  for (const sentence of text.split(/[。；\n]/).map((s) => s.trim()).filter(Boolean)) {
    const def = detectCondition(sentence);
    if (!def) continue;
    const result = conditionMet(def.id, input, sentence);
    if (result.met) continue;
    // 「花舞」这类：定义句写的是每层数值，层数已由别的句子叠上 → 这条照样计入。
    const effect = /「([^」]+)」/.exec(sentence)?.[1];
    if (effect && (named.layers.get(effect) ?? 0) > 0) continue;
    return { id: def.id, label: def.label, reason: result.reason };
  }
  return null;
}

/** 扫描若干段技能文字，得出这套配置能提供的触发来源。 */
export function scanKit(texts: readonly string[]): KitFacts {
  let chase = 0;
  let shield = false;
  let heal = false;
  let summon = false;
  let pickup = false;
  const pickupItems = new Set<string>();
  for (const text of texts) {
    for (const line of String(text ?? '').split(/[。；\n]/)) {
      if (/(?:触发|发起)追击/.test(line) && !/触发追击时/.test(line)) {
        const times = /(?:至多)?(?:可)?连续触发\s*(\d+)\s*次/.exec(line)?.[1];
        chase += times ? Number(times) : 1;
      }
      if (/(?:获得|赋予|生成)[^。；\n]{0,10}护盾/.test(line)) shield = true;
      if (/(?:恢复[^。；\n]{0,10}生命|治疗效果)/.test(line)) heal = true;
      if (/召唤|入场时触发/.test(line)) summon = true;
      if (/拾取|采集/.test(line)) pickup = true;
      if (/(?:生成|种下|留下|掉落)[^。；\n]*「([^」]+)」/.test(line)) {
        for (const m of line.matchAll(/「([^」]+)」/g)) pickupItems.add(m[1]);
      }
    }
  }
  return { chase, shield, heal, summon, pickup: pickup || pickupItems.size > 0, pickupItems: [...pickupItems] };
}
