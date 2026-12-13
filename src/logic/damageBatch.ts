// 批量伤害评估：同一套公式 × 大量面板，CPU 批量 / WebGPU / WebGL2 三种实现。
//
// 为什么只加速这一层：求解的搜索是控制流（beam / 贪心 / 穷举），没法搬到 GPU；
// 但每次候选评估最终都会落到「一组面板 totals + 一个技能段 → 期望伤害」，
// 这是纯算术、天然可批量。控制流仍在 JS，只是把一批 computeDamage 换成一次批量求值。
//
// 一致性：CPU 批量直接复用 damage.ts 的 damageScalars（与 computeDamage 同一份代码）；
// GPU 只算「取整前的单段伤害」，取整/暴击/期望仍在 JS 侧按同样顺序收尾，
// 并对每批抽样与 CPU 对拍，超差就整批回退 CPU 并记下原因。

import {
  ATTR_IDS,
  CATEGORY_ATTR,
  ELEMENT_ATTR,
  basisValue,
  damageScalars,
  roundHalfUp,
  type TargetProfile,
  type TeamMods,
} from "./damage";
import type { DamageComponent } from "./skills";
import {
  BACKEND_LABEL,
  backendStatus,
  detectedGpuAdapter,
  noteBackendFallback,
  type BackendFallback,
  type ComputeBackend,
} from "./computeBackend";

export interface DamageRequest {
  component: DamageComponent;
  /** computeStats().totals */
  panel: Record<string, number>;
  heroLevel: number;
  target: TargetProfile;
  mods: TeamMods;
}

export interface DamageBatchReport {
  backend: ComputeBackend;
  /** 本批走 GPU / CPU 的面板数 */
  gpuBatches: number;
  gpuPanels: number;
  gpuMs: number;
  cpuBatches: number;
  cpuPanels: number;
  /** 低于这个批量一律走 CPU 批量（GPU 的固定开销摊不回来） */
  minGpuPanels: number;
  /** 本局见到的最大单批面板数（判断 GPU 到底有没有机会被用上） */
  maxBatch: number;
  /** 第一次跨阈值时 GPU 与 CPU 批量的实测对比；没跑过就是 null */
  calibration: { panels: number; gpuMs: number; cpuMs: number; accepted: boolean } | null;
  fallbacks: BackendFallback[];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** 暴击参数：与 computeDamage 一致（超限固定 2 倍、true 伤害不暴击）。 */
export function critInfo(component: DamageComponent, panel: Record<string, number>): { chance: number; mul: number } {
  if (component.type === "true" || !component.canCrit) return { chance: 0, mul: 1 };
  if (component.type === "overload") {
    return { chance: clamp01((panel[ATTR_IDS.overloadCritRate] || 0) / 1e4), mul: 2 };
  }
  return {
    chance: clamp01((panel[ATTR_IDS.critRate] || 0) / 1e4),
    mul: Math.max(1, (panel[ATTR_IDS.critDmg] || 0) / 1e4),
  };
}

/** 把「取整前的单段伤害」收尾成 computeDamage().expected。 */
export function expectedFromDmg(component: DamageComponent, panel: Record<string, number>, dmg: number): number {
  const hits = Math.max(1, component.hits);
  const { chance: critChance, mul: critMul } = critInfo(component, panel);
  const normal = roundHalfUp(dmg) * hits;
  const critical = roundHalfUp(dmg * critMul) * hits;
  return Math.round(normal * (1 - critChance) + critical * critChance);
}

/**
 * f32 与 f64 在取整边界上会分道扬镳：着色器算出的单段伤害若离 x.5 太近，
 * 就把它标出来、交回 CPU 用 f64 重算，保证取整后的整数与 computeDamage 完全一致。
 * 余量按相对量取（f32 误差随数值放大），实际被标记的面板占少数。
 */
function roundingMargin(v: number): number {
  return Math.max(1e-3, Math.abs(v) * 4e-6);
}

export function nearRoundingBoundary(v: number): boolean {
  return Math.abs(v - Math.floor(v) - 0.5) < roundingMargin(v);
}

/* ---------------- 面板打包（CPU→GPU 的同一份参数） ---------------- */

export const PANEL_FLOATS = 16;

/** 着色器里的面板参数：4 个 vec4 */
export interface PackedPanel {
  base: number;
  ratio: number;
  penPct: number;
  penFlat: number;
  elemAttr: number;
  genericAttr: number;
  overload: number;
  S: number;
  targetDefense: number;
  elementOffset: number;
  genericOffset: number;
  levelSupp: number;
  advMul: number;
  mode: number;
  /** 暴击倍率（着色器用它判断暴击段的取整边界） */
  critMul: number;
}

/**
 * 只算着色器需要的量。与 damageScalars 的公式逐项对应（每项独立从面板取值，
 * 所以不会因为 CPU 侧临时量变化而漂移）。
 */
export function packPanel(req: DamageRequest): PackedPanel {
  const { component, panel, heroLevel, target, mods } = req;
  const base = basisValue(panel, component.basis);
  const elemAttrId = ELEMENT_ATTR[component.element.split("/")[0]] || ELEMENT_ATTR["无"];
  const catId = CATEGORY_ATTR[component.category];
  const catAttr = catId ? panel[catId] || 0 : 0;
  const elementName = component.element.split("/")[0];
  return {
    base,
    ratio: component.ratio,
    penPct: panel[ATTR_IDS.penPct] || 0,
    penFlat: panel[ATTR_IDS.penFlat] || 0,
    elemAttr: panel[elemAttrId] || 0,
    genericAttr: (panel[ATTR_IDS.damageBonus] || 0) + catAttr,
    overload: panel[ATTR_IDS.overload] || 0,
    S: 500 + 5 * heroLevel,
    targetDefense: target.defense,
    elementOffset: (mods.allElement || 0) / 100 - target.elementResistance / 1e4,
    genericOffset:
      (mods.damage || 0) / 100 +
      (component.type === "overload" ? (mods.overloadDamage || 0) / 100 : 0) +
      (component.type === "overload" ? (mods.overloadElement?.[elementName] || 0) / 100 : 0) -
      target.resistance / 1e4,
    levelSupp: target.suppression ? Math.pow(0.96, Math.max(0, target.level - heroLevel)) : 1,
    // 目标易伤折进 advMul：两者都是「目标侧乘区」，且 true 伤害两条路径都不乘，
    // 这样 CPU 批量与 GPU 着色器不用改布局就能保持一致。
    advMul: Math.max(0, 1 + 0.25 * target.advantage)
      * Math.max(0, 1 + ((mods.vulnerability || 0) + (mods.vulnerabilityElement?.[elementName] || 0)) / 100),
    mode: component.type === "overload" ? 1 : component.type === "true" ? 2 : 0,
    critMul: critInfo(component, panel).mul,
  };
}

function writePacked(p: PackedPanel, out: Float32Array, at: number): void {
  out[at] = p.base;
  out[at + 1] = p.ratio;
  out[at + 2] = p.penPct;
  out[at + 3] = p.penFlat;
  out[at + 4] = p.elemAttr;
  out[at + 5] = p.genericAttr;
  out[at + 6] = p.overload;
  out[at + 7] = p.S;
  out[at + 8] = p.targetDefense;
  out[at + 9] = p.elementOffset;
  out[at + 10] = p.genericOffset;
  out[at + 11] = p.levelSupp;
  out[at + 12] = p.advMul;
  out[at + 13] = p.mode;
  out[at + 14] = p.critMul;
  out[at + 15] = 0;
}

/* ---------------- CPU 批量 ---------------- */

/** 与 computeDamage 逐位一致的批量期望伤害。 */
export function expectedDamageCpu(requests: DamageRequest[]): number[] {
  const out = new Array<number>(requests.length);
  for (let i = 0; i < requests.length; i++) {
    const r = requests[i];
    out[i] = Math.round(damageScalars(r.component, r.panel, r.heroLevel, r.target, r.mods).expected);
  }
  return out;
}

/* ---------------- WebGPU ---------------- */

const WORKGROUP = 64;
/** 单次 dispatch 的面板上限（超过就分块，避免缓冲区过大） */
const GPU_CHUNK = 65536;

const PARAMS_BYTES = 16;
const PANEL_BYTES = PANEL_FLOATS * 4;

const WGSL = /* wgsl */ `
struct Params { count: u32, pad0: u32, pad1: u32, pad2: u32 };
@group(0) @binding(0) var<storage, read> panels: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> outv: array<vec2<f32>>;
@group(0) @binding(2) var<uniform> params: Params;

// 与 JS 的 roundingMargin 对齐：f32 误差随数值放大，取整边界上的面板交回 CPU 重算。
fn margin(v: f32) -> f32 { return max(1e-3, abs(v) * 4e-6); }
fn nearTie(v: f32) -> bool {
  return abs(v - floor(v) - 0.5) < margin(v);
}

@compute @workgroup_size(${WORKGROUP})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) { return; }
  let a = panels[i * 4u + 0u];   // base, ratio, penPct, penFlat
  let b = panels[i * 4u + 1u];   // elemAttr, genericAttr, overload, S
  let c = panels[i * 4u + 2u];   // targetDefense, elementOffset, genericOffset, levelSupp
  let d = panels[i * 4u + 3u];   // advMul, mode, critMul
  var v = a.x * a.y / 100.0;
  if (d.y > 1.5) {
    // true 伤害：不吃防御/属性/通用增伤，只吃常规强度
    v = max(0.0, v * (1.0 + b.z / 4000.0));
  } else {
    let penPct = clamp(a.z / 10000.0, 0.0, 1.0);
    let effDef = max(0.0, c.x - a.w) * (1.0 - penPct);
    let defenseMul = b.w / (b.w + effDef);
    let elementMul = max(0.0, 1.0 + b.x / 10000.0 + c.y);
    let genericMul = max(0.0, 1.0 + b.y / 10000.0 + c.z);
    v = v * defenseMul;
    v = v * elementMul;
    v = v * genericMul;
    if (d.y > 0.5) {
      v = v * max(1.0, 1.0 + b.z / 100.0);
    } else {
      v = v * (1.0 + b.z / 4000.0);
    }
    v = v * c.w;
    v = v * d.x;
    v = max(1.0, v);
  }
  var flag = 0.0;
  if (nearTie(v) || nearTie(v * d.z)) { flag = 1.0; }
  outv[i] = vec2<f32>(v, flag);
}
`;

const GPU_BUFFER_USAGE = {
  MAP_READ: 0x0001,
  COPY_DST: 0x0008,
  STORAGE: 0x0080,
  UNIFORM: 0x0040,
  COPY_SRC: 0x0004,
} as const;
const GPU_MAP_MODE_READ = 0x0001;

interface GpuBufferLike {
  destroy(): void;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
}

interface GpuDeviceLike {
  queue: { writeBuffer(buffer: GpuBufferLike, offset: number, data: ArrayBufferView): void; submit(list: unknown[]): void };
  createBuffer(desc: Record<string, unknown>): GpuBufferLike;
  createShaderModule(desc: { code: string }): unknown;
  createComputePipeline(desc: unknown): {
    getBindGroupLayout(index: number): unknown;
  };
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(p: unknown): void;
      setBindGroup(index: number, bg: unknown): void;
      dispatchWorkgroups(x: number): void;
      end(): void;
    };
    copyBufferToBuffer(src: GpuBufferLike, srcOffset: number, dst: GpuBufferLike, dstOffset: number, size: number): void;
    finish(): unknown;
  };
  destroy?(): void;
}

/** WebGPU 批处理：只负责「一批面板 → 一批取整前单段伤害」。 */
export class WebGpuBatchRunner {
  private device: GpuDeviceLike | null = null;
  private pipeline: { getBindGroupLayout(index: number): unknown } | null = null;
  private panelBuf: GpuBufferLike | null = null;
  private panelCapacity = 0;
  private dmgBuf: GpuBufferLike | null = null;
  private dmgCapacity = 0;
  private staging: GpuBufferLike | null = null;
  private paramsBuf: GpuBufferLike | null = null;

  async init(): Promise<void> {
    if (this.device) return;
    const adapter = detectedGpuAdapter();
    if (!adapter?.requestDevice) throw new Error("没有可用的 WebGPU adapter");
    const device = (await adapter.requestDevice()) as unknown as GpuDeviceLike;
    const module = device.createShaderModule({ code: WGSL });
    const pipeline = device.createComputePipeline({
      layout: "auto",
      compute: { module, entryPoint: "main" },
    });
    this.device = device;
    this.pipeline = pipeline;
    this.paramsBuf = device.createBuffer({
      size: PARAMS_BYTES,
      usage: GPU_BUFFER_USAGE.UNIFORM | GPU_BUFFER_USAGE.COPY_DST,
    });
  }

  private ensure(count: number): void {
    const device = this.device!;
    if (!this.panelBuf || this.panelCapacity < count) {
      this.panelBuf?.destroy();
      this.panelCapacity = Math.max(count, this.panelCapacity * 2, 1024);
      this.panelBuf = device.createBuffer({
        size: this.panelCapacity * PANEL_BYTES,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_DST,
      });
    }
    if (!this.dmgBuf || this.dmgCapacity < count) {
      this.dmgBuf?.destroy();
      this.staging?.destroy();
      this.dmgCapacity = Math.max(count, this.dmgCapacity * 2, 1024);
      // 每个面板 2 个 f32：取整前单段伤害 + 取整边界标记
      this.dmgBuf = device.createBuffer({
        size: this.dmgCapacity * 8,
        usage: GPU_BUFFER_USAGE.STORAGE | GPU_BUFFER_USAGE.COPY_SRC,
      });
      this.staging = device.createBuffer({
        size: this.dmgCapacity * 8,
        usage: GPU_BUFFER_USAGE.MAP_READ | GPU_BUFFER_USAGE.COPY_DST,
      });
    }
  }

  /** 返回交错存储的 [dmg, flag] × count（f32）。 */
  async run(requests: DamageRequest[]): Promise<Float32Array> {
    await this.init();
    const device = this.device!;
    const pipeline = this.pipeline!;
    const count = requests.length;
    this.ensure(count);

    const packed = new Float32Array(count * PANEL_FLOATS);
    for (let i = 0; i < count; i++) writePacked(packPanel(requests[i]), packed, i * PANEL_FLOATS);

    device.queue.writeBuffer(this.panelBuf!, 0, packed);
    device.queue.writeBuffer(this.paramsBuf!, 0, new Uint32Array([count, 0, 0, 0]));

    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.panelBuf } },
        { binding: 1, resource: { buffer: this.dmgBuf } },
        { binding: 2, resource: { buffer: this.paramsBuf } },
      ],
    });

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(count / WORKGROUP));
    pass.end();
    encoder.copyBufferToBuffer(this.dmgBuf!, 0, this.staging!, 0, count * 8);
    device.queue.submit([encoder.finish()]);

    await this.staging!.mapAsync(GPU_MAP_MODE_READ, 0, count * 8);
    const view = new Float32Array(this.staging!.getMappedRange(0, count * 8).slice(0));
    this.staging!.unmap();
    return view;
  }

  dispose(): void {
    this.panelBuf?.destroy();
    this.dmgBuf?.destroy();
    this.staging?.destroy();
    this.paramsBuf?.destroy();
    this.device?.destroy?.();
    this.device = null;
    this.pipeline = null;
    this.panelBuf = null;
    this.dmgBuf = null;
    this.staging = null;
    this.paramsBuf = null;
    this.panelCapacity = 0;
    this.dmgCapacity = 0;
  }

  /** 显存/设备信息，写进报告用。 */
  get ready(): boolean {
    return !!this.device;
  }
}

/* ---------------- WebGL2 ---------------- */

const GL_RGBA32F = 0x8814;
const GL_RGBA = 0x1908;
const GL_FLOAT = 0x1406;
const GL_TEXTURE_2D = 0x0de1;
const GL_TEXTURE_MIN_FILTER = 0x2801;
const GL_TEXTURE_MAG_FILTER = 0x2800;
const GL_TEXTURE_WRAP_S = 0x2802;
const GL_TEXTURE_WRAP_T = 0x2803;
const GL_NEAREST = 0x2600;
const GL_CLAMP_TO_EDGE = 0x812f;
const GL_FRAMEBUFFER = 0x8d40;
const GL_COLOR_ATTACHMENT0 = 0x8ce0;
const GL_FRAMEBUFFER_COMPLETE = 0x8cd5;
const GL_VERTEX_SHADER = 0x8b31;
const GL_FRAGMENT_SHADER = 0x8b30;
const GL_COMPILE_STATUS = 0x8b81;
const GL_LINK_STATUS = 0x8b82;
const GL_TRIANGLES = 0x0004;

const GL_VERTEX_SRC = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

/** 与 WGSL 完全同构的 GLSL 版本 */
const GL_FRAGMENT_SRC = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D planeA;
uniform sampler2D planeB;
uniform sampler2D planeC;
uniform sampler2D planeD;
uniform int texW;
uniform int count;
out vec4 outColor;

// 与 WGSL / JS 的 roundingMargin 对齐
float margin(float v) { return max(1e-3, abs(v) * 4e-6); }
bool nearTie(float v) { return abs(v - floor(v) - 0.5) < margin(v); }

void main() {
  ivec2 p = ivec2(int(gl_FragCoord.x), int(gl_FragCoord.y));
  int idx = p.y * texW + p.x;
  if (idx >= count) { outColor = vec4(0.0); return; }
  vec4 a = texelFetch(planeA, p, 0);   // base, ratio, penPct, penFlat
  vec4 b = texelFetch(planeB, p, 0);   // elemAttr, genericAttr, overload, S
  vec4 c = texelFetch(planeC, p, 0);   // targetDefense, elementOffset, genericOffset, levelSupp
  vec4 d = texelFetch(planeD, p, 0);   // advMul, mode, critMul
  float v = a.x * a.y / 100.0;
  if (d.y > 1.5) {
    v = max(0.0, v * (1.0 + b.z / 4000.0));
  } else {
    float penPct = clamp(a.z / 10000.0, 0.0, 1.0);
    float effDef = max(0.0, c.x - a.w) * (1.0 - penPct);
    float defenseMul = b.w / (b.w + effDef);
    float elementMul = max(0.0, 1.0 + b.x / 10000.0 + c.y);
    float genericMul = max(0.0, 1.0 + b.y / 10000.0 + c.z);
    v = v * defenseMul;
    v = v * elementMul;
    v = v * genericMul;
    if (d.y > 0.5) {
      v = v * max(1.0, 1.0 + b.z / 100.0);
    } else {
      v = v * (1.0 + b.z / 4000.0);
    }
    v = v * c.w;
    v = v * d.x;
    v = max(1.0, v);
  }
  float flag = 0.0;
  if (nearTie(v) || nearTie(v * d.z)) { flag = 1.0; }
  outColor = vec4(v, flag, 0.0, 0.0);
}
`;

interface GlProgramInfo {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

/** WebGL2 批处理：4 张 RGBA32F 参数纹理 → 一张 RGBA32F 结果纹理 → readPixels。 */
export class WebGl2BatchRunner {
  private gl: WebGL2RenderingContext | null = null;
  private info: GlProgramInfo | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private planes: WebGLTexture[] = [];
  private target: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private texW = 0;
  private texH = 0;

  init(): void {
    if (this.gl) return;
    const scope = globalThis as unknown as {
      OffscreenCanvas?: new (w: number, h: number) => { getContext(id: string, opts?: unknown): unknown };
      document?: { createElement(tag: string): { getContext(id: string, opts?: unknown): unknown } };
    };
    const canvas = scope.OffscreenCanvas
      ? new scope.OffscreenCanvas(1, 1)
      : scope.document?.createElement("canvas");
    const gl = canvas?.getContext("webgl2", { antialias: false, depth: false, alpha: false, preserveDrawingBuffer: true }) as
      | WebGL2RenderingContext
      | null
      | undefined;
    if (!gl) throw new Error("无法创建 WebGL2 上下文");
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("WebGL2 缺少 EXT_color_buffer_float");

    const program = this.compile(gl, GL_VERTEX_SRC, GL_FRAGMENT_SRC);
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of ["planeA", "planeB", "planeC", "planeD", "texW", "count"]) {
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    this.gl = gl;
    this.info = { program, uniforms };
    this.vao = gl.createVertexArray();
  }

  private compile(gl: WebGL2RenderingContext, vsSrc: string, fsSrc: string): WebGLProgram {
    const make = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) throw new Error("createShader 失败");
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, GL_COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh);
        gl.deleteShader(sh);
        throw new Error(`着色器编译失败：${log ?? ""}`);
      }
      return sh;
    };
    const vs = make(GL_VERTEX_SHADER, vsSrc);
    const fs = make(GL_FRAGMENT_SHADER, fsSrc);
    const program = gl.createProgram();
    if (!program) throw new Error("createProgram 失败");
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, GL_LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`着色器链接失败：${log ?? ""}`);
    }
    return program;
  }

  private makeTexture(w: number, h: number, data: Float32Array | null): WebGLTexture {
    const gl = this.gl!;
    const tex = gl.createTexture();
    if (!tex) throw new Error("createTexture 失败");
    gl.bindTexture(GL_TEXTURE_2D, tex);
    gl.texImage2D(GL_TEXTURE_2D, 0, GL_RGBA32F, w, h, 0, GL_RGBA, GL_FLOAT, data);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    gl.texParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    return tex;
  }

  private resize(count: number): void {
    const gl = this.gl!;
    const w = Math.min(Math.max(count, 1), 1024);
    const h = Math.max(1, Math.ceil(count / w));
    if (w === this.texW && h === this.texH && this.planes.length === 4) return;
    for (const t of this.planes) gl.deleteTexture(t);
    if (this.target) gl.deleteTexture(this.target);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    this.planes = [0, 1, 2, 3].map(() => this.makeTexture(w, h, null));
    this.target = this.makeTexture(w, h, null);
    const fbo = gl.createFramebuffer();
    if (!fbo) throw new Error("createFramebuffer 失败");
    gl.bindFramebuffer(GL_FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, this.target, 0);
    if (gl.checkFramebufferStatus(GL_FRAMEBUFFER) !== GL_FRAMEBUFFER_COMPLETE) {
      throw new Error("WebGL2 浮点帧缓冲不可用");
    }
    this.fbo = fbo;
    this.texW = w;
    this.texH = h;
  }

  /** 返回交错存储的 [dmg, flag] × count（f32）。 */
  run(requests: DamageRequest[]): Float32Array {
    this.init();
    const gl = this.gl!;
    const info = this.info!;
    const count = requests.length;
    this.resize(count);
    const { texW: w, texH: h } = this;

    const planes = [0, 1, 2, 3].map(() => new Float32Array(w * h * 4));
    const packed = new Float32Array(PANEL_FLOATS);
    for (let i = 0; i < count; i++) {
      writePacked(packPanel(requests[i]), packed, 0);
      const texel = i * 4;
      for (let plane = 0; plane < 4; plane++) {
        const dst = planes[plane];
        dst[texel] = packed[plane * 4];
        dst[texel + 1] = packed[plane * 4 + 1];
        dst[texel + 2] = packed[plane * 4 + 2];
        dst[texel + 3] = packed[plane * 4 + 3];
      }
    }
    for (let plane = 0; plane < 4; plane++) {
      gl.bindTexture(GL_TEXTURE_2D, this.planes[plane]);
      gl.texSubImage2D(GL_TEXTURE_2D, 0, 0, 0, w, h, GL_RGBA, GL_FLOAT, planes[plane]);
    }

    gl.bindFramebuffer(GL_FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(info.program);
    for (let plane = 0; plane < 4; plane++) {
      gl.activeTexture(0x84c0 + plane); // GL_TEXTURE0 + plane
      gl.bindTexture(GL_TEXTURE_2D, this.planes[plane]);
      gl.uniform1i(info.uniforms[["planeA", "planeB", "planeC", "planeD"][plane]], plane);
    }
    gl.uniform1i(info.uniforms.texW, w);
    gl.uniform1i(info.uniforms.count, count);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(GL_TRIANGLES, 0, 3);

    const raw = new Float32Array(w * h * 4);
    gl.readPixels(0, 0, w, h, GL_RGBA, GL_FLOAT, raw);
    const out = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      out[i * 2] = raw[i * 4];
      out[i * 2 + 1] = raw[i * 4 + 1];
    }
    return out;
  }

  dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    for (const t of this.planes) gl.deleteTexture(t);
    if (this.target) gl.deleteTexture(this.target);
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.info) gl.deleteProgram(this.info.program);
    if (this.vao) gl.deleteVertexArray(this.vao);
    this.planes = [];
    this.target = null;
    this.fbo = null;
    this.info = null;
    this.vao = null;
    this.gl = null;
    this.texW = 0;
    this.texH = 0;
  }
}

/* ---------------- 统一入口 ---------------- */

export interface DamageBatcherOptions {
  /** 强制后端（对拍/基准用）；默认按探测结果 */
  backend?: ComputeBackend | "auto";
  /** 低于这个批量一律走 CPU 批量 */
  minGpuPanels?: number;
  /** 每批抽样与 CPU 对拍（默认开） */
  verify?: boolean;
  /** 第一次跨阈值时实测 GPU 与 CPU 批量谁快；不快就永久走 CPU（默认开） */
  calibrate?: boolean;
}

/** 默认阈值：批量小于它时 GPU 的固定开销（建流水线、dispatch、读回）摊不回来。
 *  实测（见 tmp/compute-backend.md）：真正的门槛由首次跨阈值的 GPU/CPU 校准决定，
 *  这里只挡住明显太小的批。 */
export const DEFAULT_MIN_GPU_PANELS = 1024;

export class DamageBatcher {
  backend: ComputeBackend;
  private gpu: WebGpuBatchRunner | null = null;
  private gl2: WebGl2BatchRunner | null = null;
  private readonly minGpuPanels: number;
  private readonly verify: boolean;
  private readonly calibrate: boolean;
  private calibrated = false;
  private calibration: { panels: number; gpuMs: number; cpuMs: number; accepted: boolean } | null = null;
  private maxBatch = 0;
  private gpuBatches = 0;
  private gpuPanels = 0;
  private gpuMs = 0;
  private cpuBatches = 0;
  private cpuPanels = 0;

  private constructor(backend: ComputeBackend, opts: DamageBatcherOptions) {
    this.backend = backend;
    this.minGpuPanels = opts.minGpuPanels ?? DEFAULT_MIN_GPU_PANELS;
    this.verify = opts.verify ?? true;
    this.calibrate = opts.calibrate ?? true;
  }

  /**
   * 建一个批量求值器。GPU 初始化失败不会抛出：降级到 CPU 并记录原因。
   * `detected` 是探测结论（探测本身在调用方做，便于把结论先公布出去）。
   */
  static async create(
    detected: ComputeBackend,
    opts: DamageBatcherOptions = {},
  ): Promise<DamageBatcher> {
    const forced = opts.backend && opts.backend !== "auto" ? opts.backend : detected;
    const batcher = new DamageBatcher(forced, opts);
    if (forced === "webgpu") {
      try {
        batcher.gpu = new WebGpuBatchRunner();
        await batcher.gpu.init();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        noteBackendFallback("webgpu.init", reason);
        batcher.gpu = null;
        batcher.backend = "cpu";
      }
    } else if (forced === "webgl2") {
      try {
        batcher.gl2 = new WebGl2BatchRunner();
        batcher.gl2.init();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        noteBackendFallback("webgl2.init", reason);
        batcher.gl2 = null;
        batcher.backend = "cpu";
      }
    }
    return batcher;
  }

  get usesGpu(): boolean {
    return this.backend !== "cpu";
  }

  /** 阈值、校准未通过或 GPU 出错时一律走 CPU 批量。 */
  private async evaluateChunk(requests: DamageRequest[]): Promise<number[]> {
    if (requests.length > this.maxBatch) this.maxBatch = requests.length;
    // Break 增伤只在 JS 里算（着色器没有这条通道），命中时整批回退 CPU。
    const needsCpu = requests.some(
      (r) => r.target.broken === true && Boolean(r.mods.breakDamage || r.mods.breakNonOverload || r.panel["221"] || r.panel["234"]),
    );
    if (!this.usesGpu || requests.length < this.minGpuPanels || needsCpu) {
      this.cpuBatches += 1;
      this.cpuPanels += requests.length;
      return expectedDamageCpu(requests);
    }
    const started = performance.now();
    let raw: Float32Array | null;
    try {
      raw = this.backend === "webgpu" ? await this.gpu!.run(requests) : this.gl2!.run(requests);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      noteBackendFallback(`${this.backend}.run`, reason);
      raw = null;
    }
    const gpuElapsed = performance.now() - started;
    if (!raw) {
      this.backend = "cpu";
      this.cpuBatches += 1;
      this.cpuPanels += requests.length;
      return expectedDamageCpu(requests);
    }

    // 第一次跨过阈值时顺手校准：GPU 不比 CPU 批量快就永久改走 CPU 批量。
    if (!this.calibrate) this.calibrated = true;
    if (!this.calibrated) {
      this.calibrated = true;
      const cpuStarted = performance.now();
      const cpuValues = expectedDamageCpu(requests);
      const cpuElapsed = performance.now() - cpuStarted;
      this.calibration = { panels: requests.length, gpuMs: gpuElapsed, cpuMs: cpuElapsed, accepted: false };
      if (gpuElapsed > cpuElapsed * 0.85) {
        noteBackendFallback(`${this.backend}.calibrate`, `GPU ${gpuElapsed.toFixed(1)}ms 慢于 CPU 批量 ${cpuElapsed.toFixed(1)}ms`);
        this.backend = "cpu";
        this.cpuBatches += 1;
        this.cpuPanels += requests.length;
        return cpuValues;
      }
      this.calibration.accepted = true;
      // 校准批的 CPU 结果正好用于对拍
      const out = this.assemble(requests, raw);
      if (!this.sameValues(out, cpuValues)) {
        noteBackendFallback(`${this.backend}.calibrate`, "校准批 GPU/CPU 结果不一致");
        this.backend = "cpu";
        this.cpuBatches += 1;
        this.cpuPanels += requests.length;
        return cpuValues;
      }
      this.gpuBatches += 1;
      this.gpuPanels += requests.length;
      this.gpuMs += gpuElapsed;
      return out;
    }

    const out = this.assemble(requests, raw);

    // 抽样对拍：兜底检查（取整边界已由近边界标记交给 CPU 重算）。
    if (this.verify) {
      const samples = new Set<number>([0, requests.length >> 1, requests.length - 1]);
      for (let k = 1; k <= 2; k++) samples.add((k * 7919) % requests.length);
      let bad = -1;
      for (const i of samples) {
        const r = requests[i];
        const cpu = Math.round(damageScalars(r.component, r.panel, r.heroLevel, r.target, r.mods).expected);
        if (Math.abs(out[i] - cpu) / Math.max(1, Math.abs(cpu)) > 1e-6) {
          bad = i;
          break;
        }
      }
      if (bad >= 0) {
        noteBackendFallback(`${this.backend}.verify`, `抽样 #${bad} 与 CPU 超差`);
        this.cpuBatches += 1;
        this.cpuPanels += requests.length;
        return expectedDamageCpu(requests);
      }
    }

    this.gpuBatches += 1;
    this.gpuPanels += requests.length;
    this.gpuMs += gpuElapsed;
    return out;
  }

  /** [dmg, flag] → 期望伤害；近取整边界的面板用 f64 重算，保证整数一致。 */
  private assemble(requests: DamageRequest[], raw: Float32Array): number[] {
    const out = new Array<number>(requests.length);
    for (let i = 0; i < requests.length; i++) {
      const r = requests[i];
      const dmg = raw[i * 2];
      const flag = raw[i * 2 + 1];
      // 双保险：着色器已标记近边界，JS 侧再判一次（阈值不同实现也能兜住）。
      out[i] = flag > 0.5 || nearRoundingBoundary(dmg)
        ? Math.round(damageScalars(r.component, r.panel, r.heroLevel, r.target, r.mods).expected)
        : expectedFromDmg(r.component, r.panel, dmg);
    }
    return out;
  }

  private sameValues(a: number[], b: number[]): boolean {
    for (let i = 0; i < a.length; i++) {
      if (Math.abs(a[i] - b[i]) / Math.max(1, Math.abs(b[i])) > 1e-6) return false;
    }
    return true;
  }

  /** 批量期望伤害：与逐条 computeDamage(...).expected 一致。 */
  async evaluate(requests: DamageRequest[]): Promise<number[]> {
    if (!requests.length) return [];
    const out: number[] = [];
    for (let i = 0; i < requests.length; i += GPU_CHUNK) {
      const chunk = requests.slice(i, i + GPU_CHUNK);
      const values = await this.evaluateChunk(chunk);
      for (const v of values) out.push(v);
    }
    return out;
  }

  report(): DamageBatchReport {
    return {
      backend: this.backend,
      gpuBatches: this.gpuBatches,
      gpuPanels: this.gpuPanels,
      gpuMs: Math.round(this.gpuMs * 100) / 100,
      cpuBatches: this.cpuBatches,
      cpuPanels: this.cpuPanels,
      minGpuPanels: this.minGpuPanels,
      maxBatch: this.maxBatch,
      calibration: this.calibration,
      fallbacks: backendStatus().fallbacks.slice(),
    };
  }

  /** 求解摘要里的一行。 */
  summary(): string {
    const report = this.report();
    const label = BACKEND_LABEL[report.backend];
    const gpu = report.gpuPanels
      ? ` · GPU ${report.gpuBatches} 批 / ${report.gpuPanels.toLocaleString()} 组面板 / ${report.gpuMs} ms`
      : "";
    const cpu = ` · CPU ${report.cpuPanels.toLocaleString()} 组面板`;
    const min = this.usesGpu ? ` · 低于 ${report.minGpuPanels} 组走 CPU` : "";
    const idle = report.backend !== "cpu" && report.gpuPanels === 0
      ? ` · 本次最大批量 ${report.maxBatch.toLocaleString()}（未触发 GPU）`
      : "";
    const cal = report.calibration
      ? ` · 校准 ${report.calibration.panels} 组：GPU ${report.calibration.gpuMs.toFixed(1)}ms / CPU ${report.calibration.cpuMs.toFixed(1)}ms${report.calibration.accepted ? "" : "（未采纳）"}`
      : "";
    const fallbacks = report.fallbacks.length ? ` · 回退 ${report.fallbacks.map((f) => `${f.stage}:${f.reason}`).join("；")}` : "";
    return `算力后端：${label}${gpu}${cpu}${min}${idle}${cal}${fallbacks}`;
  }

  dispose(): void {
    this.gpu?.dispose();
    this.gl2?.dispose();
    this.gpu = null;
    this.gl2 = null;
  }
}
