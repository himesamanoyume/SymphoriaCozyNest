import type { AxisResult } from '../../logic/axis';
import { computeHeal } from '../../logic/damage';
import { selectedSkillLevel } from '../../logic/loadout';
import { parseSkill, type HealComponent } from '../../logic/skills';
import type { TeamSolveInput } from '../../logic/teamSolve';
import { compileHealing, supportHealCount } from '../formulas/healing';
import type { SupportPlan } from '../optimizer/supportPlan';
import { valuesFor } from '../rules/values';
import type { PartyPanels } from './partyPanels';

interface HealReceipt {
  source: number;
  skill: string;
  row: number;
  label: string;
  level: number;
  ratio: number;
  basis: string;
  count: number;
  ticks?: number;
  recipients: { member: number; unit: number }[];
}

/** 只读已选分支。不把治疗量折算为伤害，不用受击人数或实际恢复人数反推事件次数。 */
export function healingReport(input: Pick<TeamSolveInput, 'heroSkills' | 'skillSelections'>,
  { party, panel, team, main, stats }: PartyPanels, plan: SupportPlan | undefined, axis: AxisResult) {
  const receipts: HealReceipt[] = [];
  if (!axis.rows.length) return receipts;
  function add(source: number, skill: string, count: number, row = 0, element?: number, star?: number, snapshot?: Record<string, number>) {
    if (!count) return;
    const id = team[source].heroId;
    const each = skill === '1900350';
    const self = skill === '10800101' || skill === '1900880';
    let label: string, level: number, heal: HealComponent;
    if (star) {
      if (!['1900340', '1900350', '1900880'].includes(skill)) throw Error(`未识别的灵子治疗 ${skill}`);
      label = each ? '药草大丰收' : skill === '1900340' ? '唤灵' : '屋嘟娃娃';
      level = star;
      heal = { key: skill, label, sourceText: '', basis: 'MAXHP', ratio: valuesFor(skill, star)[0] / 100 };
    } else {
      const action = input.heroSkills[id]?.skills.find(s => s.id === skill);
      const selected = action && selectedSkillLevel(action, input.skillSelections?.[id]);
      if (!action || !selected) return;
      level = selected.level;
      const parsed = parseSkill({ id: skill, kind: action.kind ?? '', title: action.title }, selected.description, level);
      const heals = compileHealing(parsed);
      const part = skill === '11200201' && element === 112002116 ? 1 : 0;
      if (!heals[part]) return;
      heal = heals[part];
      label = skill === '10700201' ? '拾取蝶生之种' : skill === '11200201' ? (part ? '派生重击第二型' : '普攻第三段') : action.title;
    }
    // 主控按治疗发生时的快照；准备期按来源常驻值，不借主控后续面板。
    const totals = snapshot ?? panel(source).totals;
    const recipients = (self ? [source] : party).map(member => ({ member,
      unit: computeHeal(heal, totals, each ? panel(member).totals : totals) }));
    const basis = each ? '各自生命上限' : heal.basis === 'ATK' ? '来源攻击力' : '来源生命上限';
    const prior = receipts[receipts.length - 1];
    if (row && prior?.row === row && prior.skill === skill && prior.label === label
      && recipients.every((r, i) => r.unit === prior.recipients[i]?.unit)) {
      prior.count += count;
      return;
    }
    receipts.push({ source, skill, row, label, level, basis, ratio: heal.ratio, count, recipients,
      ticks: heal.interval ? heal.ticks : undefined });
  }
  if (plan) for (const [index, step] of (plan.steps ?? []).entries()) {
    for (const soul of stats.preparedGear?.soulHeals ?? []) if (soul.step === index) add(soul.source, soul.skill, 1, 0, undefined, soul.level);
    const heavy = step.extension === 'lightHeavy';
    add(step.member, step.skill, supportHealCount(step.skill, plan.waitForHeal, step.extension), 0, heavy ? 112002116 : undefined);
    for (const seed of step.seeds ?? []) if (seed.heals) add(step.member, '10700201', seed.heals);
  }
  for (const e of axis.heals ?? []) {
    const star = stats.axisSources.find(s => s.id === e.skill)?.level;
    add(main, e.skill, e.count, e.row, e.element, star, e.snapshot?.panel);
  }
  return receipts;
}
