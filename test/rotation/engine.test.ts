import { describe, expect, it } from 'vitest';
import { simulateRotation } from '../../src/rotation/engine';
import { solveRotation } from '../../src/rotation/solve';
import type { RotationActorBuild, RotationData, RotationSegment, RotationWave } from '../../src/rotation/types';
import type { DamageComponent } from '../../src/logic/skills';

const component = (key: string, ratio = 100, hits = 1, extra: Partial<DamageComponent> = {}): DamageComponent => ({
  key, name: key, label: key, basis: 'ATK', ratio, hits, element: '风', type: 'normal', category: '普攻',
  canCrit: false, sourceText: '', ...extra,
});

const data: RotationData = {
  schema: 1, source: { exportVersion: '4.1.0', sha256: 'test', timingRows: 1 },
  skills: {}, weakBreak: { 99: 100 }, abyssBuffs: [], buffGroups: [],
  enemyPhases: {
    triple: {
      hpBars: [3, 3, 4],
      rageStages: [
        { id: 'bar-1', name: '狂暴 · 第 2 阶段', description: '攻击提高', trigger: 'bar', barIndex: 1, thresholdRatio: 0.7 },
        { id: 'bar-2', name: '狂暴 · 第 3 阶段', description: '攻击提高', trigger: 'bar', barIndex: 2, thresholdRatio: 0.4 },
      ],
    },
    fixed: {
      hpBars: [1],
      rageStages: [
        { id: 'start', name: '狂暴（固定特性）', description: '攻击提高', trigger: 'start' },
      ],
    },
  },
};

const actors: RotationActorBuild[] = [{
  index: 0, name: '主控', level: 100,
  panel: { '1': 1000, '7': 0, '8': 10000, '21': 0, '29': 0, '107': 0, '229': 0 },
  selfMods: {},
}];

const enemy = (id: string, hp: number, extra: Partial<RotationWave['enemies'][number]> = {}) => ({
  id, enemyId: id, name: id, category: '普通', elements: ['无'], level: 60, hp, maxHp: hp, defense: 0,
  elementResistance: 0, resistance: 0, toughness: 0, toughnessMax: 0, canBreak: false, broken: false,
  brokenUntil: 0, enraged: false, ...extra,
});

const segment = (id: string, overrides: Partial<RotationSegment> = {}): RotationSegment => ({
  id, actor: 0, componentKey: id, component: component(id), skillTitle: '测试', panel: actors[0].panel,
  heroLevel: 100, consume: {}, produce: {}, delayMs: 0, targets: 1, durationMs: 1000,
  cooldownMs: 0, skillId: 'test', source: 'hero', ...overrides,
});

describe('排轴模拟', () => {
  it('按动作时长循环到击杀，并记录逐段快照', () => {
    const result = simulateRotation({
      segments: [segment('a')], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2500)] }],
    });
    expect(result.killed).toBe(true);
    expect(result.killTimeMs).toBe(3000);
    expect(result.totalDamage).toBe(2500);
    expect(result.cycles).toBe(3);
    expect(result.rows).toHaveLength(3);
    expect(result.rows[2].enemies[0].hp).toBe(0);
  });

  it('多波次之间加入波次间隔', () => {
    const result = simulateRotation({
      segments: [segment('a')], actors, effects: [], data,
      waves: [
        { id: 'w1', name: '第一波', gapMs: 500, enemies: [enemy('e1', 1000)] },
        { id: 'w2', name: '第二波', gapMs: 0, enemies: [enemy('e2', 1000)] },
      ],
    });
    expect(result.killed).toBe(true);
    expect(result.killTimeMs).toBe(2500);
    expect(result.rows[0].enemies.find(e => e.id === 'e2')?.hp).toBe(1000);
    expect(result.rows[1].enemies.find(e => e.id === 'e2')?.hp).toBe(0);
  });

  it('逐击消耗架势条，破韧后记录剩余时间；可自定义 buff 按时到期', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 100, 1, { nativeElementId: 99 }) })],
      actors, effects: [{
        id: 'buff', name: '增伤', scope: 'team', kind: 'damage', value: 100, durationMs: 1500, stacks: 1,
      }], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 10000, { toughnessMax: 150, toughness: 150, canBreak: true }),
      ] }],
    });
    // 第一击在 1s 结束，增伤有效；第二击在 2s 结束，增伤到期。
    expect(result.rows[0].damage).toBe(2000);
    expect(result.rows[0].buffs[0].remainingMs).toBe(500);
    expect(result.rows[1].damage).toBe(1000);
    expect(result.rows[1].buffs).toHaveLength(0);
    expect(result.rows[0].enemies[0].toughness).toBe(50);
    expect(result.rows[1].enemies[0].toughness).toBe(0);
    expect(result.rows[1].enemies[0].broken).toBe(true);
    expect(result.rows[1].enemies[0].brokenRemainingMs).toBe(1500);
  });

  it('印记不足时严格搜索拒绝，手动结算记录未触发', () => {
    const manual = simulateRotation({
      segments: [segment('a', { consume: { 风: 1 } })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
      maxCycles: 1,
    });
    expect(manual.rows[0].skipped).toContain('缺少风印记');
    expect(manual.totalDamage).toBe(0);
    const strict = simulateRotation({
      segments: [segment('a', { consume: { 风: 1 } })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
      strict: true,
    });
    expect(strict.valid).toBe(false);
    expect(strict.invalidReason).toContain('缺少风印记');
  });

  it('自动搜索从候选动作池生成最短击杀轴，无需用户先添加输出轴', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('a', { component: component('a', 30), durationMs: 1000 }),
        segment('b', { component: component('b', 200), durationMs: 100 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      beamWidth: 8, maxActions: 4, maxResults: 50,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].order).toEqual(['b']);
    expect(result.solutions[0].killTimeMs).toBe(100);
  });

  it('空闲段循环时逐段序号连续递增，不跳号', () => {
    const idle = segment('idle', {
      actor: -1, source: 'idle', componentKey: 'idle:segment',
      component: component('idle:segment', 0), skillTitle: '空闲', skillId: 'idle',
      durationMs: 0, delayMs: 1000,
    });
    const result = simulateRotation({
      segments: [idle], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
      maxMs: 5000, collectRows: true,
    });
    expect(result.rows).toHaveLength(5);
    expect(result.rows.map(row => row.index)).toEqual([0, 1, 2, 3, 4]);
    expect(result.rows.map(row => row.cycle)).toEqual([0, 1, 2, 3, 4]);
    expect(result.rows.map(row => row.endMs)).toEqual([1000, 2000, 3000, 4000, 5000]);
    expect(result.actions).toBe(5);
  });

  it('空闲段只占用时间不造成伤害；没有狂暴配置的敌人不会自动进入狂暴', () => {
    const idle = segment('idle', {
      actor: -1, source: 'idle', componentKey: 'idle:segment',
      component: component('idle:segment', 0), skillTitle: '空闲', skillId: 'idle',
      durationMs: 0, delayMs: 1000,
    });
    const result = simulateRotation({
      segments: [idle, segment('a', { durationMs: 1000 })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      maxCycles: 1,
    });
    expect(result.rows[0].actorName).toBe('空闲');
    expect(result.rows[0].damage).toBe(0);
    expect(result.rows[1].startMs).toBe(1000);
    expect(result.rows[1].damage).toBe(1000);
    expect(result.rows[1].enemies[0].enraged).toBe(false);
  });

  it('狂暴阶段按解包血条权重触发，不按固定 50% 生命值', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 25), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('triple', 1000)] }],
      maxCycles: 10,
    });
    expect(result.rows[0].enemies[0].enraged).toBe(false);
    expect(result.rows[1].enemies[0].enraged).toBe(true);
    expect(result.rows[1].enemies[0].barIndex).toBe(1);
    expect(result.rows[1].enemies[0].barCount).toBe(3);
    expect(result.rows[1].enemies[0].enrageName).toBe('狂暴 · 第 2 阶段');
    expect(result.rows[2].enemies[0].barIndex).toBe(2);
    expect(result.rows[2].enemies[0].enrageName).toBe('狂暴 · 第 3 阶段');
  });

  it('敌人包固定狂暴特性在战斗开始时生效', () => {
    const result = simulateRotation({
      segments: [segment('a', { durationMs: 1000 })], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('fixed', 1000)] }],
      maxCycles: 1,
    });
    expect(result.rows[0].enemies[0].enraged).toBe(true);
    expect(result.rows[0].enemies[0].enrageName).toBe('狂暴（固定特性）');
    expect(result.finalEnemies[0].barCount).toBe(1);
  });

  it('排轴搜索按最短击杀时间排序并返回不同排列', async () => {
    const result = await solveRotation({
      segments: [
        segment('a', { component: component('a', 50), durationMs: 1000 }),
        segment('b', { component: component('b', 200), durationMs: 100 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      beamWidth: 8, maxResults: 50,
    });
    expect(result.solutions).toHaveLength(2);
    expect(result.solutions[0].order).toEqual(['b', 'a']);
    expect(result.solutions[0].killTimeMs).toBe(100);
    expect(result.solutions[1].killTimeMs).toBe(1100);
    expect(result.solutions[0].rank).toBe(1);
  });

  it('输出轴持续循环直到击杀，不受固定 40 轮限制', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 4500)] }],
      collectRows: false,
    });
    expect(result.killed).toBe(true);
    expect(result.cycles).toBe(45);
    expect(result.killTimeMs).toBe(45_000);
    expect(result.totalDamage).toBe(4500);
  });

  it('默认按 10 分钟时限持续循环并结算，不按固定轮数截断', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
      collectRows: false,
    });
    expect(result.killed).toBe(false);
    expect(result.cycles).toBe(600);
    expect(result.killTimeMs).toBe(600_000);
    expect(result.totalDamage).toBe(60_000);
    expect(result.invalidReason).toContain('10 分钟时限');
    expect(result.finalEnemies[0].hp).toBe(940_000);
  });

  it('时限之后才完成的动作不计入伤害', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 100), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 5000)] }],
      maxMs: 1500,
    });
    expect(result.killed).toBe(false);
    expect(result.rows).toHaveLength(1);
    expect(result.totalDamage).toBe(1000);
    expect(result.killTimeMs).toBe(1500);
    expect(result.invalidReason).toContain('时限');
  });

  it('手动排轴搜索的完整结算默认使用 10 分钟时限', async () => {
    const result = await solveRotation({
      segments: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 4500)] }],
    });
    expect(result.solutions).toHaveLength(1);
    expect(result.solutions[0].killed).toBe(true);
    expect(result.solutions[0].killTimeMs).toBe(45_000);
  });
});
