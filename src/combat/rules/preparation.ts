import { seedReceipt, type SeedReceipt } from './seeds';
export type { SeedReceipt } from './seeds';
import type { PlannedCast } from '../../logic/team';
import { isDerivedHeavy } from './derivedHeavy';
import { inheritedCombo } from './maple';
import { inheritedCoffin } from './supportCoffin';
import { timingNotes, type SupportFacts } from './supportFacts';
import { supportShield } from './katalu';
import { inheritedWill } from './will';
import { budget } from './supportRoutes';
export { actionRoutes } from './supportRoutes';
export { replayCasts } from './supportExtensions';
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
  if(plan.petShields?.length)notes.push('奇波特技授盾时按其搭档在场且处于护盾范围内估算；获盾触发从交接时计时，不视为卡塔露专属护盾。');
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
    if (step.skill === '10800512' && previous?.skill === '10800513') notes.push('卡塔露先星决获得护盾，再星鸣。星鸣的地印记在付款后到账，不能用于本次超限。');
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
    if (step.skill === '11200213') notes.push('艾妮丝星决在首次判定时治疗全队并各恢复1点星决蓄能，后续每2秒一次，共10次。');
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
