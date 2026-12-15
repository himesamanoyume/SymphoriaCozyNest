// node scripts/bench-compute.mjs [--batches-only]：Windows 使用独立的无头 Edge，不连接用户的日常浏览器。
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const tmp = resolve('tmp');
mkdirSync(tmp, { recursive: true });
process.env.TMP = process.env.TEMP = process.env.TMPDIR = tmp;
const channel = process.platform === 'win32' ? 'msedge' : 'chromium';
const port = 5176;
const server = await createServer({ server: { host: '127.0.0.1', port, strictPort: true, open: false, watch: null, hmr: false } });
let browser;
let stopping = false;
const stop = () => {
  stopping = true;
  process.exitCode = 1;
  // 关闭页面也会终止正在等待的 evaluate 和该页面创建的 Worker。finally 仍会等待浏览器和服务退出。
  void browser?.close().catch(console.error);
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const timeout = setTimeout(stop, 300_000);
try {
  await server.listen();
  if (stopping) throw Error('基准已取消');
  browser = await chromium.launch({ channel, headless: true, args: ['--disable-background-mode'] });
  if (stopping) throw Error('基准已取消');
  const page = await browser.newPage();
  page.on('pageerror', error => { console.error(error); process.exitCode = 1; });
  await page.goto(`http://127.0.0.1:${port}/builds`, { waitUntil: 'domcontentloaded' });
  console.log(channel, browser.version());
  const result = await page.evaluate(async batchesOnly => {
    const { corrected } = await import('/test/combat/fixtures/symphoria.ts');
    const { loadHeroSkills, loadLoadout, loadEnemies, enemyDefense, enemyElements } = await import('/src/logic/loadout.ts');
    const { loadHeroSegments } = await import('/src/logic/heroSegments.ts');
    const { compileSkills, resolveAxis } = await import('/src/combat/axisCompiler.ts');
    const { loadPetSkills } = await import('/src/logic/team.ts');
    const { loadPetBuildData } = await import('/src/logic/petBuild.ts');
    const { loadSoulessence } = await import('/src/logic/soulessence.ts');
    const { DEFAULT_TARGET } = await import('/src/logic/damage.ts');
    const { computeStats, emptyBuild } = await import('/src/logic/stats.ts');
    const { detectComputeBackend, detectedGpuAdapter } = await import('/src/logic/computeBackend.ts');
    const { DamageBatcher, expectedDamageCpu } = await import('/src/logic/damageBatch.ts');
    const { solveTeamInWorker } = await import('/src/logic/solveWorker.ts');
    const [data, heroSkills, bundle, enemies, petMap, petBuildData, soulData] = await Promise.all([
      loadLoadout(), loadHeroSkills(), loadHeroSegments(), loadEnemies(), loadPetSkills(), loadPetBuildData(), loadSoulessence(),
    ]);
    const hero = data.heroes.find(h => h.id === corrected.heroId);
    const enemy = enemies.find(e => e.id === '300032');
    const target = { ...DEFAULT_TARGET, level: 60, defense: enemyDefense(enemy, 60), enemyCategory: enemy.category, enemyElements: enemyElements(enemy) };
    const { axisEntries: axis } = resolveAxis(corrected.segments, compileSkills(hero.id, heroSkills[hero.id], {}, bundle, 0));
    if (!bundle || axis.length !== 47) throw Error('未能装载修正版输出轴');
    const detected = await detectComputeBackend();
    const adapter = detectedGpuAdapter()?.info;
    const backend = detected.backend;
    const results = { backend, vendor: adapter?.vendor, architecture: adapter?.architecture, batches: [], solves: [] };
    const totals = computeStats(data, hero, { ...emptyBuild(), favorability: 1 }).totals;
    const panels = Array.from({ length: 512 }, (_, i) => ({ ...totals, 1: 1000 + i * 3.75, 7: 3500 + i, 8: 18100 + i, 229: 400 + i / 2 }));
    const requests = Array.from({ length: 32768 }, (_, i) => ({ component: axis[i % axis.length].component,
      panel: panels[Math.floor(i / axis.length) % panels.length], heroLevel: 100, target, mods: { vulnerability: 15, overloadDamage: 18 } }));
    const median = times => +times.sort((a, b) => a - b)[Math.floor(times.length / 2)].toFixed(2);
    if (backend !== 'cpu') {
      const batch = await DamageBatcher.create(backend, { calibrate: false, minGpuPanels: 1 });
      try {
        for (const count of [1431, 4096, 16384, 32768, 2049]) {
          const sample = requests.slice(0, count), cpu = [], gpu = [];
          for (let i = 0; i < 6; i++) {
            const start = performance.now();
            const values = await batch.evaluate(sample);
            const middle = performance.now();
            const expected = expectedDamageCpu(sample);
            const end = performance.now();
            if (!batch.usesGpu || values.some((v, j) => v !== expected[j])) throw Error(`批量对拍失败 ${count}: ${batch.summary()}`);
            if (i) { cpu.push(end - middle); gpu.push(middle - start); }
          }
          results.batches.push({ count, cpuMs: median(cpu), gpuMs: median(gpu) });
        }
      } finally { batch.dispose(); }
    }
    if (batchesOnly) return results;
    let baseline;
    for (const mode of backend === 'cpu' ? ['cpu'] : ['cpu', 'auto', backend]) {
      const start = performance.now();
      const run = solveTeamInWorker({ data, petMap, heroSkills, hero, petBuildData, soulData, axis, axisEnemyElements: enemyElements(enemy),
        mainIndex: 0, component: axis[0].component, target, onlyMatched: false, level: 100, grade: 0, passes: 2, beamWidth: 28, refinePets: 4,
        backend: mode, gpuCalibrate: mode === 'auto' });
      const timer = setTimeout(run.cancel, 115_000);
      try {
        const out = await run.promise;
        const ms = Math.round(performance.now() - start);
        const board = JSON.stringify([out.team, out.score, out.coverage, out.evaluated, out.solutions, out.search.lineups, out.resources]);
        baseline ??= board;
        if (baseline !== board) throw Error(`${mode} 与 CPU 的队伍、得分、排名或资源账不同`);
        if (mode === backend && backend !== 'cpu' && (!out.compute.gpuPanels || out.compute.fallbacks.length)) throw Error(`没有完成硬件对拍：${out.compute.reason}`);
        results.solves.push({ mode, ms, score: out.score, evaluated: out.evaluated, reused: out.compute.reused, summary: out.compute.reason });
      } finally { clearTimeout(timer); run.cancel(); }
    }
    return results;
  }, process.argv.includes('--batches-only'));
  console.log(JSON.stringify(result, null, 2));
} finally {
  clearTimeout(timeout);
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
  try { await browser?.close(); } finally { await server.close(); }
}
