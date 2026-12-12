// 算力后端基准：在真实浏览器里跑「CPU 批量 vs WebGL2 批量」与整局求解对比。
// 用法：node scripts/bench-compute.mjs
// 说明：无头 Chromium 通常没有 WebGPU，但带 SWIFTSHADER 时有 WebGL2，
//       所以这里能真正跑到 GPU 路径；WebGPU 只能在本机带显卡的 Chrome 里验证。

import { createServer } from 'vite';
import { chromium } from '@playwright/test';

const PORT = 5176;
const server = await createServer({
  configFile: false,
  server: { host: '127.0.0.1', port: PORT, strictPort: true },
});
await server.listen();
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

try {
  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'domcontentloaded' });

  const result = await page.evaluate(async () => {
    const json = async (name) => (await fetch(`/data/${name}.json`)).json();
    const { normalizeHeroRoster, normalizeHeroSkills } = await import('/src/logic/loadout.ts');
    const { computeStats } = await import('/src/logic/stats.ts');
    const { computeDamage, DEFAULT_TARGET } = await import('/src/logic/damage.ts');
    const { parseSkill } = await import('/src/logic/skills.ts');
    const { buildOutputActions } = await import('/src/logic/outputObjective.ts');
    const { detectComputeBackend, backendStatus } = await import('/src/logic/computeBackend.ts');
    const { DamageBatcher, expectedDamageCpu } = await import('/src/logic/damageBatch.ts');
    const { solveTeam } = await import('/src/logic/teamSolve.ts');

    const data = normalizeHeroRoster(await json('loadout'));
    const heroSkills = normalizeHeroSkills(await json('hero-skills'));
    const petMap = await json('pet-skills');
    const hero = data.heroes.find((h) => h.id === '107001');
    const skill = heroSkills[hero.id].skills.find((s) => s.id === '10700101');
    const level = skill.levels.at(-1);
    const parsed = parseSkill({ id: skill.id, kind: skill.kind, title: skill.title }, level.description, level.level);
    const actions = buildOutputActions([parsed]);
    const components = actions.flatMap((a) => a.parts.flat());
    const target = { ...DEFAULT_TARGET, level: 60, defense: 720 };

    // 真实面板：随机 5 件装备 × computeStats（不是造假数据）
    let seed = 20261212;
    const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0xffffffff);
    const slots = [1, 2, 3, 4, 5].map((slot) => data.equipment.filter((e) => e.slot === slot));
    const panels = [];
    for (let i = 0; i < 256; i++) {
      const equipment = slots.map((list) => {
        const e = list[Math.floor(rand() * list.length)];
        return e ? { id: e.id, level: e.maxLevel, star: e.maxStar, quality: e.quality.at(-1)?.grade ?? 1 } : null;
      });
      panels.push(computeStats(data, hero, { level: 100, favorability: 1, grade: 6, equipment }).totals);
    }

    const requests = [];
    for (const panel of panels) for (const component of components) {
      requests.push({ component, panel, heroLevel: 100, target, mods: {} });
    }
    const count = requests.length;

    const detect = await detectComputeBackend();

    // 1) 朴素逐条 computeDamage
    const t0 = performance.now();
    let acc = 0;
    for (const r of requests) acc += computeDamage(r.component, r.panel, r.heroLevel, r.target, r.mods).expected;
    const naiveMs = performance.now() - t0;

    // 2) CPU 批量
    const t1 = performance.now();
    const cpu = expectedDamageCpu(requests);
    const cpuMs = performance.now() - t1;

    // 3) GPU 批量（真实后端，阈值 1）
    const gpu = { values: null, ms: null, report: null };
    let mismatch = 0;
    let maxRel = 0;
    if (detect.backend !== 'cpu') {
      // 强制 GPU、关掉校准，测的是 GPU 批量的真实吞吐
      const batcher = await DamageBatcher.create(detect.backend, { minGpuPanels: 1, calibrate: false, verify: true });
      await batcher.evaluate(requests.slice(0, 64)); // 预热（建流水线/纹理）
      const t2 = performance.now();
      gpu.values = await batcher.evaluate(requests);
      gpu.ms = performance.now() - t2;
      for (let i = 0; i < count; i++) {
        const rel = Math.abs(gpu.values[i] - cpu[i]) / Math.max(1, Math.abs(cpu[i]));
        if (rel > 1e-6) mismatch++;
        maxRel = Math.max(maxRel, rel);
      }
      gpu.report = batcher.report();
      batcher.dispose();
    }

    // 4) 整局求解：CPU vs 自动（GPU）
    const axis = parsed.damage.slice(0, 6).map((component) => ({
      component,
      consume: component.requiredMarks ?? {},
      produce: {},
    }));
    const solveInput = {
      data, petMap, heroSkills, hero, mainIndex: 0, component: parsed.damage[0], target,
      axis, refinePets: 2, onlyMatched: false, level: 100, grade: 6, beamWidth: 24, passes: 2,
    };
    const runSolve = async (backend) => {
      const started = performance.now();
      const out = await solveTeam({ ...solveInput, backend });
      return { ms: Math.round(performance.now() - started), out };
    };
    const cpuSolve1 = await runSolve('cpu');
    const cpuSolve2 = await runSolve('cpu');
    const gpuSolve1 = await runSolve('auto');
    const gpuSolve2 = await runSolve('auto');
    // 强制 GPU（关掉校准）跑一次整局，证明求解器确实把批送上了 GPU
    const forced = await solveTeam({ ...solveInput, backend: 'webgl2', gpuCalibrate: false, minGpuPanels: 1024 });
    const sameTeam = (a, b) => JSON.stringify(a.team) === JSON.stringify(b.team);
    const windowBackend = globalThis.window?.__computeBackend ?? null;

    return {
      backend: detect.backend,
      reason: detect.reason,
      webgpu: detect.webgpu,
      webgl2: detect.webgl2,
      panels: panels.length,
      components: components.length,
      count,
      acc: Math.round(acc),
      naiveMs: +naiveMs.toFixed(2),
      cpuMs: +cpuMs.toFixed(2),
      gpuMs: gpu.ms === null ? null : +gpu.ms.toFixed(2),
      gpuReport: gpu.report,
      mismatch,
      maxRel,
      solves: {
        cpuMs: [cpuSolve1.ms, cpuSolve2.ms],
        autoMs: [gpuSolve1.ms, gpuSolve2.ms],
        sameTeam: sameTeam(cpuSolve1.out, gpuSolve1.out),
        sameScore: cpuSolve1.out.score === gpuSolve1.out.score,
        score: cpuSolve1.out.score,
        autoScore: gpuSolve1.out.score,
        cpuCompute: cpuSolve1.out.compute,
        autoCompute: gpuSolve1.out.compute,
        forced: {
          sameTeam: sameTeam(cpuSolve1.out, forced),
          sameScore: cpuSolve1.out.score === forced.score,
          compute: forced.compute,
        },
      },
      windowBackend,
      status: backendStatus(),
    };
  });

  const ratio = (result.cpuMs / result.naiveMs).toFixed(2);
  console.log(JSON.stringify(result, null, 2));
  console.log('');
  console.log(`后端 ${result.backend}（${result.reason}）`);
  console.log(`批量 ${result.count} 组面板：逐条 ${result.naiveMs} ms → CPU 批量 ${result.cpuMs} ms（${ratio}×）` +
    (result.gpuMs === null ? ' · GPU 不可用' : ` → GPU 批量 ${result.gpuMs} ms`));
  if (result.gpuMs !== null) {
    console.log(`GPU/CPU 对拍：${result.mismatch} 项超差（>1e-6），最大相对误差 ${result.maxRel.toExponential(2)}` +
      ` · 本批 GPU ${result.gpuReport.gpuPanels} 组 / ${result.gpuReport.gpuMs} ms`);
  }
  console.log(`整局求解：CPU ${result.solves.cpuMs.join('/')} ms · auto ${result.solves.autoMs.join('/')} ms` +
    ` · 同队 ${result.solves.sameTeam} · 同分 ${result.solves.sameScore}（${result.solves.score}）`);
  console.log(`window.__computeBackend = ${result.windowBackend}`);
  if (errors.length) {
    console.error('页面错误：', errors);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  await server.close();
}
