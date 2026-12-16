/** node node_modules/vite-node/vite-node.mjs scripts/bench-axis.ts */
import { performance } from 'node:perf_hooks';
import { resourceUsage } from 'node:process';
import { data, entries, heroes, read } from '../test/combat/fixtures/data';
import { corrected } from '../test/combat/fixtures/symphoria';
import { DEFAULT_TARGET, elementAdvantage } from '../src/logic/damage';
import { teamReplay } from '../src/combat/replayTeam';
import { compareObjective } from '../src/combat/optimizer/pairs';
import { preparationNotes } from '../src/combat/rules/preparation';
import { enemyDefense, enemyElements, type Enemy } from '../src/logic/loadout';
import { computeStats, emptyBuild } from '../src/logic/stats';
import { evaluateAxis } from '../src/logic/axis';
import { solveTeam } from '../src/logic/teamSolve';
import type { PetSkillsMap } from '../src/logic/team';

const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const enemy = read('enemies').find((e: Enemy) => e.id === '300032') as Enemy;
const target = { ...DEFAULT_TARGET, level: 60, defense: enemyDefense(enemy, 60),
  enemyCategory: enemy.category, enemyElements: enemyElements(enemy) };
const panel = computeStats(data, hero, { ...emptyBuild(), grade: 0, level: 100, favorability: 1 });
const petMap: PetSkillsMap = read('pet-skills');
const petBuildData = read('pet-builds');
const soulData = read('soulessence');
const sample = entries(corrected);
for (const axis of [sample.slice(0, 2), sample, Array(10).fill(sample).flat()]) {
  const start = performance.now();
  for (let i = 0; i < 100; i++) evaluateAxis(axis, panel.totals, 100, () => target, {}, { 风: 4, 木: 4 });
  console.log('100 次裸轴', axis.length, '行', Math.round(performance.now() - start), 'ms');
}
// node --expose-gc ... scripts/bench-axis.ts --memory：在大阶段边界测回收后的存活堆，不能用该模式比较耗时。
const memory = process.argv.includes('--memory');
if (memory && !globalThis.gc) throw Error('分段测量存活堆需要用 node --expose-gc 启动');
function sampleMemory(phase: string) {
  if (!memory) return;
  const before = process.memoryUsage().heapUsed;
  globalThis.gc?.();
  const { heapUsed, rss, external } = process.memoryUsage();
  const mib = (bytes: number) => Math.round(bytes / 1024 / 1024);
  console.log(phase, { beforeMiB: mib(before), heapMiB: mib(heapUsed), rssMiB: mib(rss), externalMiB: mib(external) });
}
async function benchmark(axis: typeof sample) {
  sampleMemory('开始');
  const start = performance.now();
  const component = axis[0].component;
  const out = await solveTeam({
    data, heroSkills: heroes, hero, mainIndex: 0, level: 100, grade: 0, onlyMatched: false,
    petMap, petBuildData, soulData,
    component, axis, axisEnemyElements: enemyElements(enemy), target,
    backend: 'cpu', passes: 2, beamWidth: 28, refinePets: 4,
    onProgress: memory ? sampleMemory : undefined,
  });
  const ms = Math.round(performance.now() - start), peakMiB = Math.round(resourceUsage().maxRSS / 1024);
  sampleMemory('返回结果后');
  const elements = enemyElements(enemy);
  const input = { data, heroSkills: heroes, hero, mainIndex: 0, axis, petMap, petBuildData, soulData, battle: { broken: false },
    targetFor: (el: string) => ({ ...target, advantage: elementAdvantage(el.split('/')[0], elements) }) };
  const replay = teamReplay(input);
  const winner = replay(out.team);
  const page = teamReplay(input, 'page');
  const displayed = page(out.team);
  for (const field of ['bonds', 'resources', 'supply', 'echo', 'energy', 'stagger', 'utility', 'healing', 'shields', 'petReports', 'shortfall'] as const) {
    const reference = JSON.stringify(winner[field]);
    if (reference !== JSON.stringify(out[field]) || reference !== JSON.stringify(displayed[field])) {
      throw Error(`首名 ${field} 明细在批量求解、页面与独立回放间不一致`);
    }
  }
  if (winner.resources.imbalance.length || winner.axisResult.rows.length !== 53 || winner.axisResult.rows.filter(r => r.derived === '绽放').length !== 6) {
    throw Error('修正轴首名印记收支或绽放次数异常');
  }
  // 原始配装、各有序队伍及页面推荐分别验证，不能只比第一名。
  const boards = [out.solutions, out.search.lineups, out.recommendations];
  const candidates = boards.flat();
  const expectedOrders = (data.heroes.length - 1) * (data.heroes.length - 2);
  if (out.search.orderedTeams !== expectedOrders || out.search.jointTrials !== 0) throw Error('正式目录角色排列覆盖异常或误入小池穷举');
  if (JSON.stringify(out.team) !== JSON.stringify(out.solutions[0]?.team)) throw Error('实际应用的整队与首名不一致');
  if (JSON.stringify(out.recommendations[0]) !== JSON.stringify(out.solutions[0])
    || new Set(out.recommendations.map(s => JSON.stringify(s.team.map(m => [m.heroId, m.pet && petMap[m.pet].name])))).size !== 50) {
    throw Error('页面推荐首名与实际配装不一致或重复展示同一角色与奇波组合');
  }
  for (const board of boards) {
    if (board.length !== 50 || board[0].score !== out.score || board.some((row, i) => i && compareObjective(row, board[i - 1]) > 0)) {
      throw Error('正式轴候选榜缺行、逆序或首名得分不符');
    }
  }
  if (new Set(out.solutions.map(s => JSON.stringify(s.team))).size !== 50
    || new Set(out.search.lineups.map(s => s.team.map(m => m.heroId).join('|'))).size !== 50) throw Error('正式轴出现重复配装或重复有序队伍');
  for (const [i, record] of candidates.entries()) {
    const actual = replay(record.team);
    const shown = page(record.team);
    if (actual.resources.imbalance.length || JSON.stringify(shown.resources) !== JSON.stringify(actual.resources)
      || shown.score !== actual.score || shown.coverage !== actual.coverage || JSON.stringify(shown.blockedRows) !== JSON.stringify(actual.blockedRows)) {
      throw Error(`第 ${i + 1} 条页面分支与独立回放的实付、缺口或伤害不符`);
    }
    if (actual.score !== record.score || actual.coverage !== record.coverage
      || JSON.stringify(actual.blockedRows) !== JSON.stringify(record.blockedRows)) {
      throw Error(`第 ${i + 1} 条复算不符：${actual.score}/${actual.coverage}，求解 ${record.score}/${record.coverage}`);
    }
  }
  const scenarios = [false, true].flatMap(alternate => [0, 3].flatMap(chases => [0, 4].map(pickups => ({ alternate, pickups, chases }))))
    .map(preparation => {
      const { score, coverage, ctx, opening } = teamReplay({ ...input, preparation })(out.team);
      return { ...preparation, score, coverage, opening, paid: ctx.support?.payments };
    });
  // 莉莉与寒悠悠星决只明示上限；对已入榜的每个有序队伍重选支付路线，不冒充全池重新搜索。
  const sensitivity = [0, 1, 2, 3].map(ultimateMarks => {
    const check = teamReplay({ ...input, preparation: { ultimateMarks } });
    const actual = check(out.team);
    const best = out.search.lineups.map(record => ({ team: record.team.map(m => m.heroId), result: check(record.team) }))
      .sort((a, b) => compareObjective(b.result, a.result))[0];
    return { ultimateMarks, score: actual.score, coverage: actual.coverage, opening: actual.opening, paid: actual.ctx.support?.payments,
      bestTeam: best.team, bestScore: best.result.score, bestCoverage: best.result.coverage };
  });
  console.log(JSON.stringify({
    axis: 'corrected', ms, peakMiB, evaluated: out.evaluated, replays: candidates.length, sensitivity,
    plan: preparationNotes(winner.ctx.support!), echo: out.echo, energy: out.energy && { ...out.energy,
      configured: { ...out.energy.configured, entries: out.energy.configured.entries.length } }, scenarios,
    score: out.score, hero: out.heroScore, pet: out.petScore, coverage: out.coverage,
    candidates: out.solutions.length, teams: new Set(out.solutions.map(x => x.team.map(m => m.heroId).join())).size,
    team: out.team.map(m => [m.heroId, m.pet, m.soul?.id]), bonds: out.bonds,
    search: { ...out.search, lineups: out.search.lineups.slice(0, 5).map(x => [x.team.map(m => m.heroId), x.coverage, x.score]) },
    factors: out.team.map(m => [m.petBuild?.innate, m.petBuild?.shinyFactor, m.petBuild?.learned]),
  }));
}
await benchmark(sample);
