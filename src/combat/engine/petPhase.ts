import type { PetBuildData } from '../../logic/petBuild';
import { petTechniqueCasts, petTechniques, type PetSkillsMap } from '../../logic/team';
import type { TeamMemberState } from '../contracts';
import { supportPlans } from '../optimizer/supportPlan';
import { lastReceipt, MARK_CAP } from '../rules/marks';
import { petPayment, type PetPayment } from '../rules/petPayment';
import type { PreparationPolicy } from '../rules/preparation';
import { petProgram } from '../rules/petProgram';
import { transact, type Quantities, type ResourceChange } from './resources';

export interface PetReceipt {
  member: number;
  skill: string;
  receipt: ResourceChange;
}

export interface PetRequest {
  member: number;
  main: boolean;
  skill: string;
  element: string;
  count: number;
  payment?: PetPayment;
}

/** 队友按槽位先后、主控最后。未指定时保留原先同批产印的保守复制口径。
 * 只有明确要求付款时才为辅助直伤或纯控制付费，决不向后手和角色准备阶段借印记。 */
export function petPhase(team: readonly TeamMemberState[], mainIndex: number, pets: PetSkillsMap,
  builds: PetBuildData | undefined, policy: PreparationPolicy) {
  const priorSkills: string[] = [], requests: PetRequest[] = [];
  const shields:{member:number;skill:string;main:boolean}[]=[];
  const gains: Quantities = {};
  const allies: PetReceipt[] = [];
  const receipts = new Map<boolean, PetReceipt[]>();
  let available: Quantities = {};
  const main = team[mainIndex];
  const ordered = [...team.keys()].filter(i => i !== mainIndex);
  ordered.push(mainIndex);
  for (const member of ordered) {
    const { heroId, pet } = team[member];
    if (!heroId || !pet) continue;
    const skill = petTechniques(pets[pet], team[member].petBuild?.level)[0];
    if (!skill) continue;
    const profile = builds?.pets[pet];
    const request = policy.petFacts?.[pet]?.spendMarks;
    const program=petProgram(skill);
    if(program?.recovery?.some(r=>r.kind==='shield'))shields.push({member,skill:skill.id,main:member===mainIndex});
    const cost = request && program?.spend;
    const paid = cost ? petPayment(skill, profile, available, true) : undefined;
    if (cost) requests.push({ member, main: member === mainIndex, skill: skill.id, element: cost.element, count: cost.count, payment: paid });
    if (member === mainIndex) continue;
    priorSkills.push(skill.id);
    const production = petTechniqueCasts(pets[pet], profile, team[member].petBuild?.level)[0]?.produces ?? {};
    const receipt = transact(available, paid ? { [paid.element]: paid.count } : {}, production, MARK_CAP, true);
    allies.push({ member, skill: skill.id, receipt });
    available = receipt.after;
    for (const [el, n] of Object.entries(receipt.gained)) gains[el] = (gains[el] ?? 0) + n;
  }
  const own = main.pet && pets[main.pet], profile = main.pet && builds?.pets[main.pet];
  const partner = own ? petTechniqueCasts(own, profile || undefined, main.petBuild?.level)[0] : undefined;
  const explicit = requests.find(r => r.member === mainIndex);
  const payment = explicit?.payment ?? (main.pet && policy.petSpend !== false && policy.petFacts?.[main.pet]?.spendMarks !== false
    ? petPayment(petTechniques(pets[main.pet], main.petBuild?.level)[0], builds?.pets[main.pet], available) : undefined);
  const plans = supportPlans(available, [], payment);
  // 可执行的显式付款优先于自动留印策略；实际无法支付则保留本体并说明原因。
  if (explicit?.payment) plans.shift();
  // 付款没有撤销此前的获得事件。最后收到的印记即使已被前手花完，星临者仍可复制。
  const last = lastReceipt(undefined, gains);
  for (const plan of plans) {
    const paid = plan.petPaid;
    plan.lastMark = last;
    if (partner?.id) {
      const receipt = transact(available, paid ? { [paid.element]: paid.count } : {}, partner.produces, MARK_CAP, true);
      plan.opening = receipt.after;
      plan.lastMark = lastReceipt(last, receipt.gained);
      receipts.set(!!paid, [...allies, { member: mainIndex, skill: partner.id, receipt }]);
    } else if (allies.length) receipts.set(false, allies);
  }
  return { plans, priorSkills, gains, requests, receipts, shields };
}
