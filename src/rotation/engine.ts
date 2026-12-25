import { computeDamage, elementAdvantage, primaryElement, type TargetProfile, type TeamMods } from '../logic/damage';
import { MARK_CAP } from '../combat/rules/marks';
import {
  createSymphoriaState, isSymphoriaBloomComponent, isSymphoriaHeavyHit, isSymphoriaHero,
  isSymphoriaWhisperHit, SYMPHORIA_WIND_MS, type SymphoriaState,
} from './symphoria';
import type {
  RotationActorBuild, RotationBuffSnapshot, RotationEnergySnapshot, RotationEnemy, RotationEnemySnapshot,
  RotationRow, RotationSegment, RotationSimulateInput, RotationSimulation, RotationWave,
} from './types';

export const ROTATION_SWITCH_MS = 250;
export const ROTATION_BREAK_MS = 1500;
export const ROTATION_TIME_LIMIT_MS = 10 * 60_000;
/** 角色星决能量默认上限；消耗值来自技能等级 energyCost（星决技为 100）。 */
export const ROTATION_HERO_ENERGY_MAX = 100;

function timeLimitReason(maxMs: number): string {
  const label = maxMs > 0 && maxMs % 60_000 === 0
    ? `${maxMs / 60_000} 分钟`
    : `${Math.max(1, Math.round(maxMs / 1000))} 秒`;
  return `到达 ${label}时限，未击杀全部敌人`;
}

interface EnemyState extends RotationEnemy {
  alive: boolean;
  brokenUntil: number;
  hpBars: number[];
  rageStages: NonNullable<RotationEnemy['rageStages']>;
  barIndex: number;
}

interface ActorEnergy {
  hero: number;
  heroMax: number;
  pet: number;
  petMax: number;
}

interface SimState {
  time: number;
  waveIndex: number;
  waves: EnemyState[][];
  prevActor: number | undefined;
  readyAt: Map<string, number>;
  energy: Map<number, ActorEnergy>;
  symphoria: Map<number, SymphoriaState>;
  marks: Record<string, number>;
  totalDamage: number;
  rows: RotationRow[];
  actions: number;
  valid: boolean;
  invalidReason?: string;
  killed: boolean;
  killTimeMs: number;
}

interface PlannedPart {
  part: RotationSegment;
  marksBefore: Record<string, number>;
  marksAfter: Record<string, number>;
  skipped?: string;
}

export interface RotationStepOutcome {
  ok: boolean;
  skipped?: string;
  stopped?: boolean;
}

export interface RotationRunnerSummary {
  timeMs: number;
  totalDamage: number;
  remainingHp: number;
  killed: boolean;
  killTimeMs: number;
  actions: number;
  valid: boolean;
  invalidReason?: string;
}

/** 取偶五成双：游戏破架势扣槽使用银行家舍入，不平白多扣 1 点。 */
function roundHalfToEven(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (Math.abs(diff - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

function normalizeBars(weights: number[] | undefined): number[] {
  const clean = (weights ?? []).map(Number).filter(value => Number.isFinite(value) && value > 0);
  return clean.length ? clean : [1];
}

/** 按解包血条权重切分总生命；血条耗尽时进入对应狂暴阶段，不假设固定血量百分比。 */
function syncEnemyBars(enemy: EnemyState): void {
  if (!enemy.alive || enemy.hpBars.length <= 1) return;
  const total = enemy.hpBars.reduce((sum, value) => sum + value, 0);
  let nextBar = enemy.barIndex;
  for (let bar = enemy.barIndex + 1; bar < enemy.hpBars.length; bar++) {
    const remainingRatio = enemy.hpBars.slice(bar).reduce((sum, value) => sum + value, 0) / total;
    if (enemy.hp <= enemy.maxHp * remainingRatio + 1e-6) nextBar = bar;
  }
  while (enemy.barIndex < nextBar) {
    const bar = enemy.barIndex + 1;
    const stage = enemy.rageStages.find(item => item.trigger === 'bar' && item.barIndex === bar);
    enemy.barIndex = bar;
    enemy.enraged = true;
    enemy.enrageStageId = stage?.id ?? `bar-${bar}`;
    enemy.enrageName = stage?.name ?? '狂暴';
    enemy.enrageDescription = stage?.description;
  }
}

function cloneEnemy(enemy: RotationEnemy, data: RotationSimulateInput['data']): EnemyState {
  const profile = enemy.enemyId ? data.enemyPhases?.[enemy.enemyId] : undefined;
  const hpBars = normalizeBars(enemy.hpBars ?? profile?.hpBars);
  const rageStages = enemy.rageStages ?? profile?.rageStages ?? [];
  const startStage = rageStages.find(stage => stage.trigger === 'start');
  const canBreak = enemy.toughnessMax > 0;
  const state: EnemyState = {
    ...enemy,
    hpBars,
    rageStages,
    barIndex: 0,
    enrageStageId: startStage?.id,
    enrageName: startStage?.name,
    enrageDescription: startStage?.description,
    hp: Math.max(0, enemy.hp),
    maxHp: Math.max(1, enemy.maxHp),
    toughness: canBreak ? Math.max(0, enemy.toughness) : 0,
    toughnessMax: canBreak ? Math.max(0, enemy.toughnessMax) : 0,
    elements: [...enemy.elements],
    alive: enemy.hp > 0,
    broken: canBreak && enemy.broken,
    brokenUntil: canBreak && enemy.broken ? enemy.brokenUntil : 0,
    enraged: !!startStage,
  };
  syncEnemyBars(state);
  return state;
}

function cloneWaves(waves: RotationWave[], data: RotationSimulateInput['data']): EnemyState[][] {
  return waves.map(wave => wave.enemies.map(enemy => cloneEnemy(enemy, data)));
}

function cloneEnemyState(enemy: EnemyState): EnemyState {
  return {
    ...enemy,
    elements: [...enemy.elements],
    hpBars: [...enemy.hpBars],
    rageStages: enemy.rageStages.map(stage => ({ ...stage })),
  };
}

function cloneState(state: SimState): SimState {
  return {
    ...state,
    waves: state.waves.map(wave => wave.map(cloneEnemyState)),
    readyAt: new Map(state.readyAt),
    energy: new Map([...state.energy].map(([index, value]) => [index, { ...value }])),
    symphoria: new Map([...state.symphoria].map(([index, value]) => [index, { ...value }])),
    marks: { ...state.marks },
    rows: [...state.rows],
  };
}

function initialEnergy(actors: RotationActorBuild[]): Map<number, ActorEnergy> {
  const map = new Map<number, ActorEnergy>();
  for (const actor of actors) {
    const heroMax = Math.max(0, actor.energyMax ?? ROTATION_HERO_ENERGY_MAX);
    const petMax = Math.max(0, actor.petEnergyMax ?? 0);
    map.set(actor.index, {
      // 深渊默认开场满能量；只有测试或显式未填写时才退回满值。
      hero: Math.max(0, Math.min(heroMax, actor.energyInitial ?? heroMax)),
      heroMax,
      pet: Math.max(0, Math.min(petMax, actor.petEnergyInitial ?? petMax)),
      petMax,
    });
  }
  return map;
}

function energySnapshot(state: SimState): Record<number, RotationEnergySnapshot> {
  const out: Record<number, RotationEnergySnapshot> = {};
  for (const [index, energy] of state.energy) {
    out[index] = {
      hero: Math.round(energy.hero * 1000) / 1000,
      heroMax: energy.heroMax,
      pet: Math.round(energy.pet * 1000) / 1000,
      petMax: energy.petMax,
    };
  }
  return out;
}

function activeAt(effectMs: number, timeMs: number): boolean {
  return effectMs === 0 || timeMs < effectMs;
}

function addVulnerability(map: Record<string, number>, element: string, value: number): void {
  map[element] = (map[element] || 0) + value;
}

function addOverload(map: Record<string, number>, element: string, value: number): void {
  map[element] = (map[element] || 0) + value;
}

/** 将自定义 Buff/Debuff 按生效时刻合并到基础 TeamMods。 */
export function activeTeamMods(
  base: TeamMods | undefined,
  effects: RotationSimulateInput['effects'],
  actor: number,
  timeMs: number,
): TeamMods {
  const out: TeamMods = { ...(base ?? {}) };
  if (base?.vulnerabilityElement) out.vulnerabilityElement = { ...base.vulnerabilityElement };
  if (base?.overloadElement) out.overloadElement = { ...base.overloadElement };
  const add = (kind: keyof TeamMods, value: number) => {
    if (kind === 'vulnerabilityElement' || kind === 'overloadElement') return;
    (out[kind] as number) = (Number(out[kind]) || 0) + value;
  };
  for (const effect of effects) {
    if (effect.scope === 'actor' && effect.actor !== actor) continue;
    if (effect.scope === 'team' && actor < 0) continue;
    if (!activeAt(effect.durationMs, timeMs)) continue;
    const amount = effect.value * Math.max(1, effect.stacks);
    if (!Number.isFinite(amount) || amount === 0) continue;
    if (effect.kind === 'vulnerabilityElement') {
      addVulnerability(out.vulnerabilityElement ??= {}, effect.element || '无', amount);
    } else if (effect.kind === 'overloadElement') {
      addOverload(out.overloadElement ??= {}, effect.element || '无', amount);
    } else if (effect.kind !== 'efficiency') {
      add(effect.kind, amount);
    }
  }
  return out;
}

export function activeBuffs(effects: RotationSimulateInput['effects'], actor: number, timeMs: number): RotationBuffSnapshot[] {
  return effects.flatMap(effect => {
    if (effect.scope === 'actor' && effect.actor !== actor) return [];
    if (!activeAt(effect.durationMs, timeMs)) return [];
    return [{
      id: effect.id,
      name: effect.name,
      stacks: Math.max(1, effect.stacks),
      remainingMs: effect.durationMs > 0 ? Math.max(0, effect.durationMs - timeMs) : null,
      kind: effect.kind,
      value: effect.value,
      ...(effect.description ? { description: effect.description } : {}),
    }];
  });
}

export function rotationEnemySnapshot(enemy: EnemyState, wave: number, timeMs: number): RotationEnemySnapshot {
  const brokenRemainingMs = enemy.broken ? Math.max(0, enemy.brokenUntil - timeMs) : 0;
  return {
    wave,
    id: enemy.id,
    name: enemy.name,
    hp: Math.round(enemy.hp),
    maxHp: Math.round(enemy.maxHp),
    toughness: enemy.canBreak ? Math.round(enemy.toughness) : 0,
    toughnessMax: enemy.canBreak ? Math.round(enemy.toughnessMax) : 0,
    broken: enemy.broken && enemy.brokenUntil > timeMs,
    brokenRemainingMs,
    enraged: enemy.enraged,
    barIndex: enemy.barIndex,
    barCount: enemy.hpBars.length,
    enrageStageId: enemy.enrageStageId,
    enrageName: enemy.enrageName,
    enrageDescription: enemy.enrageDescription,
    alive: enemy.alive,
  };
}

function snapshotAll(state: SimState, timeMs: number): RotationEnemySnapshot[] {
  return state.waves.flatMap((wave, waveIndex) => wave.map(enemy => rotationEnemySnapshot(enemy, waveIndex, timeMs)));
}

function expireEnemies(state: SimState, timeMs: number): void {
  for (const wave of state.waves) for (const enemy of wave) {
    if (enemy.broken && enemy.brokenUntil <= timeMs) {
      enemy.broken = false;
      enemy.brokenUntil = 0;
      enemy.toughness = enemy.toughnessMax;
    }
  }
}

function waveAlive(state: SimState, index: number): EnemyState[] {
  return state.waves[index]?.filter(enemy => enemy.alive) ?? [];
}

function advanceWave(state: SimState, waves: RotationWave[], timeMs: number): boolean {
  if (waveAlive(state, state.waveIndex).length > 0) return false;
  let next = state.waveIndex + 1;
  while (next < state.waves.length && waveAlive(state, next).length === 0) next++;
  if (next >= state.waves.length) {
    state.killed = true;
    state.killTimeMs = timeMs;
    return true;
  }
  state.time += Math.max(0, waves[state.waveIndex]?.gapMs ?? 0);
  state.waveIndex = next;
  return false;
}

export function emptyRotationState(): Omit<RotationSimulation, 'rows' | 'finalEnemies'> {
  return { totalDamage: 0, killTimeMs: 0, actions: 0, killed: false, valid: false, waves: 0 };
}

/**
 * 连续排轴执行器：每次 step 执行一次施放动作（可包含按顺序排列的第一击、后续段与派生段）。
 * 不把段列表当作整体循环；每个伤害段再按命中次数逐击结算架势与回能。
 */
export class RotationRunner {
  readonly input: RotationSimulateInput;
  readonly maxMs: number;
  readonly collectRows: boolean;
  readonly strict: boolean;
  readonly actorMap: Map<number, RotationActorBuild>;
  private readonly state: SimState;
  private started: boolean;

  constructor(input: RotationSimulateInput, state?: SimState, started = false) {
    this.input = input;
    this.maxMs = input.maxMs ?? ROTATION_TIME_LIMIT_MS;
    this.collectRows = input.collectRows ?? true;
    this.strict = input.strict ?? false;
    this.actorMap = new Map(input.actors.map(actor => [actor.index, actor]));
    if (state) {
      this.state = state;
      this.started = started;
    } else {
      this.state = {
        time: 0, waveIndex: 0, waves: cloneWaves(input.waves, input.data), prevActor: undefined,
        readyAt: new Map(), energy: initialEnergy(input.actors), symphoria: new Map(),
        marks: {}, totalDamage: 0,
        rows: [], actions: 0, valid: true, killed: false, killTimeMs: 0,
      };
      this.started = false;
    }
  }

  clone(): RotationRunner {
    return new RotationRunner(this.input, cloneState(this.state), this.started);
  }

  private ensureStarted(): void {
    if (this.started) return;
    this.started = true;
    // 清空开场已全灭的波次不消耗时间。
    advanceWave(this.state, this.input.waves, 0);
  }

  get done(): boolean {
    return this.state.killed || !this.state.valid;
  }

  get killed(): boolean {
    return this.state.killed;
  }

  get valid(): boolean {
    return this.state.valid;
  }

  get invalidReason(): string | undefined {
    return this.state.invalidReason;
  }

  get timeMs(): number {
    return this.state.time;
  }

  get totalDamage(): number {
    return this.state.totalDamage;
  }

  get killTimeMs(): number {
    return this.state.killed ? this.state.killTimeMs : this.state.time;
  }

  get actions(): number {
    return this.state.actions;
  }

  remainingHp(): number {
    let sum = 0;
    for (const wave of this.state.waves) for (const enemy of wave) if (enemy.alive) sum += Math.max(0, enemy.hp);
    return sum;
  }

  summary(): RotationRunnerSummary {
    return {
      timeMs: this.state.time,
      totalDamage: this.state.totalDamage,
      remainingHp: this.remainingHp(),
      killed: this.state.killed,
      killTimeMs: this.killTimeMs,
      actions: this.state.actions,
      valid: this.state.valid,
      invalidReason: this.state.invalidReason,
    };
  }

  private snapshots(timeMs: number): RotationEnemySnapshot[] {
    return snapshotAll(this.state, timeMs);
  }

  private recordSkipped(
    segment: RotationSegment,
    actor: RotationActorBuild | undefined,
    timeMs: number,
    reason: string,
    marks = this.state.marks,
  ): void {
    if (!this.collectRows) return;
    const state = this.state;
    state.rows.push({
      index: state.rows.length, segmentId: segment.id, actor: segment.actor,
      actorName: actor?.name ?? "空闲", skillId: segment.skillId, skillTitle: segment.skillTitle,
      componentName: segment.component.name, element: segment.component.element,
      type: segment.component.type, category: segment.component.category,
      startMs: timeMs, endMs: timeMs, timeMs, durationMs: segment.durationMs, chainMs: 0,
      delayMs: segment.delayMs, targetCount: 0, damage: 0, skipped: reason,
      enemies: this.snapshots(timeMs), buffs: activeBuffs(this.input.effects, segment.actor, timeMs),
      marks: { ...marks }, energy: energySnapshot(state),
    });
  }

  step(action: RotationSegment): RotationStepOutcome {
    this.ensureStarted();
    const state = this.state;
    this.input.signal?.throwIfAborted();
    if (!state.valid || state.killed) return { ok: false, stopped: true };
    if (state.time >= this.maxMs) {
      state.valid = false;
      state.invalidReason = timeLimitReason(this.maxMs);
      return { ok: false, stopped: true };
    }

    if (action.source === "idle") {
      const start = state.time;
      const wait = Math.max(0, action.delayMs);
      const end = start + wait;
      if (end > this.maxMs) {
        state.time = this.maxMs;
        state.valid = false;
        state.invalidReason = timeLimitReason(this.maxMs);
        return { ok: false, stopped: true };
      }
      expireEnemies(state, end);
      state.time = end;
      if (this.collectRows) {
        state.rows.push({
          index: state.rows.length, segmentId: action.id, actor: -1, actorName: "空闲",
          skillId: action.skillId, skillTitle: action.skillTitle, componentName: action.component.name,
          element: action.component.element, type: action.component.type, category: action.component.category,
          startMs: start, endMs: end, timeMs: end, durationMs: wait, chainMs: wait, delayMs: wait, targetCount: 0,
          damage: 0, enemies: this.snapshots(end), buffs: activeBuffs(this.input.effects, 0, end),
          marks: { ...state.marks }, energy: energySnapshot(state),
        });
      }
      state.actions++;
      advanceWave(state, this.input.waves, end);
      return { ok: true };
    }

    const actor = this.actorMap.get(action.actor);
    if (!actor) {
      state.valid = false;
      state.invalidReason = `角色 ${action.actor} 不在队伍中`;
      return { ok: false, stopped: true };
    }
    const parts = action.parts?.length ? action.parts : [action];
    if (action.prerequisiteMissing) {
      const reason = `需先执行前置段：${action.prerequisiteMissing}`;
      if (this.strict) {
        state.valid = false;
        state.invalidReason = `${action.skillTitle} ${reason}`;
        return { ok: false, stopped: true };
      }
      this.recordSkipped(parts[0], actor, state.time, reason);
      state.actions++;
      return { ok: false, skipped: reason };
    }

    // 先按施放顺序预算印记，严格模式缺印时整个施放不启动且不改动状态。
    const planned: PlannedPart[] = [];
    let tempMarks = { ...state.marks };
    let executable = 0;
    for (const part of parts) {
      const cost = Object.entries(part.consume ?? {}).filter(([, value]) => value > 0);
      const short = cost.find(([element, amount]) => (tempMarks[element] ?? 0) < amount);
      if (short) {
        const reason = `缺少${short[0]}印记 ${tempMarks[short[0]] ?? 0}/${short[1]}`;
        if (this.strict) {
          state.valid = false;
          state.invalidReason = `${part.skillTitle} ${reason}`;
          return { ok: false, stopped: true };
        }
        planned.push({ part, marksBefore: tempMarks, marksAfter: tempMarks, skipped: reason });
        continue;
      }
      const after = { ...tempMarks };
      for (const [element, amount] of Object.entries(part.consume ?? {})) {
        if (amount > 0) after[element] = Math.max(0, (after[element] ?? 0) - amount);
      }
      for (const [element, amount] of Object.entries(part.produce ?? {})) {
        if (amount > 0) after[element] = Math.min(MARK_CAP, (after[element] ?? 0) + amount);
      }
      planned.push({ part, marksBefore: tempMarks, marksAfter: after });
      tempMarks = after;
      executable++;
    }
    if (!executable) {
      for (const item of planned) {
        if (item.skipped) this.recordSkipped(item.part, actor, state.time, item.skipped, item.marksBefore);
      }
      state.actions++;
      const reason = planned.find(item => item.skipped)?.skipped;
      return { ok: false, skipped: reason };
    }

    const energy = state.energy.get(action.actor);
    const pool = action.energyPool ?? (action.source === 'pet' ? 'pet' : 'hero');
    const need = Math.max(0, action.energyCost ?? 0);
    if (need > 0 && energy) {
      const current = pool === 'pet' ? energy.pet : energy.hero;
      if (current + 1e-9 < need) {
        const label = pool === 'pet' ? '奇波特技能量' : '星决能量';
        const reason = `${label}不足 ${Math.round(current * 10) / 10}/${Math.round(need * 10) / 10}`;
        if (this.strict) {
          state.valid = false;
          state.invalidReason = `${action.skillTitle} ${reason}`;
          return { ok: false, stopped: true };
        }
        this.recordSkipped(parts[0], actor, state.time, reason);
        state.actions++;
        return { ok: false, skipped: reason };
      }
    }

    const key = `${action.actor}:${action.skillId}`;
    const ready = state.readyAt.get(key) ?? 0;
    let start = Math.max(state.time + Math.max(0, action.delayMs), ready);
    if (state.prevActor !== undefined && state.prevActor !== action.actor) start += ROTATION_SWITCH_MS;
    const actionMs = Math.max(0, action.durationMs);
    const chainMs = action.chainMs === undefined || !Number.isFinite(action.chainMs)
      ? actionMs : Math.max(0, Math.min(actionMs, action.chainMs));
    // 命中与快照发生在动作可衔接点；下一次施放立即从这里开始，不等完整动作时长。
    const end = start + chainMs;
    if (end > this.maxMs) {
      state.time = this.maxMs;
      state.valid = false;
      state.invalidReason = timeLimitReason(this.maxMs);
      return { ok: false, stopped: true };
    }
    expireEnemies(state, end);

    if (need > 0 && energy) {
      if (pool === 'pet') energy.pet = Math.max(0, energy.pet - need);
      else energy.hero = Math.max(0, energy.hero - need);
    }

    const mods = activeTeamMods(action.selfMods ?? actor.selfMods, this.input.effects, action.actor, end);
    let sym: SymphoriaState | undefined;
    if (isSymphoriaHero(actor.heroId)) {
      sym = state.symphoria.get(action.actor);
      if (!sym) { sym = createSymphoriaState(); state.symphoria.set(action.actor, sym); }
      if (sym.wind && end >= sym.windEnd) {
        sym.wind = false; sym.whispers = 0; sym.bloom = 0; sym.windEnd = 0;
      }
    }
    const actorGrade = actor.grade ?? 0;
    let totalDealt = 0;
    let actionHit = false;
    const accumulateBloomDamage = (part: RotationSegment, triggers: number, item: PlannedPart) => {
      const bloom = part.component.bloom;
      if (!bloom || triggers <= 0) return;
      for (let trigger = 0; trigger < triggers; trigger++) {
        const alive = waveAlive(state, state.waveIndex);
        if (!alive.length) break;
        const targets = alive.slice(0, Math.max(1, part.targets > 0 ? part.targets : 1));
        const singleBloom = { ...bloom, hits: 1 };
        let hitDamage = 0;
        const calculations: NonNullable<RotationRow['calculations']> = [];
        for (const enemy of targets) {
          if (!enemy.alive) continue;
          const target: TargetProfile = {
            level: enemy.level,
            defense: enemy.defense,
            elementResistance: enemy.elementResistance,
            resistance: enemy.resistance,
            suppression: true,
            advantage: elementAdvantage(primaryElement(singleBloom.element), enemy.elements),
            broken: enemy.broken && enemy.canBreak,
            canBreak: enemy.canBreak,
            enemyCategory: enemy.category,
            enemyElements: enemy.elements,
          };
          const result = computeDamage(singleBloom, part.panel, part.heroLevel, target, mods);
          const expected = result.expected;
          const damage = Number.isFinite(expected) ? Math.max(0, Math.round(expected)) : 0;
          const actual = Math.min(damage, Math.max(0, Math.round(enemy.hp)));
          if (this.collectRows) calculations.push({
            wave: state.waveIndex, enemyName: enemy.name, expected: damage, actual, panel: part.panel, result,
          });
          enemy.hp = Math.max(0, enemy.hp - damage);
          hitDamage += actual;
          if (enemy.hp <= 0) enemy.alive = false;
          else syncEnemyBars(enemy);
        }
        actionHit = true;
        totalDealt += hitDamage;
        if (this.collectRows) {
          state.rows.push({
            index: state.rows.length, segmentId: part.id, actor: part.actor, actorName: actor.name,
            skillId: part.skillId, skillTitle: part.skillTitle, componentName: bloom.name,
            element: bloom.element, type: bloom.type, category: bloom.category,
            startMs: start, endMs: end, timeMs: end,
            durationMs: part.durationMs || action.durationMs, chainMs,
            delayMs: action.delayMs, targetCount: targets.length, damage: hitDamage, derived: '绽放',
            enemies: this.snapshots(end), buffs: activeBuffs(this.input.effects, part.actor, end),
            marks: { ...item.marksAfter }, energy: energySnapshot(state), calculations,
          });
        }
      }
    };
    for (const item of planned) {
      const part = item.part;
      if (item.skipped) {
        this.recordSkipped(part, actor, end, item.skipped, item.marksBefore);
        continue;
      }
      if (sym && part.source === 'hero' && isSymphoriaBloomComponent(part.component)) {
        this.recordSkipped(part, actor, end, '需在风息期间用重击累计 4 层绽放后自动触发', item.marksBefore);
        continue;
      }
      const hits = part.component.castOnly ? 0 : Math.max(1, part.component.hits);
      const hitCount = Math.max(1, hits);
      const single = { ...part.component, hits: 1 };
      // 架势破坏效率以 1 倍为基准，面板 222 与临时效果都是百分点加成（2000 = +20%）。
      const efficiency = Math.max(0, 1
        + (Number(part.panel['222']) || 0) / 10000
        + this.input.effects.filter(effect => (effect.scope === 'team' || (effect.scope === 'actor' && effect.actor === part.actor))
          && effect.kind === 'efficiency' && activeAt(effect.durationMs, end))
          .reduce((sum, effect) => sum + effect.value * Math.max(1, effect.stacks) / 100, 0));
      const sourceBreak = Number(part.panel['230'] ?? 0);
      const weak = part.component.nativeElementId === undefined ? 0
        : (this.input.data.weakBreak[String(part.component.nativeElementId)] ?? 0);
      const recovery = part.component.recovery
        ?? (part.component.nativeElementId === undefined ? undefined : this.input.data.recovery?.[String(part.component.nativeElementId)]);
      let bloomTriggers = 0;
      for (let hitIndex = 0; hitIndex < hitCount; hitIndex++) {
        const alive = waveAlive(state, state.waveIndex);
        if (!alive.length) break;
        const targets = part.targets > 0 ? alive.slice(0, part.targets) : alive.slice(0, 1);
        let hitDamage = 0;
        let hitAny = false;
        const calculations: NonNullable<RotationRow['calculations']> = [];
        for (const enemy of targets) {
          if (!enemy.alive) continue;
          if (!single.castOnly) hitAny = true;
          const target: TargetProfile = {
            level: enemy.level,
            defense: enemy.defense,
            elementResistance: enemy.elementResistance,
            resistance: enemy.resistance,
            suppression: true,
            advantage: elementAdvantage(primaryElement(single.element), enemy.elements),
            broken: enemy.broken && enemy.canBreak,
            canBreak: enemy.canBreak,
            enemyCategory: enemy.category,
            enemyElements: enemy.elements,
          };
          const result = computeDamage(single, part.panel, part.heroLevel, target, mods);
          const expected = result.expected;
          const damage = Number.isFinite(expected) ? Math.max(0, Math.round(expected)) : 0;
          const actual = Math.min(damage, Math.max(0, Math.round(enemy.hp)));
          if (this.collectRows) {
            calculations.push({
              wave: state.waveIndex, enemyName: enemy.name, expected: damage, actual, panel: part.panel, result,
            });
          }
          enemy.hp = Math.max(0, enemy.hp - damage);
          hitDamage += actual;
          if (enemy.hp <= 0) enemy.alive = false;
          else syncEnemyBars(enemy);
          if (enemy.alive && enemy.canBreak && !enemy.broken && weak > 0 && sourceBreak > 0 && enemy.toughness > 0) {
            // 破韧值（230）× 技能破韧倍率（weakBreak/10000）× 架势破坏效率逐击扣减。
            // 不是目标架势上限的百分比：普通技能只按来源破韧值扣少量，破坏职业、奇波与星结合击由各自破韧值和倍率决定。
            const reduce = roundHalfToEven(sourceBreak * (weak / 10000) * efficiency);
            enemy.toughness = Math.max(0, enemy.toughness - reduce);
            if (enemy.toughness <= 0) {
              enemy.broken = true;
              enemy.brokenUntil = end + ROTATION_BREAK_MS;
            }
          }
        }
        if (hitAny) {
          actionHit = true;
          totalDealt += hitDamage;
          if (energy && !part.component.summon && recovery) {
            // 每一击分别回能；不再按整组命中一次性结算。
            if (recovery[0] > 0) energy.hero = Math.min(energy.heroMax, energy.hero + recovery[0] / 10000);
            if (recovery[1] > 0) energy.pet = Math.min(energy.petMax, energy.pet + recovery[1] / 10000);
          }
          if (sym && part.source === 'hero') {
            if (!sym.wind && isSymphoriaWhisperHit(part.component.nativeElementId, actorGrade)) {
              sym.whispers += 1;
              if (sym.whispers >= 10) {
                sym.wind = true;
                sym.windEnd = end + SYMPHORIA_WIND_MS;
                sym.bloom = 0;
              }
            }
            if (sym.wind && isSymphoriaHeavyHit(part.component.nativeElementId)) {
              sym.bloom += 1;
              if (sym.bloom >= 4) {
                sym.bloom -= 4;
                bloomTriggers += 1;
              }
            }
          }
        }
        if (this.collectRows && (hitAny || hitCount === 1)) {
          state.rows.push({
            index: state.rows.length, segmentId: part.id, actor: part.actor, actorName: actor.name,
            skillId: part.skillId, skillTitle: part.skillTitle, componentName: part.component.name,
            element: part.component.element, type: part.component.type, category: part.component.category,
            startMs: start, endMs: end, timeMs: end,
            durationMs: part.durationMs || action.durationMs, chainMs,
            delayMs: action.delayMs, targetCount: targets.length, damage: hitDamage,
            ...(hitCount > 1 ? { hit: hitIndex + 1, hitTotal: hitCount } : {}),
            enemies: this.snapshots(end), buffs: activeBuffs(this.input.effects, part.actor, end),
            marks: { ...item.marksAfter }, energy: energySnapshot(state), calculations,
          });
        }
      }
      state.marks = { ...item.marksAfter };
      if (bloomTriggers > 0) accumulateBloomDamage(part, bloomTriggers, item);
    }
    state.time = end;
    state.prevActor = action.actor;
    state.totalDamage += totalDealt;
    const cooldownMs = actionHit ? (action.hitCooldownMs ?? action.cooldownMs) : action.cooldownMs;
    if (cooldownMs > 0) state.readyAt.set(key, start + cooldownMs);
    else state.readyAt.delete(key);
    state.actions++;
    advanceWave(state, this.input.waves, end);
    return { ok: true };
  }

  finish(): RotationSimulation {
    this.ensureStarted();
    const state = this.state;
    let valid = state.valid;
    let invalidReason = state.invalidReason;
    if (!state.killed && valid) {
      valid = false;
      invalidReason = state.time >= this.maxMs
        ? timeLimitReason(this.maxMs)
        : '输出轴已执行完，仍未击杀全部敌人';
    }
    return {
      rows: state.rows,
      totalDamage: state.totalDamage,
      killTimeMs: state.killed ? state.killTimeMs : state.time,
      actions: state.actions,
      killed: state.killed,
      valid,
      invalidReason,
      waves: state.waves.length,
      finalEnemies: snapshotAll(state, state.time),
    };
  }
}

export function createRotationRunner(input: RotationSimulateInput): RotationRunner {
  return new RotationRunner(input);
}

export function simulateRotation(input: RotationSimulateInput): RotationSimulation {
  const totalEnemies = input.waves.reduce((n, wave) => n + wave.enemies.length, 0);
  const runner = createRotationRunner(input);
  const emptyReason = !input.segments.length ? '输出轴为空'
    : totalEnemies === 0 ? '没有敌人'
      : input.actors.length === 0 ? '没有可用角色' : '';
  if (emptyReason) {
    const base = runner.finish();
    return {
      ...emptyRotationState(),
      rows: [], finalEnemies: base.finalEnemies, waves: input.waves.length,
      killed: totalEnemies === 0, valid: input.segments.length > 0 && totalEnemies > 0,
      invalidReason: emptyReason,
    };
  }
  for (const segment of input.segments) {
    const outcome = runner.step(segment);
    if (outcome.stopped) break;
    if (runner.done) break;
    input.signal?.throwIfAborted();
  }
  return runner.finish();
}

export function remainingEnemyHp(enemies: RotationEnemySnapshot[]): number {
  return enemies.reduce((sum, enemy) => sum + Math.max(0, enemy.hp), 0);
}
