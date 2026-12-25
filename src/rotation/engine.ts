import { computeDamage, elementAdvantage, primaryElement, type TargetProfile, type TeamMods } from '../logic/damage';
import { MARK_CAP } from '../combat/rules/marks';
import type {
  RotationBuffSnapshot, RotationEnemy, RotationEnemySnapshot,
  RotationRow, RotationSegment, RotationSimulateInput, RotationSimulation, RotationWave,
} from './types';

export const ROTATION_SWITCH_MS = 250;
export const ROTATION_BREAK_MS = 1500;
/** 深渊战斗时限 10 分钟：输出轴持续循环结算，直到击杀全部敌人或时限结束。 */
export const ROTATION_TIME_LIMIT_MS = 10 * 60_000;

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

interface SimState {
  time: number;
  waveIndex: number;
  waves: EnemyState[][];
  prevActor: number | undefined;
  readyAt: Map<string, number>;
  marks: Record<string, number>;
  totalDamage: number;
  rows: RotationRow[];
  cycles: number;
  actions: number;
  valid: boolean;
  invalidReason?: string;
  killed: boolean;
  killTimeMs: number;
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
  return { totalDamage: 0, killTimeMs: 0, cycles: 0, actions: 0, killed: false, valid: false, waves: 0 };
}

export function simulateRotation(input: RotationSimulateInput): RotationSimulation {
  const {
    segments, actors, waves, effects, data,
    maxMs = ROTATION_TIME_LIMIT_MS, maxCycles, collectRows = true, strict = false, signal,
  } = input;
  const actorMap = new Map(actors.map(actor => [actor.index, actor]));
  const state: SimState = {
    time: 0, waveIndex: 0, waves: cloneWaves(waves, data), prevActor: undefined,
    readyAt: new Map(), marks: {}, totalDamage: 0, rows: [], cycles: 0, actions: 0,
    valid: true, killed: false, killTimeMs: 0,
  };
  const totalEnemies = state.waves.reduce((n, wave) => n + wave.length, 0);
  if (!segments.length || totalEnemies === 0 || actors.length === 0) {
    return {
      ...emptyRotationState(), rows: [], finalEnemies: snapshotAll(state, 0), waves: state.waves.length,
      killed: totalEnemies === 0, valid: segments.length > 0 && totalEnemies > 0, killTimeMs: 0,
      invalidReason: !segments.length ? '输出轴为空' : totalEnemies === 0 ? '没有敌人' : '没有可用角色',
    };
  }
  // 清空开场已全灭的波次不消耗时间。
  advanceWave(state, waves, 0);

  function runAction(segment: RotationSegment, cycle: number): boolean {
    signal?.throwIfAborted();
    if (segment.source === "idle") {
      const start = state.time;
      const wait = Math.max(0, segment.delayMs);
      const end = start + wait;
      if (end > maxMs) {
        state.time = maxMs;
        state.valid = false;
        state.invalidReason = timeLimitReason(maxMs);
        return false;
      }
      expireEnemies(state, end);
      state.time = end;
      if (collectRows) {
        state.rows.push({
          index: state.actions, cycle, segmentId: segment.id, actor: -1, actorName: "空闲",
          skillId: segment.skillId, skillTitle: segment.skillTitle, componentName: segment.component.name,
          element: segment.component.element, type: segment.component.type, category: segment.component.category,
          startMs: start, endMs: end, timeMs: end, durationMs: wait, delayMs: wait, targetCount: 0,
          damage: 0, enemies: snapshotAll(state, end), buffs: activeBuffs(effects, 0, end), marks: { ...state.marks },
        });
      }
      state.actions++;
      advanceWave(state, waves, end);
      return true;
    }
    const actor = actorMap.get(segment.actor);
    if (!actor) {
      state.valid = false;
      state.invalidReason = `角色 ${segment.actor} 不在队伍中`;
      return false;
    }
    const cost = Object.entries(segment.consume ?? {}).filter(([, value]) => value > 0);
    const short = cost.find(([element, amount]) => (state.marks[element] ?? 0) < amount);
    if (short) {
      if (strict) {
        state.valid = false;
        state.invalidReason = `${segment.skillTitle} 缺少${short[0]}印记`;
        return false;
      }
      if (collectRows) {
        const timeMs = state.time;
        state.rows.push({
          index: state.actions, cycle, segmentId: segment.id, actor: segment.actor, actorName: actor.name,
          skillId: segment.skillId, skillTitle: segment.skillTitle, componentName: segment.component.name,
          element: segment.component.element, type: segment.component.type, category: segment.component.category,
          startMs: timeMs, endMs: timeMs, timeMs, durationMs: 0, delayMs: segment.delayMs, targetCount: 0,
          damage: 0, skipped: `缺少${short[0]}印记 ${state.marks[short[0]] ?? 0}/${short[1]}`,
          enemies: snapshotAll(state, timeMs), buffs: activeBuffs(effects, segment.actor, timeMs), marks: { ...state.marks },
        });
      }
      state.actions++;
      return true;
    }
    const key = `${segment.actor}:${segment.skillId}`;
    const ready = state.readyAt.get(key) ?? 0;
    let start = Math.max(state.time + Math.max(0, segment.delayMs), ready);
    if (state.prevActor !== undefined && state.prevActor !== segment.actor) start += ROTATION_SWITCH_MS;
    // 前摇结束时刻是命中与快照时刻；一个技能段的所有命中按同一时刻结算。
    const end = start + Math.max(0, segment.durationMs);
    // 到手时限之后才完成的动作不计入伤害与印记收支。
    if (end > maxMs) {
      state.time = maxMs;
      state.valid = false;
      state.invalidReason = timeLimitReason(maxMs);
      return false;
    }
    expireEnemies(state, end);

    const alive = waveAlive(state, state.waveIndex);
    const targets = segment.targets > 0 ? alive.slice(0, segment.targets) : alive.slice(0, 1);
    let dealt = 0;
    const calculations: NonNullable<RotationRow['calculations']> = [];
    const efficiency = ((segment.panel['222'] || 0) / 1e4)
      + effects.filter(effect => (effect.scope === 'team' || (effect.scope === 'actor' && effect.actor === segment.actor))
        && effect.kind === 'efficiency' && activeAt(effect.durationMs, end))
        .reduce((sum, effect) => sum + effect.value * Math.max(1, effect.stacks) / 100, 0);
    const weak = segment.component.nativeElementId === undefined ? 0
      : (data.weakBreak[String(segment.component.nativeElementId)] ?? 0);
    for (const enemy of targets) {
      if (!enemy.alive) continue;
      const mods = activeTeamMods(segment.selfMods ?? actor.selfMods, effects, segment.actor, end);
      const target: TargetProfile = {
        level: enemy.level,
        defense: enemy.defense,
        elementResistance: enemy.elementResistance,
        resistance: enemy.resistance,
        suppression: true,
        advantage: elementAdvantage(primaryElement(segment.component.element), enemy.elements),
        broken: enemy.broken && enemy.canBreak,
        canBreak: enemy.canBreak,
        enemyCategory: enemy.category,
        enemyElements: enemy.elements,
      };
      const result = computeDamage(segment.component, segment.panel, segment.heroLevel, target, mods);
      const expected = result.expected;
      const damage = Number.isFinite(expected) ? Math.max(0, Math.round(expected)) : 0;
      const actual = Math.min(damage, Math.max(0, Math.round(enemy.hp)));
      if (collectRows) {
        calculations.push({
          wave: state.waveIndex, enemyName: enemy.name, expected: damage, actual, panel: segment.panel, result,
        });
      }
      enemy.hp = Math.max(0, enemy.hp - damage);
      dealt += actual;
      if (enemy.hp <= 0) enemy.alive = false;
      else syncEnemyBars(enemy);
      if (enemy.alive && enemy.canBreak && !enemy.broken && weak > 0 && enemy.toughness > 0) {
        const reduce = weak * Math.max(1, segment.component.hits) * (1 + efficiency);
        enemy.toughness = Math.max(0, enemy.toughness - reduce);
        if (enemy.toughness <= 0) {
          enemy.broken = true;
          enemy.brokenUntil = end + ROTATION_BREAK_MS;
        }
      }
    }
    // 标记收支在当前段完成后入账，按容量上限截断。
    const nextMarks = { ...state.marks };
    for (const [element, amount] of Object.entries(segment.consume ?? {})) {
      if (amount > 0) nextMarks[element] = Math.max(0, (nextMarks[element] ?? 0) - amount);
    }
    for (const [element, amount] of Object.entries(segment.produce ?? {})) {
      if (amount > 0) nextMarks[element] = Math.min(MARK_CAP, (nextMarks[element] ?? 0) + amount);
    }
    state.marks = nextMarks;
    state.time = end;
    state.prevActor = segment.actor;
    state.totalDamage += dealt;
    if (segment.cooldownMs > 0) state.readyAt.set(key, start + segment.cooldownMs);
    else state.readyAt.delete(key);
    if (collectRows) {
      state.rows.push({
        index: state.actions, cycle, segmentId: segment.id, actor: segment.actor, actorName: actor.name,
        skillId: segment.skillId, skillTitle: segment.skillTitle, componentName: segment.component.name,
        element: segment.component.element, type: segment.component.type, category: segment.component.category,
        startMs: start, endMs: end, timeMs: end, durationMs: segment.durationMs, delayMs: segment.delayMs,
        targetCount: targets.length, damage: dealt,
        enemies: snapshotAll(state, end), buffs: activeBuffs(effects, segment.actor, end), marks: { ...state.marks },
        calculations,
      });
    }
    state.actions++;
    advanceWave(state, waves, end);
    return true;
  }

  let cycle = 0;
  while (!state.killed && state.time < maxMs && (maxCycles === undefined || cycle < maxCycles)) {
    state.cycles = cycle + 1;
    const beforeTime = state.time;
    const beforeDamage = state.totalDamage;
    for (const segment of segments) {
      if (!runAction(segment, cycle)) break;
      if (state.killed) break;
      signal?.throwIfAborted();
    }
    cycle++;
    if (!state.valid || state.killed) break;
    if (state.time <= beforeTime && state.totalDamage <= beforeDamage) {
      state.valid = false;
      state.invalidReason = '输出轴没有推进时间或造成伤害';
      break;
    }
  }
  if (!state.killed && state.valid) {
    state.valid = false;
    state.invalidReason = maxCycles !== undefined && cycle >= maxCycles && state.time < maxMs
      ? `循环 ${maxCycles} 次后仍未击杀`
      : timeLimitReason(maxMs);
  }
  return {
    rows: state.rows,
    totalDamage: state.totalDamage,
    killTimeMs: state.killed ? state.killTimeMs : state.time,
    cycles: state.cycles,
    actions: state.actions,
    killed: state.killed,
    valid: state.valid,
    invalidReason: state.invalidReason,
    waves: state.waves.length,
    finalEnemies: snapshotAll(state, state.time),
  };
}

export function remainingEnemyHp(enemies: RotationEnemySnapshot[]): number {
  return enemies.reduce((sum, enemy) => sum + Math.max(0, enemy.hp), 0);
}
