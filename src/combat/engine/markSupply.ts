import type { AxisResult } from '../../logic/axis';
import { petTechniques } from '../../logic/team';
import { selectedFactors } from '../../logic/petBuild';
import { petResourceRules, techniqueCooldownMs } from '../rules/petConditions';
import { MARK_ELEMENTS } from '../rules/marks';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { SupportPlan } from '../optimizer/supportPlan';
import type { EchoReport } from './echo';
import type { resourceReport } from './resourceReport';

type Resources = ReturnType<typeof resourceReport>;
interface SupplySource {
  member: number;
  skill: string;
  label: string;
  seconds?: number;
  perMinute?: number;
  condition: string;
  produced: number;
  received: number;
  paid: number;
}

/** 仅展开最终路线。每个冷却窗口按一次施放比较，不把初始充能、派生或星决换算成稳定的每分钟产量。 */
export function markSupply(input: Pick<TeamSolveInput, 'petMap' | 'heroSkills' | 'petBuildData'>, team: TeamMemberState[], plan: SupportPlan,
  axis: AxisResult, resources: Resources, echo: EchoReport) {
  let index = 0;
  const actions = resources.preparation.map(row => {
    const { member, skill } = row;
    const actor = team[member];
    if (row.phase === 'pet') {
      const cast = petTechniques(input.petMap[actor.pet!],actor.petBuild?.level).find(s => s.id === skill);
      const data = input.petBuildData, profile = data?.pets[actor.pet!];
      const factors = data && profile && actor.petBuild ? selectedFactors(data,profile,actor.petBuild) : [];
      const efficiency = petResourceRules(profile?.traits ?? [],factors).cooldown;
      const seconds = cast?.cooldown ? techniqueCooldownMs(cast.cooldown*1000,efficiency)/1000 : undefined;
      return { seconds, condition: '特技按冷却效率和命中估算，另需奇波蓄能' };
    }
    if (row.phase === 'derived') return { condition: '须先支付本体费用' };
    const step = plan.steps![index++];
    if (step.copy) return { condition: '依赖上次到账属性及空位' };
    if (step.extension || step.chase) return { condition: '需满足前置动作' };
    const kind = input.heroSkills[actor.heroId]?.skills.find(s => s.id === skill)?.kind;
    if (kind === '星携技') return { condition: '需实际切换，不按基础冷却外推次数' };
    if (kind === '星决技') return { condition: step.ultimateMarks !== undefined ? '需蓄能，按所选命中数估算' : '需星决蓄能' };
    const timing = echo.skills.find(s => s.member === member && s.skill === skill);
    return { seconds: timing?.seconds, condition: timing ? `星鸣按本次动作全中${timing.charges > 1 ? '，按单次充能比较，不累加' : ''}` : '缺少本次冷却依据' };
  });
  return MARK_ELEMENTS.flatMap(element => {
    const sources: SupplySource[] = [];
    for (const [i, row] of resources.preparation.entries()) {
      const received = (row.gained[element] ?? 0) + (row.later[element] ?? 0);
      const produced = received + (row.overflow[element] ?? 0), paid = row.paid[element] ?? 0;
      if (!produced && !paid) continue;
      const { seconds, condition } = actions[i];
      sources.push({ member: row.member, skill: row.skill, label: row.label, produced, received, paid, condition,
        ...(produced && seconds && seconds > 0 ? { seconds, perMinute: produced * 60 / seconds } : {}) });
    }
    const requested = axis.consumption[element] ?? 0, received = axis.gained[element] ?? 0;
    if (!sources.length && !requested && !received && !axis.overflow[element]) return [];
    const first = axis.rows.find(r => r.resources?.missing[element]);
    return [{ element, sources, opening: resources.opening[element] ?? 0, received, requested,
      paid: axis.paid[element] ?? 0, closing: resources.closing[element] ?? 0,
      missing: axis.missing[element] ?? 0, firstMissing: first?.parent === undefined ? undefined : first.parent + 1 }];
  });
}

export function markSupplyText(items: ReturnType<typeof markSupply>) {
  return ['按每次产出 × 60 ÷ 冷却秒数比较单个来源。未扣切人、动作耗时和蓄能，不含额外刷新。各行不能相加，不会自动补印或影响排名。',
    ...items.flatMap(item => [
      `${item.element}印记：入场 ${item.opening}，轴内到账 ${item.received}，实付 ${item.paid}/${item.requested}，余 ${item.closing}。`
        + (item.firstMissing ? `第 ${item.firstMissing} 行首次不足，累计缺 ${item.missing} 枚。` : ''),
      ...item.sources.map(s => {
        const income = s.produced ? `产 ${s.produced}，到账 ${s.received}` : '';
        const expense = s.paid ? `${income ? '，' : ''}实付 ${s.paid}` : '';
        const rate = s.perMinute ? `；${Number(s.seconds!.toFixed(3))} 秒，约 ${Number(s.perMinute.toFixed(2))} 枚/分` : '';
        return `· ${s.label}：${income}${expense}${rate}。${s.condition}。`;
      }),
    ])].join('\n');
}
