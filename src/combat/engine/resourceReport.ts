import type { AxisLedgerRow, AxisResult } from '../../logic/axis';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { SupportPlan } from '../optimizer/supportPlan';
import type { Quantities } from './resources';
import { petTechniques } from '../../logic/team';
import { petProgram } from '../rules/petProgram';
import { MARK_ELEMENTS } from '../rules/marks';

interface PreparationEntry {
  phase: 'pet' | 'support' | 'derived';
  member: number;
  skill: string;
  label: string;
  before: Quantities;
  gained: Quantities;
  paid: Quantities;
  later: Quantities;
  overflow: Quantities;
  after: Quantities;
  reason?: string;
}

function add(to: Quantities, values?: Quantities) {
  if (values) for (const [el, n] of Object.entries(values)) if (n) to[el] = (to[el] ?? 0) + n;
  return to;
}
const print = (values: Quantities) => Object.entries(values).filter(([, count]) => count).map(([el, n]) => `${el}×${n}`).join('、');
const amounts = (items: readonly { element: string; count: number }[]) => items.reduce((sum, p) => add(sum, { [p.element]: p.count }), {} as Quantities);

/** 只展开获选路线已经结清的收支，不重选分支，不从技能正文或伤害倍率推导收益。 */
export function resourceReport(input: Pick<TeamSolveInput, 'heroSkills' | 'petMap' | 'mainIndex'>, team: TeamMemberState[], plan: SupportPlan, result: AxisResult) {
  const preparation: PreparationEntry[] = [];
  const gained: Quantities = {}, paid: Quantities = {}, overflow: Quantities = {};
  for (const { member, skill, receipt } of plan.petReceipts ?? []) {
    const pet = input.petMap[team[member].pet!], cast = petTechniques(pet).find(s => s.id === skill);
    const cost = cast && petProgram(cast)?.spend;
    const label = `${member === input.mainIndex ? '主控' : `队友${member}`}奇波 · ${pet?.name ?? skill} · ${cast?.title ?? '特技'}`;
    const reason = cost && !receipt.paid[cost.element] ? (receipt.before[cost.element] ?? 0) < cost.count
      ? `出手前不足${cost.count}枚${cost.element}，不借后续产出` : `未选择可选消费，保留${cost.element}印记` : undefined;
    preparation.push({ phase: 'pet', member, skill, label, ...receipt, later: {}, reason });
  }
  function append(phase: 'support' | 'derived', member: number, skill: string, label: string, before: Quantities,
    gain: Quantities, payments: Quantities, later: Quantities, excess: Quantities, reason?: string) {
    const after = add(add({ ...before }, gain), later);
    for (const [el, count] of Object.entries(payments)) after[el] = (after[el] ?? 0) - count;
    preparation.push({ phase, member, skill, label, before, gained: gain, paid: payments, later, overflow: excess, after, reason });
    return after;
  }
  for (const step of plan.steps ?? []) {
    const { member, skill, choice, before, derived } = step;
    const hero = input.heroSkills[team[member].heroId];
    const source = hero?.skills.find(s => s.id === skill);
    const name = hero?.name ?? `队友${member}`;
    const title = step.chase ? `追击第${step.chase}段` : step.extension ? extensionTitle(step.extension) : source?.title ?? skill;
    const label = `${name} · ${title}${step.charge ? `（第${step.charge}次）` : ''}`;
    const payments = amounts(step.paid);
    let reason: string | undefined;
    if (choice && !step.paid.length) {
      const possible = Object.entries(choice.options).some(([el, n]) => (before[el] ?? 0) + (step.gained[el] ?? 0) >= (choice.partial ? 1 : n));
      reason = possible ? '本方案保留印记，未选择可选消费' : '付款时库存不足，后续产出不能倒借';
    }
    if (step.copy && step.copy !== 'confirmed') reason = step.copy === 'random' ? '上次到账属性已满，随机复制不预付' : '前序属性不明，未复制';
    const after = append('support', member, skill, label, before, step.gained, payments, step.later,
      add({ ...step.overflow }, step.lateOverflow), reason);
    if (derived) append('derived', member, derived.skill, `${name} · ${hero?.skills.find(s => s.id === derived.skill)?.title ?? derived.skill}`,
      after, derived.gained, amounts(derived.paid), {}, derived.overflow);
  }
  for (const row of preparation) {
    add(add(gained, row.gained), row.later);
    add(paid, row.paid);
    add(overflow, row.overflow);
  }
  const closing = result.rows[result.rows.length - 1]?.after ?? plan.opening;
  const imbalance = MARK_ELEMENTS.filter(el => (gained[el] ?? 0) - (paid[el] ?? 0) !== (plan.opening[el] ?? 0)
    || preparation.some((entry, i) => (entry.before[el] ?? 0) !== (preparation[i - 1]?.after[el] ?? 0))
    || (plan.opening[el] ?? 0) + (result.gained[el] ?? 0) - (result.paid[el] ?? 0) !== (closing[el] ?? 0));
  return { preparation, gained, paid, overflow, opening: plan.opening, closing, imbalance };
}

function extensionTitle(extension: NonNullable<import('../optimizer/supportPlan').SupportStep['extension']>) {
  const names: Record<typeof extension, string> = {
    mapleFollow: '星鸣第二段', charged: '第三段蓄力', waterCharge: '二段蓄力', waterFinal: '三段蓄力', fireworkChain: '两段重击引爆',
    reload: '重击补弹', electricCharge: '蓄电满蓄', basicChain: '四段普攻', enhanceEcho: '强化星鸣前重击', thorns: '重击荆棘',
    lightHeavy: '重击第二型', heavyII: '派生重击第二型', heavyIII: '派生重击第三型', radiantFourth: '璀璨第四段', radiantFifth: '璀璨第五段',
    travelerFourth: '普攻至第四段', travelerFifth: '普攻至第五段', travelerHeavy: '派生重击', bondBasics: '普攻至第五段',
    specialHeavy: '特殊重击', bondedHeavy: '强化特殊重击', rubyBurst: '强化普攻', balanceChain: '强化重击', tigerBasics: '五段普攻',
    igniteHeavy: '炽腾派生', summerFinish: '普攻第五、六段', summerSpear: '投枪', mightBasics: '两段普攻叠威势',
    guardShield: '精准防御反击盾', heavyShield: '重击反击盾',
  };
  return names[extension];
}

export function preparationText(report: ReturnType<typeof resourceReport>) {
  const lines = report.preparation.map((r, i) => {
    const items: string[] = [];
    const show = (name: string, values: Quantities) => { if (print(values)) items.push(`${name}${print(values)}`); };
    if (r.phase !== 'pet') show('到账', r.gained);
    show('实付', r.paid);
    if (r.phase === 'pet') show('到账', r.gained);
    show('后续到账', r.later);
    show('溢出', r.overflow);
    if (r.reason) items.push(r.reason);
    return `${i + 1}. ${r.label} [${r.skill}]：${items.join('，') || '无收支'}；余 ${print(r.after) || '0'}`;
  });
  if (report.imbalance.length) lines.push(`收支不一致：${report.imbalance.join('、')}，请核对来源。`);
  return [...lines, `准备合计：到账 ${print(report.gained) || '0'}，实付 ${print(report.paid) || '0'}，溢出 ${print(report.overflow) || '0'}。`,
    `主控入场：${print(report.opening) || '0'}。轴末：${print(report.closing) || '0'}。`].join('\n');
}

export function receiptText(row: AxisLedgerRow) {
  if (row.paymentRow) return [`附伤来自结算第 ${row.paymentRow} 行的实付，不重复扣费。`];
  const r = row.resources;
  if (!r) return [];
  const parts: string[] = [];
  for (const [el, n] of Object.entries(r.requested)) if (n) {
    parts.push(`${el}印记请求${n}枚，实付${r.paid[el] ?? 0}枚${r.missing[el] ? `，还缺${r.missing[el]}枚` : ''}`);
  }
  if (print(r.gained)) parts.push(`到账 ${print(r.gained)}`);
  if (print(r.overflow)) parts.push(`溢出 ${print(r.overflow)}，不触发获得`);
  if (!parts.length) return [];
  if (!row.component.mark && print(r.paid)) parts.push('本体手填扣费不另加独立超限伤害');
  return [`印记：${parts.join('；')}。`];
}
