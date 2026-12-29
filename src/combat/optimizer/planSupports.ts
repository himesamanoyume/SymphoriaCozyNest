import { selectedSkillLevel } from '../../logic/loadout';
import type { PetBuildData } from '../../logic/petBuild';
import { priorTechnique } from '../rules/petOpening';
import { petPhase } from '../engine/petPhase';
import { petAilmentIds } from '../rules/petSecondary';
import type { AxisEntry } from '../../logic/axis';
import { equippedSets } from '../rules/equipment';
import { bindSupportTiming, mightRoutes } from '../rules/supportFacts';
import { soulProfessionMatches } from '../../logic/soulessence';
import { ledgerForPlan, ledgerKey } from '../engine/axisFacts';
import { inheritedCoffin } from '../rules/supportCoffin';
import { inheritedWill } from '../rules/will';
import { inheritedCombo } from '../rules/maple';
import { directSupportChoice } from '../rules/paymentWindow';
import { gradedCasts } from '../rules/support';
import { extendSupport, reserveForMain, type SupportPlan } from './supportPlan';
import { radianceWindows } from './radiance';
import { bondWindows, igniteWindows, rubyFollow, windowEffects, windowPlans } from './supportWindows';
import { actionRoutes, preparation, type PreparationPolicy } from '../rules/preparation';
import { supportCasts, type PetSkillsMap } from '../../logic/team';
import type { HeroSkillSelections, TeamHeroSkills, TeamMemberState, TeamSolveInput } from '../contracts';

/** 为同一条主控轴生成可行的共享库存分支。装备搜索期间复用，不缓存伤害或面板。 */
export function planSupports(axis: AxisEntry[], mainIndex: number, heroSkills: TeamHeroSkills, petMap: PetSkillsMap,
  builds?: PetBuildData, levels: HeroSkillSelections = {}, policy: PreparationPolicy = {},
  catalog?: Pick<TeamSolveInput, 'data' | 'soulData'>) {
  const cache = new Map<string, SupportPlan[]>();
  // 角色准备不依赖所带奇波，只有实际付款和到账分支依赖库存。每个档位和站位仅编译一次。
  const routesByActor = new Map<string, { index: number; routes: ReturnType<typeof actionRoutes>;
    windows?: ReturnType<typeof radianceWindows>; burst: boolean }>();
  // 切换奇波会生成新的支援分支和步骤树。按实际分支数限制存活量，不删减本轮评估。
  let retained = 0;
  const coverage = new Map<string, number>();
  const timed = axis.some(e => e.delayMs !== undefined);
  return (team: TeamMemberState[]) => {
    const main = team[mainIndex];
    const effects = team.map((m, i) => {
      if (!catalog || policy.alternate === false || i === mainIndex || !['109001', '101010', '103002', '101008', '108001', '109002'].includes(m.heroId)) return;
      const profession = catalog.data.heroes.find(h => h.id === m.heroId)?.profession;
      if (profession !== (m.heroId === '101008' || m.heroId === '109002' ? '1' : '3')) return;
      return windowEffects(m, equippedSets(catalog.data, m), profession, catalog.soulData);
    });
    const might = policy.alternate === false ? -1 : team.findIndex((m, i) => {
      if (i === mainIndex || m.heroId !== '111001' || !m.soul) return false;
      const item = catalog?.soulData?.items[m.soul.id];
      return item?.skill?.id === '1900190' && soulProfessionMatches(item, '破坏');
    });
    const key = team.map((m, i) => {
      const e = effects[i];
      return `${m.heroId}:${m.grade}:${m.level}:${m.pet}:${m.petBuild?.level??''}` + (i === might ? ':might' : '') + (e ? `:${+e.basic}:${+e.spend}` : '');
    }).join('|');
    const known = cache.get(key);
    if (known) return known;
    const { plans: openingPlans, gains: allies, requests, priorSkills, receipts, shields } = petPhase(team, mainIndex, petMap, builds, policy);
    const actors = team.flatMap((member, index) => {
      if (!member.heroId || index === mainIndex) return [];
      const actorKey = `${index}:${member.heroId}:${member.grade}:${index === might}`;
      const cached = routesByActor.get(actorKey);
      if (cached) return [cached];
      const skills = heroSkills[member.heroId]?.skills ?? [], selected = levels[member.heroId];
      const chase = skills.find(s => s.id === '11100101');
      const prepare = preparation(index, member.grade, policy, chase && selectedSkillLevel(chase, selected)?.description || '');
      const casts = gradedCasts(supportCasts(skills, selected), member.grade);
      const actions = casts.flatMap(cast => {
        const id = cast.id ?? '';
        // 璐璐卡的冰印记在召唤物降临时才获得。卡塔露的星鸣在星决护盾之前，不预支护盾。
        const later = id === '10800213';
        return prepare(cast, {
          cast: { member: index, skill: id, charge: cast.charge }, gains: later ? {} : cast.produces, after: later ? cast.produces : undefined,
          choice: directSupportChoice(index, id, cast.kind, cast.text),
        });
      });
      const basic = skills.find(s => s.id === `${member.heroId}01`);
      const text = basic && selectedSkillLevel(basic, selected)?.description;
      const windows = policy.alternate === false || !text ? undefined
        : member.heroId === '108001' ? igniteWindows(actions, text)
        : member.heroId === '109001' ? radianceWindows(actions, casts, text)
        : member.heroId === '101010' ? bondWindows(actions, text, member.grade) : undefined;
      const burst = member.heroId === '103002' && policy.alternate !== false && !!text?.includes('每次强化普攻消耗1发弹药')
        && casts.some(c => c.id === '10300213' && c.text.includes('可派生强化普攻连段'));
      const routes = windows ? [] : actionRoutes(actions, policy, member.grade, text);
      const variants = { index, routes: bindSupportTiming(index === might && text ? mightRoutes(routes) : routes,
        member.heroId, policy.supportFacts?.[member.heroId]), windows, burst };
      routesByActor.set(actorKey, variants);
      return [variants];
    });
    // 先保留各条动作路线的顺序，再保留路线内原有的付款顺序；不重放前手或重复发放奇波印记。
    let groups = [openingPlans];
    for (const { index, routes, windows, burst } of actors) {
      // 仅移除不改变库存且没有可交接效果的可选重击。夏儿入场接普五、普六产水的路线必须保留。
      const selected = effects[index]?.basic === false && !windows
        ? routes.filter(route => !route.some(a => a.cast?.extension === 'balanceChain' || a.cast?.extension === 'summerSpear')) : routes;
      groups = windows ? groups.map(group => group.flatMap(p => windowPlans(p, windows, effects[index])))
        : groups.flatMap(group => selected.map(actions => extendSupport(group, actions)));
      // 一轮强化普攻无新印记收支；已审核且没有摧锋时，保留先到的不接招分支即可。
      if (burst && effects[index]?.basic !== false) groups = groups.map(group => rubyFollow(group, index, team[index].grade));
    }
    const branches = groups.flat();
    if (team.some(m => m.heroId === '102001')) for (const branch of branches) branch.will = inheritedWill(branch, team);
    if (policy.inheritCombo !== false && team.some(m => m.heroId === '199008' && m.grade >= 1)) {
      for (const branch of branches) branch.maple = inheritedCombo(branch, team);
    }
    if (timed && team.some((m, i) => i !== mainIndex && m.heroId === '101014')) {
      for (const branch of branches) branch.coffin = inheritedCoffin(branch, team);
    }
    const plans = reserveForMain(branches, (_, plan) => {
      const id = `${main.heroId}:${main.grade}:${ledgerKey(main.heroId, plan)}`;
      if (!coverage.has(id)) {
        coverage.set(id, ledgerForPlan(axis, main.heroId, main.grade, plan).coverage);
      }
      return coverage.get(id)!;
    });
    const prior = main.pet && priorTechnique(builds?.pets[main.pet]?.traits ?? [], allies, priorSkills);
    const supply = { mark: Object.values(allies).some(n => n > 0), thunder: allies['雷'] > 0, ailment: priorSkills.some(id => petAilmentIds.has(id)) };
    for (const plan of plans) {
      if (requests.length) plan.petRequests = requests;
      if (receipts.size) plan.petReceipts = receipts.get(!!plan.petPaid);
      if (shields.length) plan.petShields=shields;
      if (policy.leaveShield) plan.leaveShield = policy.leaveShield;
      if (policy.waitForHeal === false) plan.waitForHeal = false;
      if (prior) plan.petPrior = prior;
      if (main.pet && (supply.mark || supply.ailment)) plan.petSupply = supply;
    }
    // 按整组逐出，超预算的单队只占自己一组；下一件试穿仍能命中它的全部分支。
    while (cache.size && retained + plans.length > 1024) {
      const [oldest, group] = cache.entries().next().value!;
      retained -= group.length;
      cache.delete(oldest);
    }
    cache.set(key, plans);
    retained += plans.length;
    return plans;
  };
}
