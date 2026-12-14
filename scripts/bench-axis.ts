/** node node_modules/vite-node/vite-node.mjs scripts/bench-axis.ts */
import { performance } from 'node:perf_hooks';
import { resourceUsage } from 'node:process';
import { data, entries, heroes, read } from '../test/combat/fixtures/data';
import { corrected, original } from '../test/combat/fixtures/symphoria';
import { DEFAULT_TARGET } from '../src/logic/damage';
import { enemyDefense, enemyElements, type Enemy } from '../src/logic/loadout';
import { computeStats, emptyBuild } from '../src/logic/stats';
import { evaluateAxis } from '../src/logic/axis';
import { solveTeam } from '../src/logic/teamSolve';
import type { PetSkillsMap } from '../src/logic/team';

const hero = data.heroes.find(h => h.id === corrected.heroId)!;
const enemy = read('enemies').find((e: Enemy) => e.id === '300032') as Enemy;
const target = { ...DEFAULT_TARGET, level: 60, defense: enemyDefense(enemy, 60) };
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
for (const share of [original, corrected]) {
  sampleMemory('开始');
  const start = performance.now();
  const axis = entries(share);
  const component = axis[0].component;
  const out = await solveTeam({
    data, heroSkills: heroes, hero, mainIndex: 0, level: 100, grade: 0, onlyMatched: false,
    petMap, petBuildData, soulData,
    component, axis, axisEnemyElements: enemyElements(enemy), target,
    backend: 'cpu', passes: 2, beamWidth: 28, refinePets: 4,
    onProgress: memory ? sampleMemory : undefined,
  });
  sampleMemory('返回结果后');
  console.log(JSON.stringify({
    axis: share === original ? 'original' : 'corrected', ms: Math.round(performance.now() - start),
    peakMiB: Math.round(resourceUsage().maxRSS / 1024), evaluated: out.evaluated,
    score: out.score, hero: out.heroScore, pet: out.petScore, coverage: out.coverage,
    candidates: out.solutions.length, teams: new Set(out.solutions.map(x => x.team.map(m => m.heroId).join())).size,
    team: out.team.map(m => [m.heroId, m.pet, m.soul?.id]),
    search: { ...out.search, lineups: out.search.lineups.slice(0, 5).map(x => [x.team.map(m => m.heroId), x.coverage, x.score]) },
    factors: out.team.map(m => [m.petBuild?.innate, m.petBuild?.shinyFactor, m.petBuild?.learned]),
  }));
}
