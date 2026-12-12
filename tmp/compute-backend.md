# 求解算力后端：WebGPU / WebGL2 / CPU（客户端）

> 版本保持 `1.0.7`，未提交。所有算力都在浏览器里，没有服务器参与。

## 一句话结论

搜索的控制流（beam / 贪心 / 穷举）仍在 JS，**只把「同一套伤害公式 × 一大批面板」这一段搬上 GPU**。
GPU 结果与 JS 逐位一致（2048 组对拍 0 差异，整局求解同队同分）。
本机无头 Chromium 没有 WebGPU（`requestAdapter()` → null），WebGL2 走的是 SwiftShader 软件光栅化，
实测比「无分配 CPU 批量」慢 6～10 倍，于是运行时校准自动把本局降回 CPU；
在真实显卡的 Chrome 上同一套代码会走 WebGPU/WebGL2（用 `backend` 覆盖可强制验证）。

## 架构

```
Builds.tsx ──solveTeamInWorker──► solver.worker.ts ──solveTeam──► teamSolve.ts
                                        │                          │
                                        │  backend 消息             ├─ collectTeamContext / computeStats（CPU，必须）
                                        ▼                          └─ evalMany(trials)
                              solveWorker.ts                            │  plans = trials.map(prepareEval)
                              window.__computeBackend = …               ▼
                                                                  DamageBatcher.evaluate(requests)
                                                                   ├─ < 阈值 或 校准未通过 → expectedDamageCpu（无分配 f64）
                                                                   ├─ WebGPU：WGSL compute shader（vec4 参数 → vec2 结果）
                                                                   └─ WebGL2：GLSL ES 3.0 片元着色器（RGBA32F 纹理 → readPixels）
```

新增：

| 文件 | 作用 |
| --- | --- |
| `src/logic/computeBackend.ts` | 后端探测（WebGPU → WebGL2 → CPU）、结论发布（`window.__computeBackend`）、回退记录 |
| `src/logic/damageBatch.ts` | 批量伤害求值：CPU 批量 / WebGPU 运行器 / WebGL2 运行器 / `DamageBatcher`（阈值、校准、抽样对拍、统计） |
| `test/computeBackend.test.ts` | 后端选择、CPU 批量与 `computeDamage` 对拍、降级路径、GPU 对拍（无 GPU 时 skip） |
| `scripts/bench-compute.mjs` | 浏览器里跑「逐条 vs CPU 批量 vs GPU 批量」+ 整局求解 CPU/auto/强制 GPU 对比 |

修改：`src/logic/damage.ts`（抽出 `damageScalars` 作为唯一公式来源，导出 `basisValue`/`roundHalfUp`）、
`src/logic/teamSolve.ts`（`solveTeam` 改为 async，所有候选评估走 `evalMany` 批量）、
`src/logic/axis.ts`（`evaluateAxis` 新增可选 `damageOf` 参数，允许传入批内已算好的每段伤害）、
`src/logic/solveWorker.ts` / `src/logic/solver.worker.ts`（backend 消息、`window.__computeBackend`）、
`scripts/test-team.mjs` / `scripts/audit.mjs`（`solveTeam` 已是 async，补 `await`）。

## 接线点（GPU 真正被用到的地方）

`teamSolve` 里每个「一次评估 = 一组面板 + 若干技能段」的地方都改成先攒批再求值：

1. `gearSearch`：`beam × 该部位候选数` 一批（应用里常见 300～3000 组/轮批次，最大 5760）。
2. `exactMainGear`：所有 4 件套组合一次性求值（求解里最大的单批）。
3. 队友候选（`角色 × 灵子`）、奇波候选（`空 + 全部奇波`）、主控灵子候选，各一批。
4. `refinePets`：每只奇波的首轮评估一批。
5. **输出轴**：每段一次伤害 → 一批；轴内的印记顺序记账仍在 JS（`evaluateAxis` 只接收伤害值）。

刻意**没有**批量化：`exactMainGear` 的逐部位局部搜索。它是「一步一更新」的爬山，基座会中途变化，
批量化会改变遍历基座 → 可能改变结果，所以保持逐条（`evalOne`）。

## 一致性怎么保证

- `computeDamage` 现在只是 `damageScalars()` + 组装 `breakdown`/`steps`；CPU 批量直接调 `damageScalars`，
  所以**根本不可能漂移**。基线对拍（HEAD 版 `computeDamage` vs 新版，随机 4000 组 × 4 种技能段/3 种目标/2 种乘区）：
  `expected / normal / critical / breakdown / steps` 全等，差异 0 组。
- GPU 只算「取整前的单段伤害」`dmg`（f32），取整、暴击、期望（`normal → round → ×hits → expected`）仍在 JS 侧按原顺序收尾。
- f32 在取整边界（x.5）可能翻 1：着色器同时输出「近边界标记」`|frac−0.5| < max(1e-3, |v|·4e-6)`（伤害与暴击段各判一次），
  被标记的面板交回 CPU 用 f64 重算。实测 2048 组对拍 **0 差异，最大相对误差 0**。
- 每批另抽样 5 项与 CPU 对拍，超差整批回退 CPU 并记原因；GPU 初始化/执行抛错同样降级（`fallbacks`）。
- GPU 不可用或校准未通过时，走的还是同一套 CPU 批量，**与改造前结果逐位相同**（`test-team.mjs`、`axis.test.ts`、29 条 e2e 全过）。

## 阈值与运行时校准

- `DEFAULT_MIN_GPU_PANELS = 1024`：小于它的批直接 CPU 批量。
- 第一次出现 ≥ 阈值的批时做一次校准：同一批分别跑 GPU 与 CPU 批量，**GPU 不快 15% 以上就永久改走 CPU 批量**
  （原因写进 `fallbacks`，例如 `webgl2.calibrate: GPU 8.3ms 慢于 CPU 批量 0.6ms`）。
- 报告里给全量证据：`TeamSolveOutput.compute = { backend, gpuBatches, gpuPanels, gpuMs, cpuBatches, cpuPanels,
  minGpuPanels, maxBatch, calibration, fallbacks, reason }`；求解摘要与控制台也打一行。

## 实测数据（本机：Windows + 无头 Chromium 149，WebGL2 = SwiftShader）

后端：`webgl2`（`navigator.gpu.requestAdapter()` 返回 null；WebGL2 有 `EXT_color_buffer_float`）。

单次评估的成本（真实数据：随机 5 件装备 × `computeStats`，107001 的技能段）：

| 项 | 数值 |
| --- | --- |
| `computeStats` | ≈ 67 µs/次（求解的绝对大头，CPU 必须做） |
| `computeDamage` 逐条 | ≈ 1.7 µs/次 |
| CPU 批量（无分配 f64） | ≈ 0.34 µs/组面板 |
| WebGL2/SwiftShader 批量 | ≈ 2.0 µs/组面板（含上传/读回，2048 组 4.2 ms） |

`node scripts/bench-compute.mjs`（2048 组面板 = 256 真实面板 × 8 个技能段）：

```
逐条 computeDamage   5.0 ms
CPU 批量             0.7 ms   （≈ 7×）
GPU 批量（强制）     4.2 ms   （SwiftShader；真实显卡上是另一个数量级）
GPU/CPU 对拍         0 项超差，最大相对误差 0
```

整局求解（输出轴 6 段 + 2 轮 + 逐只奇波复搜，beamWidth 24）：

```
CPU 强制         3.74 s / 4.21 s   cpuPanels 280,776  maxBatch 5,760
auto（校准）      3.85 s / 3.89 s   校准 1120 组：GPU 8.3 ms vs CPU 0.6 ms → 未采纳，改走 CPU
强制 webgl2       同队 ✓ 同分 ✓（48613）  26 批 / 86,034 组面板 / GPU 累计 56 ms
```

结论：本机（软件光栅化）GPU 反而慢，校准如实拒绝；CPU 批量把伤害那一段提速约 5～7 倍，
但伤害只占整局耗时的约 2%（`computeStats` 占大头），所以**整局耗时改善在噪声范围内**——
这一点如实报告，不把它包装成大幅加速。

## 如何在本机 Chrome 确认走了 WebGPU

1. `npm run dev`，用**带显卡的 Chrome**打开 `http://localhost:5173/builds`（无头/远程桌面可能只有 SwiftShader）。
2. `chrome://gpu` 里确认 `WebGPU: Hardware accelerated`；必要时开 `chrome://flags/#enable-unsafe-webgpu`。
3. F12 控制台执行 `await navigator.gpu.requestAdapter()`，应为非 null。
4. 点「搜索最优解」，控制台会打印：
   - `[算力后端] WebGPU · navigator.gpu.requestAdapter() 成功`
   - `[求解] 算力后端：WebGPU · GPU N 批 / M 组面板 / X ms · 校准 …`
5. 控制台再看 `window.__computeBackend`（应为 `"webgpu"`）与 `window.__computeBackendStatus`
   （含 `webgpu`/`webgl2` 探测细节、`fallbacks` 回退原因）。
6. 想量化就用 `node scripts/bench-compute.mjs`（它自带 Playwright；有 WebGPU 时会打印 `backend: webgpu` 与 GPU 耗时）。

## 验收

- `npm run typecheck` ✅
- `npm run lint` ✅
- `npm test` ✅ 60 项（59 passed + 1 skipped：无 GPU 的 GPU 对拍）
- `npm run build` ✅（`solver.worker-*.js` 56.9 kB）
- `npm run test:e2e` ✅ 29 passed
- `npm run test:team` / `npm run test:axis` / `npm run audit` ✅（`audit` 里 2 条既有的「未建模」提示与本次改动无关）
- 版本仍是 `1.0.7`，未提交。

## 已知限制

- 只加速「面板 × 技能段 → 期望伤害」；`computeStats`（属性汇总）仍在 CPU，它是整局耗时大头。
- WebGPU 需要安全上下文与可用适配器；无头/远程环境通常没有，会自动落到 WebGL2 或 CPU。
- WebGL2 路径依赖 `EXT_color_buffer_float`；缺失时判定为不可用（已探测）。
- 每批抽样对拍不是全量验证，真正的保证来自「近取整边界交回 CPU」+ CPU 批量与 `computeDamage` 同源。
