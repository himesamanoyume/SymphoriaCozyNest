import { seedReceipt, type SeedReceipt } from './seeds';
export type { SeedReceipt } from './seeds';
import type { PlannedCast } from '../../logic/team';
import { heavyRoutes, isDerivedHeavy } from './derivedHeavy';
import { inheritedCombo } from './maple';
import { inheritedCoffin } from './supportCoffin';
import { mightCast, timingNotes, type SupportFacts } from './supportFacts';
import { shieldRoute, supportShield } from './katalu';
import { inheritedWill } from './will';
import type { SupportAction, SupportPlan, SupportStep } from '../optimizer/supportPlan';

/** 只描述实际排入准备期的操作。未指定时按一次星鸣后的连按窗口、育树之风所需的最少拾取数推荐。
 * 对照回放可显式给 0；不根据「技能存在」预付层数，也不在时间未知时重复刷窗口。 */
export interface PreparationPolicy {
  pickups?: number;
  chases?: number;
  /** 对照星决的「至多获得」窗口，未指定按全中上限。只影响支援，不改写玩家输出轴。 */
  ultimateMarks?: number;
  /** 常规顺序可作对照。默认比较一次入场内可执行的替代顺序，不循环刷新技能。 */
  alternate?: boolean;
  /** false 仅作不让主控奇波付款的对照。 */
  petSpend?: boolean;
  /** 按物种指定该次特技的前置事实。未提供时使用轴首状态，不从角色开关猜奇波生命。 */
  petFacts?: import('./petFacts').PetFacts;
  supportFacts?: SupportFacts;
  /** 仅用于比较枫糖连击移交与到期，不影响她在准备阶段的自身动作。 */
  inheritCombo?: boolean;
  /** 仅离线对照：离场星携的全队护盾在交接前还是交接后到账。默认按施放后由接手者在场。 */
  leaveShield?: 'before' | 'after';
  /** 仅离线对照。默认准备期等待首次周期治疗，不代表主控轴施放帧已治疗。 */
  waitForHeal?: boolean;
}
// 增幅职业的支援重击直击数，供逐击装备和回能共用；不包含持续伤害、焰火引爆与闪电球。
export const supportHeavyHits = {
  fireworkChain: { element: '火', hits: [4, 6] },
  enhanceEcho: { element: '火', hits: [5] },
  travelerHeavy: { element: '无', hits: [9] },
  electricCharge: { element: '雷', hits: [3] },
} as const;
export function heavyContacts(extension: SupportStep['extension']) {
  if (extension && extension in supportHeavyHits) return supportHeavyHits[extension as keyof typeof supportHeavyHits];
}

const budget = (value: number | undefined, max: number) => value === undefined ? max
  : Number.isFinite(value) ? Math.min(max, Math.max(0, Math.floor(value))) : 0;

/** 米砂星鸣命中生成普通种子；星决额外生成的两类种子都不占普通种子的六个位置。 */
export function preparation(member: number, grade: number, policy: PreparationPolicy, chaseText: string) {
  let remaining = policy.pickups === undefined ? 4 : budget(policy.pickups, 10);
  // 常规路线仍为星鸣后三段。一定弦可再开第二轮，按一组20秒窗口、六次按键封顶。
  const chain = budget(policy.chases, grade >= 1 && policy.alternate !== false ? 6 : 3);
  function seeds(item: SeedReceipt['item'], generated: number): SeedReceipt {
    const picked = Math.min(remaining, generated);
    remaining -= picked;
    return seedReceipt(item, generated, picked, grade);
  }
  return (cast: PlannedCast, action: SupportAction): SupportAction[] => {
    const source = action.cast;
    if (!source) return [action];
    if (cast.id === '10700113' && grade >= 4) {
      return [{ ...action, onSpend: { element: '风', skill: '10700104', gain: '木', spend: '木' } }];
    }
    if (cast.id === '10100313' || cast.id === '10200113') {
      const element = cast.id === '10100313' ? '火' : '风';
      const ultimateMarks = budget(policy.ultimateMarks, cast.produces[element] ?? 0);
      return [{ ...action, cast: { ...source, ultimateMarks }, gains: ultimateMarks ? { [element]: ultimateMarks } : {} }];
    }
    if (cast.id === '10700212' && cast.text.includes('生成4个「灵木之种」')) {
      return [{ ...action, cast: { ...source, seeds: [seeds('灵木之种', 4)] } }];
    }
    if (cast.id === '10700213' && cast.text.includes('生成各3个「蝶生之种」与「灵木之种」')) {
      return [{ ...action, cast: { ...source, seeds: [seeds('蝶生之种', 3), seeds('灵木之种', 3)] } }];
    }
    if (cast.id !== '11100112' || !cast.text.includes('命中后2秒内连按攻击键') || !cast.text.includes('连续触发3次')) return [action];
    const canSpend = chaseText.includes('追击第二段或第三段命中敌方时，可消耗1枚风印记或1枚雷印记');
    const actions = [action];
    for (let stage = 1; stage <= Math.min(3, chain); stage++) {
      actions.push({ cast: { member, skill: '11100101', chase: stage }, gains: {},
        choice: stage > 1 && canSpend ? { member, skill: '11100101', options: { 风: 1, 雷: 1 } } : undefined });
    }
    return actions;
  };
}

/** 每个队友保留常规顺序；只允许一次入场内有正文支持的额外操作。行动与支付一起参与比较。 */
export function actionRoutes(base: SupportAction[], policy: PreparationPolicy, grade = 0, basic = ''): SupportAction[][] {
  const routes = [base];
  if (policy.alternate === false && !(policy.supportFacts?.['108005']?.shieldBeforeEcho && base.some(a => a.cast?.skill === '10800512'))) return routes;
  const echo = base.findIndex(a => a.cast?.skill.endsWith('12'));
  const ultimate = base.findIndex(a => a.cast?.skill.endsWith('13'));
  if (echo < 0 || ultimate <= echo) return routes;
  const { member, skill } = base[echo].cast!;
  const prefix = base.slice(0, echo), tail = base.slice(ultimate + 1);
  const before = base[echo], ult = base[ultimate];
  const echoes = base.slice(echo, ultimate);
  if (skill === '11100112' && grade >= 1 && ult.cast?.skill === '11100113') {
    const extra = budget(policy.chases, 6) - 3;
    if (extra > 0 && echoes.length === 4 && echoes.slice(1).every((a, i) => a.cast?.chase === i + 1)) {
      // 第二轮沿用第一轮三段的各自费用，实际库存由 extendSupport 从上一步继续结算。
      routes.push([...prefix, ...echoes, ...echoes.slice(1, 1 + extra), ult, ...tail]);
    }
    return routes;
  }
  if (echoes.some(a => a.cast?.skill !== skill)) return routes;
  // 连续充能之间没有其他动作，从最后一次起逐个加上派生。每次只能接一轮，不能囤积窗口。
  const followEchoes = (follow: SupportAction) => {
    for (let count = 1; count <= echoes.length; count++) {
      const actions = echoes.flatMap((a, i) => i < echoes.length - count ? [a] : [a, follow]);
      routes.push([...prefix, ...actions, ult, ...tail]);
    }
  };
  if (skill === '10800212' && ult.cast?.skill === '10800213') {
    followEchoes({ cast: { member, skill: '10800201', extension: 'waterCharge' }, gains: { 水: 1 } });
    // 四定弦的第三段蓄力在星决之后，不能拿这枚水印记付款，也不叠加二段的产出。
    if (grade >= 4 && basic.includes('第五段命中敌方时，自身获得1枚水印记')) {
      for (const route of [...routes]) {
        const i = route.indexOf(ult) + 1;
        routes.push([...route.slice(0, i), { cast: { member, skill: '10800201', extension: 'waterFinal' }, gains: { 水: 1 } }, ...tail]);
      }
    }
  }
  if (skill === '10100312' && ult.cast?.skill === '10100313' && basic.includes('在星鸣技施放后首次施放，可获得1枚火印记')) {
    followEchoes({ cast: { member, skill: '10100301', extension: 'fireworkChain' }, gains: { 火: 1 } });
  }
  if (echoes.length !== 1) return routes;
  if (skill === '10700312' || skill === '11200112') return heavyRoutes(base, skill.slice(0, 6), grade, basic);
  if (skill === '10900212' && ult.cast?.skill === '10900213' && prefix[0]?.cast?.skill === '10900221'
    && basic.includes('普攻第六段使自身获得「勇毅」效果') && basic.includes('命中敌方后，可获得1枚水印记')) {
    // 仅一轮入场直接普五、普六，最多接一次重击。不假定可无限循环普五或等满四定弦冷却。
    const finish: SupportAction = { cast: { member, skill: '10900201', extension: 'summerFinish' }, gains: { 水: 1 } };
    const spear: SupportAction = { cast: { member, skill: '10900201', extension: 'summerSpear' }, gains: {} };
    routes.push([...prefix, finish, before, ult, ...tail], [...prefix, before, ult, spear, ...tail],
      [...prefix, finish, before, ult, spear, ...tail]);
  }
  if (skill === '10100812' && ult.cast?.skill === '10100813' && basic.includes('至多四段的强化重击')) {
    // 只排星决后的一个完整窗口。四段各一次施放，不按交错的十二组地光伤害重复计数。
    routes.push([...prefix, before, ult, { cast: { member, skill: '10100801', extension: 'balanceChain' }, gains: {} }, ...tail]);
  }
  if (skill === '10300212' && ult.cast?.skill === '10300213' && basic.includes('施放重击后，获得1枚火印记')) {
    routes.push([...prefix, { cast: { member, skill: '10300201', extension: 'reload' }, gains: { 火: 1 } }, before, ult, ...tail]);
  }
  if (skill === '10800512' && ult.cast?.skill === '10800513') {
    const specified = policy.supportFacts?.['108005']?.shieldBeforeEcho;
    if (specified) return [[...prefix, ...shieldRoute(before, specified, ult), ...tail]];
    routes.push([...prefix, ...shieldRoute(before, 'ultimate', ult), ...tail]);
  }
  if (skill === '19900812' && ult.cast?.skill === '19900813') {
    // 先星决取得连击，再星鸣首段。允许不接第二段，不能把首段再算成一次命中。
    routes.push([...prefix, ult, before, ...tail], [...prefix, ult, before,
      { cast: { member, skill, extension: 'mapleFollow' }, gains: { 光: 1 } }, ...tail]);
  }
  if (skill === '10700212' && ult.cast?.skill === '10700213') {
    const heavy: SupportAction = { cast: { member, skill: '10700201', extension: 'thorns' }, gains: {} };
    routes.push([...prefix, before, ult, heavy, ...tail]);
    // 一定弦才有第二层。每个窗口最多安排一次，不能按七个接触点反复叠加。
    if (grade >= 1) routes.push([...prefix, before, heavy, ult, heavy, ...tail]);
  }
  if (grade >= 2 && skill === '11200212' && ult.cast?.skill === '11200213') {
    routes.push([...prefix, before, { cast: { member, skill: '11200201', extension: 'lightHeavy' }, gains: {} }, ult, ...tail]);
  }
  if (skill === '10800312' && ult.cast?.skill === '10800313') {
    const shot: SupportAction = { cast: { member, skill: '10800301', extension: 'electricCharge' }, gains: { 雷: 1 } };
    routes.push([...prefix, before, ult, shot, ...tail], [...prefix, before, shot, ult, ...tail],
      [...prefix, before, shot, ult, shot, ...tail]);
  }
  if (skill === '10100712' && ult.cast?.skill === '10100713') {
    // 一轮四段普攻，不自动循环第四段。星鸣产地按强化后共两枚估算，不与普通版相加。
    routes.push([...prefix, { cast: { member, skill: '10100701', extension: 'basicChain' }, gains: {} },
      { cast: { member, skill: '10100701', extension: 'enhanceEcho' }, gains: {} },
      { ...before, gains: { 地: 2 } }, ult, ...tail]);
  }
  if (skill === '19900112' && ult.cast?.skill === '19900113' && basic.includes('第四/五段普攻后长按攻击键，可派生重击')) {
    // 每次入场最多安排一轮普攻。星鸣已有辉映，派生重击只刷新，不叠第二份穿透。
    for (const extension of ['travelerFourth', 'travelerFifth'] as const) {
      routes.push([...prefix, before, { cast: { member, skill: '19900101', extension }, gains: {} },
        { cast: { member, skill: '19900101', extension: 'travelerHeavy' }, gains: {} }, ult, ...tail]);
    }
  }
  if (skill === '19900312' && ult.cast?.skill === '19900313') {
    // 诺诺星鸣与星决各有一个派生窗口。命中必付一地，不能无印记刷被动。
    const charged: SupportAction = { cast: { member, skill: '19900301', extension: 'charged' }, gains: {},
      choice: { member, skill: '19900301', required: true, options: { 地: 1 } } };
    routes.push([...prefix, before, charged, ult, ...tail], [...prefix, before, ult, charged, ...tail],
      [...prefix, before, charged, ult, charged, ...tail]);
  }
  return routes;
}

/** 截取准备动作做对照时，只重建支援实付与交接；开场库存仍由调用方提供。
 * 不修改原计划，不重新打开已关闭的继承。无步骤的旧预览沿用汇总。 */
export function replaySupport(plan: SupportPlan, team: readonly { heroId: string; grade: number }[]): SupportPlan {
  const { steps, payments, maple, will } = plan;
  if (!steps) return plan;
  const combo = maple && inheritedCombo(plan, team), defense = will && inheritedWill(plan, team);
  const coffin = plan.coffin && inheritedCoffin(plan, team);
  let at = 0;
  for (const step of steps) {
    for (const payment of step.paid) if (payment !== payments[at++]) return rebuild();
    if (step.derived) for (const payment of step.derived.paid) if (payment !== payments[at++]) return rebuild();
  }
  if (at !== payments.length || combo?.member !== maple?.member || combo?.grade !== maple?.grade
    || defense?.member !== will?.member || defense?.grade !== will?.grade || coffin?.member !== plan.coffin?.member
    || coffin?.grade !== plan.coffin?.grade || coffin?.stage !== plan.coffin?.stage || coffin?.leaveHit !== plan.coffin?.leaveHit) return rebuild();
  return plan;

  function rebuild() {
    const paid = steps!.flatMap(s => s.derived ? [...s.paid, ...s.derived.paid] : s.paid);
    return { ...plan, payments: paid, maple: combo, will: defense, coffin };
  }
}

/** 按获选步骤重建来源，避免面板、准备套装与印记账各自猜一个施放顺序。 */
export function replayCasts(base: PlannedCast[], steps?: SupportStep[]): PlannedCast[] {
  // 未传步骤只用于旧预览。显式空表、部分施放或顺序不同都不能回退到整套默认动作。
  if (!steps || (steps.length === base.length && steps.every((s, i) => !s.extension && !s.copy && !s.chase
    && s.ultimateMarks === undefined && s.skill === base[i].id && s.charge === base[i].charge))) return base;
  return steps.flatMap<PlannedCast>((step, index) => {
    if (step.chase) return []; // 在动作事实与装备中独立计数，不能按同 ID 再次施放本体。
    if (step.extension === 'mightBasics') return [mightCast()];
    if (step.extension === 'guardShield' || step.extension === 'heavyShield') {
      const kind = step.extension === 'guardShield' ? '精准防御' : '重击';
      return [{ id: step.skill, kind, title: `卡塔露 · ${kind}反击`, times: 1, text: '反击命中后获得护盾。', produces: {} }];
    }
    if (step.extension === 'tigerBasics') return [{ id: step.skill, kind: '普攻', title: '忒拉拉 · 普攻至第五段', times: 5,
      text: '第五段命中可消耗1枚火印记，造成1次超限伤害并获得炽腾。', produces: {} }];
    if (step.extension === 'igniteHeavy') return [{ id: step.skill, kind: '重击', title: '忒拉拉 · 炽腾派生重击', times: 1,
      text: '消耗炽腾，持续长按，命中治疗自身，可消耗1枚火印记造成1次超限伤害。', produces: {} }];
    if (step.extension === 'bondBasics') return [{ id: step.skill, kind: '普攻', title: '涂山小玉 · 普攻至第五段', times: 5,
      text: '普通形态第五段命中，获得1枚风印记。', produces: { 风: 1 } }];
    if (step.extension === 'specialHeavy' || step.extension === 'bondedHeavy') return [{ id: step.skill, kind: '重击', times: 1,
      title: step.extension === 'specialHeavy' ? '特殊重击' : '强化特殊重击', produces: step.later,
      text: '按实付风印记触发一次超限伤害。六定弦实付2枚后返还1枚。' }];
    if (step.extension === 'radiantFourth') return [{ id: step.skill, kind: '普攻', title: '哈库茵剑舞 · 第四段', times: 1,
      text: '追击获得璀璨后接普攻第四段，可消耗1枚雷印记触发超限伤害。', produces: {} }];
    if (step.extension === 'radiantFifth') return [{ id: step.skill, kind: '普攻', title: '哈库茵剑舞 · 第五段', times: 1,
      text: '普攻第五段命中，获得1枚雷印记。', produces: { 雷: 1 } }];
    if (isDerivedHeavy(step)) return [{ id: step.skill, kind: '重击', title: `派生重击第${step.extension === 'heavyII' ? '二' : '三'}型`,
      times: 1, text: '派生重击完整命中，按实付印记触发超限伤害。', produces: {} }];
    if (step.extension === 'travelerFourth' || step.extension === 'travelerFifth') {
      const times = step.extension === 'travelerFourth' ? 4 : 5;
      return [{ id: step.skill, kind: '普攻', title: `普攻至第${times}段`, times, text: `施放${times}段普攻。`, produces: {} }];
    }
    if (step.extension === 'travelerHeavy') return [{ id: step.skill, kind: '重击', title: '星临者 · 派生重击', times: 1,
      text: '普攻后长按派生重击，刷新辉映。', produces: {} }];
    if (step.extension === 'basicChain') return [{ id: step.skill, kind: '普攻', title: '芃式截拳 · 四段', times: 4,
      text: '施放四段普攻，第四段命中后长按派生重击。', produces: {} }];
    if (step.extension === 'enhanceEcho') return [{ id: step.skill, kind: '重击', title: '芃式截拳 · 派生重击', times: 1,
      text: '长按派生重击，强化下一次星鸣，全队恢复2点星决蓄能。', produces: {} }];
    if (step.extension === 'lightHeavy') return [{ id: step.skill, kind: '重击', title: '派生重击第二型', times: 1,
      text: '星鸣后派生重击第二型，命中后提高光属性易伤并治疗全队一次。', produces: {} }];
    if (step.extension === 'thorns') return [{ id: step.skill, kind: '重击', title: '轻语 · 重击', times: 1,
      text: '重击命中，赋予敌方荆棘。', produces: {} }];
    if (step.extension === 'waterCharge') return [{ id: step.skill, kind: '重击', title: '涟漪之舞 · 二段蓄力', times: 1,
      text: '二段蓄力命中，获得1枚水印记，赋予流水之灵。', produces: { 水: 1 } }];
    if (step.extension === 'electricCharge') return [{ id: step.skill, kind: '重击', title: '破空箭 · 满蓄力', times: 1,
      text: '消耗蓄电，获得1枚雷印记，按三箭全中赋予3层追猎。', produces: { 雷: 1 } }];
    if (step.extension === 'charged') return [{ id: step.skill, kind: '重击', title: '咻咻嘿咻 · 第三段蓄力', times: 1,
      text: '施放重击第三段蓄力，命中消耗1枚地印记，造成1次超限伤害。', produces: {} }];
    if (step.extension === 'waterFinal') return [{ id: step.skill, kind: '重击', title: '涟漪之舞 · 三段蓄力', times: 1,
      text: '四定弦星决后直接施放三段蓄力，第五段命中获得1枚水印记，赋予流水之灵。', produces: { 水: 1 } }];
    if (step.extension === 'fireworkChain') return [{ id: step.skill, kind: '重击', title: '鸢回影 · 两段重击', times: 2,
      text: '星鸣后蓄力重击两段，命中引爆焰火，第二段获得1枚火印记。', produces: { 火: 1 } }];
    if (step.extension === 'summerFinish') return [{ id: step.skill, kind: '普攻', title: '夏儿 · 普攻第五、六段', times: 2,
      text: '入场后直接接普攻第五段，第六段命中获得1枚水印记。', produces: { 水: 1 } }];
    if (step.extension === 'summerSpear') return [{ id: step.skill, kind: '重击', title: '夏儿 · 重击第二型', times: 1,
      text: '星决后消耗勇毅，满蓄力投枪，不消耗印记。', produces: {} }];
    if (step.extension === 'balanceChain') return [{ id: step.skill, kind: '重击', title: '佩佩 · 强化重击', times: 4,
      text: '星决后获得阴阳聚气，长按至闪光后松开，连续施放四段强化重击。', produces: {} }];
    if (step.burst) return [{ id: step.skill, kind: '普攻', title: '灵感的火花 · 强化普攻',
      times: step.burst.last - step.burst.first + 1, text: '星决后按现有弹药接一轮强化普攻。', produces: {} }];
    if (step.extension === 'reload') return [{ id: step.skill, kind: '重击', title: '灵感的火花 · 重击', times: 1,
      text: '首次重击补充1发弹药，获得1枚火印记。', produces: { 火: 1 } }];
    const found = base.find(c => c.id === step.skill && (!step.charge || c.charge === step.charge));
    if (!found) return [];
    if (step.ultimateMarks !== undefined) {
      const element = step.skill === '10100313' ? '火' : '风';
      return [{ ...found, produces: step.ultimateMarks ? { [element]: step.ultimateMarks } : {} }];
    }
    if (steps[index - 1]?.extension === 'enhanceEcho' && step.skill === '10100712') return [{ ...found, produces: { 地: 2 } }];
    if (step.copy) return [{ ...found, produces: step.gained }];
    if (step.extension === 'mapleFollow') return [{ ...found, title: `${found.title} · 第二段`, times: 1, cooldown: null,
      produces: { 光: 1 }, text: '星鸣技第二段攻击，全队伤害提高5%，获得1枚光印记。' }];
    return [found];
  });
}

export function pickupFacts(steps: readonly SupportStep[]) {
  const picked: Record<string, number> = {};
  let energy = 0, heals = 0;
  for (const step of steps) for (const seed of step.seeds ?? []) {
    if (!seed.picked) continue;
    picked[seed.item] = (picked[seed.item] ?? 0) + seed.picked;
    energy += seed.energy;
    heals += seed.heals;
  }
  return { picked, energy, heals };
}

/** 当前目标不计队友直伤，未赋予额外时间成本。把推荐所需的操作说清楚，而非称为自动触发。 */
export function preparationNotes(plan: SupportPlan): string[] {
  const notes: string[] = [];
  if (plan.maple) notes.push('枫糖星决后离场，按24秒内继承喵喵连击估算，主控本体每击追加3%攻击力真伤。'
    + (plan.maple.grade >= 2 ? '二定弦爆炸按已在准备期触发处理，不重复计入主控。' : ''));
  if (plan.will) notes.push('继承莉莉的意志，仅在主控轴首次精准防御或完美招架时触发，按未过期估算。');
  if (plan.coffin?.stage === 3) notes.push('兰香子按第三型木棺从交接起每3秒冲击一次估算，至多6轮。只结算主控各行前已发生的产印、回能及减防，不计队友直伤。');
  if (plan.petPrior) notes.push(`队友奇波先放特技，主控奇波再出手，按${plan.petPrior.label}生效估算。`);
  const pet = plan.petPaid;
  for (const request of plan.petRequests ?? []) {
    const { member, skill, element, count, payment, main } = request;
    const owner = main ? '主控奇波' : `队友${member}奇波`;
    if (!payment) notes.push(`${owner}施放${skill}时缺少${element}印记，保留本体，未触发可选效果。`);
    else if (!main || payment.control) notes.push(`${owner}按指定顺序消耗${count}枚${element}印记，${payment.control ? payment.control === 'bind' ? '触发束缚' : '叠满触电触发麻痹' : '队友奇波自身输出不计分'}。`);
  }
  if (pet && !pet.control) notes.push(`先施放产印的队友奇波，再由主控奇波消耗1枚${pet.element}印记${pet.criticalBonus ? `提高${pet.criticalBonus / 100}%暴击伤害` : '触发超限'}。`);
  const steps = plan.steps ?? [];
  for (const [i, step] of steps.entries()) {
    const previous = steps[i - 1];
    const timing = timingNotes(step, previous);
    if (timing) notes.push(timing);
    if (step.copy) {
      const label = step.skill === '19900112' ? '星鸣首击' : step.skill === '19900113' ? '星决末击' : '离场';
      notes.push(`星临者${label}：${step.copy === 'confirmed' ? `复制1枚${Object.keys(step.gained)[0]}印记` : step.copy === 'random' ? '库存已满，随机属性不计入保证供给' : '上次到账属性未知，不预付印记'}。`);
    }
    if (step.skill === '10100313' || step.skill === '10200113') {
      const fire = step.skill === '10100313', element = fire ? '火' : '风';
      const assumption = step.ultimateMarks === 3 ? '全中取得上限3' : `对照产出${step.ultimateMarks ?? 0}`;
      notes.push(`${fire ? '寒悠悠' : '莉莉'}星决按${assumption}枚${element}印记估算，实际入账${step.gained[element] ?? 0}枚。`);
    }
    if (step.derived?.skill === '10700104') notes.push(`西芙莉雅星决实付风印记后触发光隙透影，${step.derived.overflow.木 ? '新增1枚木印记溢出，仍从库存消耗1枚木印记' : '先获得再消耗1枚木印记'}。`);
    if (step.skill === '10800512' && previous?.skill === '10800513') notes.push('卡塔露先星决获得护盾，再星鸣，最后一击后才获得星鸣的地印记。');
    if (step.extension === 'heavyShield' || step.extension === 'guardShield') {
      notes.push(`卡塔露按${step.extension === 'heavyShield' ? '蓄力超过3秒后松开重击' : '精准防御成功'}反击获盾，先星鸣后星决。星鸣只能使用此前库存。`);
    }
    if (step.skill === '10800522' && !step.extension && steps.slice(0, i).some(s => s.member === step.member && supportShield(s))) {
      notes.push('卡塔露离场时按技能护盾未破裂、未过期估算。主控继承已有护盾，不视为再次施放或新获得护盾。');
    }
    if (step.skill === '19900812' && previous?.skill === '19900813') notes.push('枫糖先星决获得喵喵连击，再施放星鸣第一段。');
    if (step.extension === 'mapleFollow') notes.push('枫糖在10秒内接星鸣第二段。');
    if (step.extension === 'thorns') notes.push(`米砂${previous?.skill === '10700212' ? '星鸣' : '星决'}后接一次重击，命中施加一层荆棘，按24秒内未过期估算。`);
    if (step.skill === '10800222') notes.push(plan.waitForHeal === false ? '璐璐卡离场后不等待活力之灵治疗。'
      : '璐璐卡离场后，按主控在活力之灵范围内等到首次治疗估算，不预付后续跳数。');
    if (step.skill === '11200213') notes.push(plan.waitForHeal === false ? '艾妮丝星决后不等待周期治疗。'
      : '艾妮丝星决后，按主控等到首次周期治疗估算，不预付后续跳数。');
    if (step.extension === 'lightHeavy') notes.push('艾妮丝星鸣后长按派生重击第二型，命中施加光易伤。');
    if (step.charge === 1) {
      const name = step.skill === '10100312' ? '寒悠悠' : step.skill === '10800212' ? '璐璐卡' : '末音';
      notes.push(`${name}按星鸣两次充能均可用估算，不等冷却刷新。`);
    }
    const echo = previous?.charge ? `第${previous.charge}次星鸣` : '星鸣';
    if (step.extension === 'waterCharge') notes.push(`璐璐卡${echo}后接二段蓄力，命中获得水印记并减防。`);
    if (step.extension === 'waterFinal') notes.push('璐璐卡四定弦星决后直接施放三段蓄力，第五段命中产水并减防。');
    if (step.extension === 'fireworkChain') notes.push(`寒悠悠${echo}命中后在10秒内蓄力重击两段，引爆焰火，第二段产火。`);
    if (step.extension === 'tigerBasics') notes.push(`忒拉拉星鸣后普攻至第五段，${step.paid.length ? '实付1枚火印记，刷新炽腾' : '不消费印记'}。`);
    if (step.extension === 'igniteHeavy') {
      const origin = previous.extension === 'tigerBasics' ? '第五段' : previous.skill === '10800121' ? '入场' : previous.skill === '10800112' ? '星鸣' : '星决';
      notes.push(`忒拉拉${origin}后消耗炽腾，长按至派生重击结束，${step.paid.length ? '消耗1枚火印记' : '不消费印记'}，按15秒内全中估算。`);
    }
    if (step.extension === 'bondBasics') notes.push(`涂山小玉入场后、星鸣前普攻至第五段，命中${step.gained.风 ? '获得1枚风印记' : '时风印记已满'}。`);
    if (step.extension === 'specialHeavy' || step.extension === 'bondedHeavy') {
      const source = previous.extension === 'bondBasics' ? '普攻第五段' : previous.skill === '10101012' ? '星鸣' : '星决';
      const spend = step.paid.length ? `消耗${step.paid[0].count}枚风印记` : '不消耗印记';
      notes.push(`涂山小玉${source}后接${step.extension === 'bondedHeavy' ? '强化' : ''}特殊重击，${spend}${step.later.风 ? '，六定弦返还1枚风印记' : ''}。`);
    }
    if (step.extension === 'summerFinish') notes.push(`夏儿入场后立即接普攻第五、六段，按普攻2.5独立成段、末段全中估算，${step.gained.水 ? '获得1枚水印记' : '水印记已满'}；段序待实测。`);
    if (step.extension === 'summerSpear') notes.push('夏儿星决后8秒内满蓄力，消耗勇毅施放一次投枪，不消耗印记。');
    if (step.extension === 'balanceChain') notes.push('佩佩星决后趁阴阳聚气长按至闪光后松开，接一轮四段强化重击；持印不扣费，摧锋按四次施放估算。');
    if (step.extension === 'reload') notes.push('红宝石入场后、星鸣前重击补充弹药，只按首次产火估算。');
    if (step.burst) {
      const { first, last } = step.burst;
      const range = first === last ? `第${first}段` : `第${first}至${last}段`;
      const source = plan.payments.some(p => p.member === step.member) ? '本人实付印记补弹' : '重击补充的1发弹药';
      notes.push(`红宝石星决后长按普攻，凭${source}施放强化普攻${range}，按摧锋未过期估算。`);
    }
    if (step.extension === 'electricCharge') notes.push(`米蒂${previous?.skill === '10800312' ? '星鸣' : '星决'}后满蓄力，按三箭全中估算。`);
    if (step.extension === 'enhanceEcho') notes.push('芃芃普攻至第四段后长按派生重击，再施放强化星鸣。');
    if (step.extension === 'travelerHeavy') notes.push(`星临者星鸣后普攻至第${previous.extension === 'travelerFourth' ? '四' : '五'}段，长按派生重击，按九击全中估算，辉映只刷新一次。`);
    if (step.extension === 'charged') notes.push(`诺诺${previous?.skill === '19900312' ? '星鸣' : '星决'}后接第三段蓄力重击。`);
    if (isDerivedHeavy(step)) {
      const owner = step.skill === '10700301' ? '阿比' : '姬瑟贝露';
      const after = previous?.skill.endsWith('21') ? '入场' : previous?.skill.endsWith('12') ? '星鸣' : '星决';
      const paid = step.paid[0];
      const payment = paid ? `，消耗${paid.count}枚${paid.element}印记` : '，不消耗印记';
      notes.push(`${owner}${after}后长按派生重击第${step.extension === 'heavyII' ? '二' : '三'}型，按完整命中估算${payment}。`);
    }
    for (const seed of step.seeds ?? []) if (seed.picked) {
      const source = step.skill === '10700212' ? '星鸣命中' : '星决施放';
      notes.push(`米砂${source}后拾取${seed.picked}颗${seed.item}。`);
    }
    if (step.chase && (step.skill === '10900121' || step.skill === '10900112')) {
      const fourth = steps[i + 1], fifth = steps[i + 2];
      const after = step.skill === '10900121' ? '入场后按普攻' : `第${previous.charge}次星鸣中按攻击键`;
      const pay = (s: SupportStep) => s.paid.length ? '，消耗1枚雷印记' : '，不消费';
      const follow = fourth?.extension === 'radiantFourth' ? `；8秒内接普攻第四段${pay(fourth)}` : '';
      const gain = fifth?.extension === 'radiantFifth' ? `；第五段命中${fifth.gained.雷 ? '获得1枚雷印记' : '时雷印记已满'}` : '';
      notes.push(`末音${after}派生追击获得璀璨${pay(step)}${follow}${gain}。`);
    }
    if (step.chase === 1 && previous?.extension === 'mightBasics') notes.push(`法兰塔普攻后接${steps.filter(s => s.member === step.member && s.chase).length}段追击。`);
    if (step.skill === '11100101' && step.chase === 1 && previous?.skill === '11100112') {
      const count = steps.filter(s => s.member === step.member && s.chase).length;
      notes.push(count > 3 ? `法兰塔按一定弦星鸣后20秒内连按两轮估算，第一轮3段，第二轮${count - 3}段追击。`
        : `法兰塔星鸣命中后2秒内连按，接${count}段追击。`);
    }
  }
  return notes;
}
