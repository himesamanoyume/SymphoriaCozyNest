import { expect, test } from '@playwright/test';
import type { DamageRequest } from '../src/logic/damageBatch';

// 用浏览器实际创建着色器，关闭速度校准和抽样回退，避免测到 CPU 对 CPU。
for (const backend of ['webgl2', 'webgpu'] as const) {
  test(`${backend} 批量与逐段 CPU 对拍，破架势整批安全回退`, async ({ page }) => {
    await page.goto('/builds');
    const result = await page.evaluate(async backend => {
      const batchPath = '/src/logic/damageBatch.ts', damagePath = '/src/logic/damage.ts', probePath = '/src/logic/computeBackend.ts';
      const { DamageBatcher }: typeof import('../src/logic/damageBatch') = await import(batchPath);
      const { DEFAULT_TARGET, computeDamage }: typeof import('../src/logic/damage') = await import(damagePath);
      const { detectComputeBackend, detectedGpuAdapter }: typeof import('../src/logic/computeBackend') = await import(probePath);
      const status = await detectComputeBackend();
      const gl = new OffscreenCanvas(1, 1).getContext('webgl2');
      const renderer = gl?.getExtension('WEBGL_debug_renderer_info');
      const device = backend === 'webgl2' ? (renderer && gl?.getParameter(renderer.UNMASKED_RENDERER_WEBGL))
        : (detectedGpuAdapter() as { info?: { description?: string } } | null)?.info?.description;
      const available = backend === 'webgl2' ? !!gl?.getExtension('EXT_color_buffer_float') : status.backend === 'webgpu';
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      if (!available) return { skip: backend === 'webgl2' ? '缺少浮点画布' : status.webgpu };
      const batch = await DamageBatcher.create(backend, { calibrate: false, verify: false, minGpuPanels: 1 });
      try {
        const requests = Array.from({ length: 2049 }, (_, i): DamageRequest => ({
          component: { key: `${i}`, name: '对拍', label: '对拍', sourceText: '', basis: (['ATK', 'DEF', 'MAXHP'] as const)[i % 3],
            type: (['normal', 'overload', 'true', 'normal'] as const)[i % 4], element: i % 2 ? '木' : '风/木',
            category: i % 5 ? '重击' : '星决技', hits: i % 7 + 1, canCrit: i % 11 !== 0, ratio: [31.5, 40, 168, 10.5, 99.99][i % 5] },
          panel: { 1: 1000 + i / 3, 3: 700 + i, 5: 2345.75, 7: 5500 + i, 8: 16500 + i, 21: 1100, 29: 1120, 53: 1250,
            55: 1080, 107: 90, 127: 1500, 133: 250, '21:301':650, '21:303':1250, 229: 550 + i / 8, 231: 2700 + i,232: 200+i%113 },
          target: { ...DEFAULT_TARGET, level: 95, defense: i % 401, advantage: i % 5 - 2, receivedRestraintBp:-300, resistance: i%7 ? 130 : 12500, elementResistance: i%9 ? 511 : -12500 },
          heroLevel: 70 + i % 31,
          mods: { mitigationReduction:i%5?15:31.5,flatDefenseReduction: i % 5 === 0 ? 180 : 0, defenseReduction: i % 3 === 0 ? 20 : 0, vulnerability: 25, vulnerabilityElement: { 木: 10, 风: 6 }, resistanceReduction:i%3?{木:15,风:15}:undefined, overloadDamage: 18, overloadElement: { 木: 4 }, allElement: 25 },
        }));
        const cpu = (r: DamageRequest) => computeDamage(r.component, r.panel, r.heroLevel, r.target, r.mods).expected;
        // 1750 × (1 + 7.4%) = 1879.5；必须与逐段结果一起进位到 1880。
        requests[0] = { component: { ...requests[0].component, ratio: 100, canCrit: true }, panel: { 1: 1750, 7: 740, 8: 20000 },
          target: { ...DEFAULT_TARGET, defense: 0 }, heroLevel: 100, mods: {} };
        // 固定整数预期，避免仅验证两个实现互相一致。
        requests[4]={...requests[0],panel:{1:100,21:550}};
        requests[5]={...requests[0],panel:{1:1000,21:25}};
        requests[6]={...requests[0],panel:{1:100,21:320,7:10000,8:15000},target:{...requests[0].target,advantage:1}};
        requests[7]={...requests[0],panel:{1:8010,21:320,7:10000,8:15000},heroLevel:99,target:{...requests[0].target,level:100}};
        requests[8]={...requests[0],panel:{1:1000,232:800},target:{...requests[0].target,advantage:2,receivedRestraintBp:-300},mods:{vulnerability:20}};
        const panel={1:1000,21:1000,127:2000,'21:300':500,'21:301':800,'21:302':1200};
        [108003126,108003129,107002137].forEach((nativeElementId,i)=>{
          requests[9+i]={...requests[0],panel,component:{...requests[0].component,nativeElementId}};
        });
        const prism={1:1000,229:400,'229:38':600};
        [109002040,112002022].forEach((nativeElementId,i)=>{
          requests[12+i]={...requests[0],panel:prism,component:{...requests[0].component,element:'光',nativeElementId}};
        });
        [[950,700,1],[1125,5640,3],[1001,2500,4],[950,700,2]].forEach(([atk,bp,hits],i)=>{
          requests[14+i]={...requests[0],component:{...requests[0].component,hits},panel:{1:atk,7:bp,8:20000}};
        });
        requests[18]={...requests[0],panel:{1:10000,7:2500.25,8:20000}};
        requests[19]={...requests[0],panel:{1:10000,231:0.01},component:{...requests[0].component,type:'overload'}};
        const values = await batch.evaluate(requests);
        const mismatches = values.flatMap((value, index) => value === cpu(requests[index]) ? [] : [{ index, value, cpu: cpu(requests[index]) }]);
        const broken = requests.slice(0, 4).map(r => ({ ...r, target: { ...r.target, broken: true }, mods: { ...r.mods, breakDamage: 20, breakNonOverload: 40 } }));
        const safe = await batch.evaluate(broken);
        return { device, report: batch.report(), mismatches: mismatches.slice(0, 5), count: values.length, safe, expected: broken.map(cpu),edges:values.slice(4,20) };
      } finally { batch.dispose(); }
    }, backend);
    test.skip(!!result.skip, result.skip);
    console.log(backend, result.device, result.report?.gpuPanels, result.report?.fallbacks);
    expect(result.report?.backend).toBe(backend);
    expect(result.count).toBe(2049);
    expect(result.report?.gpuPanels).toBe(2049);
    expect(result.mismatches).toEqual([]);
    expect(result.edges).toEqual([105,1003,193,11903,1860,1180,1100,1270,1150,1100,1017,5280,5004,2034,12501,10001]);
    expect(result.report?.cpuPanels).toBe(4);
    expect(result.safe).toEqual(result.expected);
  });
}
