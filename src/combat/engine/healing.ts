import type { AxisResult } from '../../logic/axis';
import { computeHeal } from '../../logic/damage';
import { selectedSkillLevel } from '../../logic/loadout';
import { parseSkill, type HealComponent } from '../../logic/skills';
import type { TeamSolveInput } from '../contracts';
import { elementsFromTags, petTeamBuffs } from '../../logic/team';
import { petDuration } from '../../logic/petEffects';
import { compileHealing, selfHealSkills, supportHealCount } from '../formulas/healing';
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
  time?: number;
  recipients: { member: number; unit: number; receivedBp?: number; talentBp?: number }[];
}

type HealingInput = Pick<TeamSolveInput, 'heroSkills' | 'skillSelections' | 'petMap' | 'petBuildData' | 'preparation'>;

/** 后台面板没有合入奇波。按受益者自身的元素和搭档关系重新筛选，不能复制主控的受疗值。
 * 仅限奇波特技之后的角色及装备治疗，不倒灌到涟漪本身的回复。 */
function partyReception(input: HealingInput, team: PartyPanels['team'], member: number, time: number, bonds: PartyPanels['bonds']) {
  const elements = elementsFromTags(input.heroSkills[team[member].heroId]?.tags);
  const groups = new Map<string, number>();
  for (const [i, carrier] of team.entries()) {
    if (!carrier.heroId || !carrier.pet) continue;
    const data = input.petBuildData, profile = data?.pets[carrier.pet];
    const setup = data && profile ? { data, profile, build: carrier.petBuild, facts: input.preparation?.petFacts?.[carrier.pet], inherited: bonds[i]?.pet } : undefined;
    const buffs = petTeamBuffs(input.petMap[carrier.pet], { elements, isPartner: member === i, isMain: false }, setup);
    for (const { structured, attributes, group, id } of buffs) {
      if (time >= (petDuration(id, '24') ?? Infinity)) continue;
      if (structured && attributes['24']) groups.set(group, Math.max(groups.get(group) ?? 0, attributes['24']));
    }
  }
  return [...groups.values()].reduce((n, bp) => n + bp, 0);
}

/** 只读已选分支。不把治疗量折算为伤害，不用受击人数或实际恢复人数反推事件次数。 */
export function healingReport(input: HealingInput,
  { party, panel, team, main, stats, bonds }: PartyPanels, plan: SupportPlan | undefined, axis: AxisResult) {
  const receipts: HealReceipt[] = [];
  if (!axis.rows.length) return receipts;
  const hasTalent = team.some(m => m.heroId === '112002') && input.heroSkills['112002']?.skills.some(s => s.id === '11200261');
  const reception = new Map<string, number>();
  function received(member: number, snapshot?: Record<string, number>, time = 0) {
    // 主控已含奇波增益。受击后的灵子只读当时快照，不预付给准备期或其他成员。
    if (member === main) {
      if (snapshot) return snapshot['24'] ?? 0;
      if (axis.rows[0].time === undefined) return stats.totals['24'] ?? 0;
      // 主控常驻来源已在面板内，计时轴只补交接时有效的限时条款。
      const grouped = new Map<string, number>();
      for (const { effect } of stats.preparedGear?.active ?? []) if (effect.attributes?.['24']) {
        grouped.set(effect.status, Math.max(grouped.get(effect.status) ?? 0, effect.attributes['24']));
      }
      return [...grouped.values()].reduce((n, value) => n + value, stats.totals['24'] ?? 0);
    }
    const key = `${member}:${time}`;
    if (!reception.has(key)) reception.set(key, (panel(member).totals['24'] ?? 0) + partyReception(input, team, member, time, bonds));
    return reception.get(key)!;
  }
  function add(source: number, skill: string, count: number, row = 0, element?: number, star?: number, snapshot?: Record<string, number>, time?: number, hp?: Readonly<Record<string, number>>) {
    if (!count) return;
    const id = team[source].heroId;
    const each = skill === '1900350';
    const self = selfHealSkills.has(skill);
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
    const totals = source === main && snapshot ? snapshot : panel(source).totals;
    const recipients = (self ? [source] : party).map(member => {
      const receivedBp = received(member, snapshot, time);
      const basis = each ? (member === main && snapshot ? snapshot : panel(member).totals)
        : skill==='10800222'?panel(source).formulaBase??totals:totals;
      // 使用最后一次逐人生命记录，不从理论治疗量推算满血或低血。
      const talentBp = hasTalent && (hp?.[team[member].heroId] ?? 100) < 50 ? 3000 : 0;
      return { member, unit: computeHeal(heal, totals, basis, receivedBp, talentBp), ...(receivedBp ? { receivedBp } : {}), ...(talentBp ? { talentBp } : {}) };
    });
    const basis = each ? '各自生命上限' : heal.basis === 'ATK' ? '来源攻击力' : '来源生命上限';
    const prior = receipts[receipts.length - 1];
    if (row && prior?.row === row && prior.source === source && prior.skill === skill && prior.label === label && prior.time === time
      && recipients.every((r, i) => r.unit === prior.recipients[i]?.unit && r.receivedBp === prior.recipients[i]?.receivedBp && r.talentBp === prior.recipients[i]?.talentBp)) {
      prior.count += count;
      return;
    }
    receipts.push({ source, skill, row, label, level, basis, ratio: heal.ratio, count, recipients, time,
      ticks: heal.interval ? heal.ticks : undefined });
  }
  if (plan) for (const [index, step] of (plan.steps ?? []).entries()) {
    for (const soul of stats.preparedGear?.soulHeals ?? []) if (soul.step === index) add(soul.source, soul.skill, 1, 0, undefined, soul.level);
    const heavy = step.extension === 'lightHeavy';
    add(step.member, step.skill, supportHealCount(step.skill, plan.waitForHeal, step.extension), 0, heavy ? 112002116 : undefined);
    for (const seed of step.seeds ?? []) if (seed.heals) add(step.member, '10700201', seed.heals);
  }
  // 逐击快照已固定，展示时仅把同一时刻的交错自疗归回原行。不同面板算出的治疗量仍分开列出。
  const entries=axis.heals??[];
  const ordered=team[main].heroId==='108001'?[...entries].sort((a,b)=>(a.time??0)-(b.time??0)||a.row-b.row):entries;
  for (const e of ordered) {
    const star = e.member === undefined ? stats.axisSources.find(s => s.id === e.skill)?.level : undefined;
    add(e.member ?? main, e.skill, e.count, e.row, e.element, star, e.snapshot?.panel, e.time, e.hp);
  }
  return receipts;
}
