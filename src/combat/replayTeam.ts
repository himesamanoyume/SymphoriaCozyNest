import { axisFacts, mainLedger, withReceipts } from './engine/axisFacts';
import { energyReport } from './engine/energy';
import { echoReport } from './engine/echo';
import { utilityReport } from './engine/utility';
import { targetStagger } from './engine/targetStagger';
import { shieldReport } from './engine/shields';
import { partyPanels } from './engine/partyPanels';
import { petReports } from './engine/petReport';
import { healingReport } from './engine/healing';
import { mainSkillProgram } from './rules/mainSkills';
import { openingBonuses } from './rules/petOpening';
import { compareObjective } from './optimizer/pairs';
import type { TeamMemberState, TeamSolveInput } from './contracts';
import { collectTeamContext, searchContextCache } from './engine/teamContext';
import { planSupports } from './optimizer/planSupports';
import { evaluateAxis, type AxisEntry } from '../logic/axis';
import { mergeTeamMods, type TargetProfile } from '../logic/damage';
import { computeStats, type StatBundle } from '../logic/stats';
import { heroDamageElements } from '../logic/team';
import { evaluatePetTechnique } from '../logic/petOutput';
import type { LayerInput } from '../logic/layers';

export type ReplayInput = Pick<TeamSolveInput, 'data' | 'hero' | 'heroSkills' | 'petMap' | 'mainIndex' | 'petBuildData'
  | 'soulData' | 'skillSelections' | 'preparation'> & {
  axis: AxisEntry[];
  battle: LayerInput;
  targetFor: (element: string) => TargetProfile;
};

/** 页面、换装贡献与离线基准共用完整 CPU 回放。每个候选重选准备分支，不沿用别人的消费结果。 */
export function teamReplay(input: ReplayInput, mode: 'reference' | 'page' = 'reference') {
  const { data, hero, heroSkills, petMap, mainIndex, petBuildData, soulData, skillSelections = {}, axis, battle, targetFor } = input;
  // 没有输出轴时只展示常规准备路线，不凭空释放主控全套技能，也不替用户决定可选消费。
  const policy = axis.length ? input.preparation : { ...input.preparation, alternate: false, petSpend: false };
  const plans = planSupports(axis, mainIndex, heroSkills, petMap, petBuildData, skillSelections, policy, input);
  const mainLayers = { ...axisFacts(axis), eventAxis: true };
  const target = targetFor('无');
  const initial = { ...battle, broken: battle.broken ?? target.broken ?? false, breakable: target.canBreak === false ? false : battle.breakable };
  const elements = heroDamageElements(heroSkills[hero.id]);
  return (members: TeamMemberState[]) => {
    const main = members[mainIndex];
    const options = axis.length ? plans(members) : [plans(members)[0]];
    const skills = mainSkillProgram(hero, main.level, main.grade, heroSkills[main.heroId]?.skills ?? [], skillSelections[main.heroId]);
    const buffs = axis.length && main.pet ? openingBonuses(members, mainIndex, petBuildData, soulData) : undefined;
    const techniques = new Map<string, ReturnType<typeof evaluatePetTechnique>>();
    // 页面仅在本次固定配装内去重。先逐条结清支援实付与装备，再比较主控实际可观察的输入；
    // 同分保留第一份完整支援记录。离线参考逐条执行，不共享这里的缓存。
    const compact = mode === 'page' && options.length > 1;
    const ledgers = new Map<string, ReturnType<typeof mainLedger>>();
    const seen = new Set<string>();
    const damageElements = new Map([[hero.id, elements]]);
    const cache = compact ? searchContextCache() : undefined;
    const replay = (plan: typeof options[number], journal = false) => {
      const start = compact ? JSON.stringify([plan.opening, plan.lastMark, plan.will, plan.maple]) : '';
      let ledger = ledgers.get(start);
      if (!ledger) {
        ledger = mainLedger(axis, plan.opening, main.heroId, main.grade, plan.lastMark, plan.will, plan.maple);
        if (start && ledgers.size < 96) ledgers.set(start, ledger);
      }
      const facts = withReceipts(mainLayers, ledger);
      // 兼容旧调用方的返回结构，主控增益只从事件快照读取。
      const selfSkillBuffs = { bundles: [] as StatBundle[], mods: {} };
      const ctx = collectTeamContext(data, members, petMap, heroSkills, mainIndex, petBuildData, soulData, skillSelections, facts, battle, plan, damageElements, cache, policy?.petFacts);
      if (start && !journal) {
        const gear = ctx.preparedGear;
        const signature = JSON.stringify([start, plan?.petPaid, ctx.bundles.map(b => b.attributes), ctx.mods, gear?.key, gear?.shared?.level]);
        if (seen.has(signature)) return;
        seen.add(signature);
      }
      const key = plan?.petPaid?.skill ?? '';
      let technique = techniques.get(key);
      if (!technique) {
        technique = axis.length && main.pet
          ? evaluatePetTechnique(petBuildData, main.pet, petMap[main.pet], main.petBuild, targetFor, buffs && { ...buffs, facts: input.preparation?.petFacts?.[main.pet], payment: plan?.petPaid, prior: plan?.petPrior, supply: plan?.petSupply, debuffs: ctx.priorDebuffs })
          : { total: 0, parts: [] };
        techniques.set(key, technique);
      }
      const stats = computeStats(data, hero, { ...main, favorability: 1 }, ctx.bundles,
        soulData, elements, { ...battle, ...facts }, ctx.preparedGear);
      const teamMods = mergeTeamMods(ctx.mods, stats.selfMods);
      const opening = plan.opening;
      const axisResult = evaluateAxis(axis, stats.totals, main.level, targetFor, teamMods, opening, undefined,
        { stats, ledger, ...initial, skills, journal, petCast: !!main.pet });
      return { ctx, stats, teamMods, opening, axisResult, selfSkillBuffs, technique,
        score: axisResult.total + technique.total, coverage: axisResult.coverage, blockedRows: axisResult.blockedRows };
    };
    let chosen = options[0];
    let best = replay(chosen, options.length === 1)!;
    for (let i = 1; i < options.length; i++) {
      const trial = replay(options[i]);
      if (trial && compareObjective(trial, best) > 0) {
        best = trial;
        chosen = options[i];
      }
    }
    // 只为胜出分支收集触发明细，不把遍历过的每条路线日志保存在候选缓存中。
    if (options.length > 1) best = replay(chosen, true)!;
    const panels = partyPanels(input, members, best.stats);
    return { ...best, energy: energyReport(input, members, best.ctx.support, best.axisResult),
      petReports: petReports(input, members, best.ctx.support, best.axisResult.rows, targetFor('无')),
      echo: echoReport(input, panels, best.ctx.support, best.axisResult),
      stagger: targetStagger(input, members, best.ctx.support, best.axisResult, initial.breakable),
      utility: utilityReport(members, mainIndex, best.ctx.support, best.axisResult),
      shields: shieldReport(panels, best.ctx.support, best.axisResult),
      healing: healingReport(input, panels, best.ctx.support, best.axisResult) };
  };
}
