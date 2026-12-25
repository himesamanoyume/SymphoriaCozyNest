import { describe, expect, it } from 'vitest';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { solveRotation } from '../../src/rotation/solve';
import type { RotationActorBuild, RotationBuffSetup, RotationData, RotationSegment, RotationWave } from '../../src/rotation/types';
import type { DamageComponent } from '../../src/logic/skills';
import type { StatsResult } from '../../src/logic/stats';

const component = (key: string, ratio = 100, hits = 1, extra: Partial<DamageComponent> = {}): DamageComponent => ({
  key, name: key, label: key, basis: 'ATK', ratio, hits, element: '风', type: 'normal', category: '普攻',
  canCrit: false, sourceText: '', ...extra,
});

const data: RotationData = {
  schema: 1, source: { exportVersion: '4.1.0', sha256: 'test', timingRows: 1 },
  skills: {}, weakBreak: { 99: 5000 }, abyssBuffs: [], buffGroups: [],
  recovery: { 99: [1000000, 100000, 9999] },
  petEnergy: { petSkill: { max: 10, initial: 0, cost: 5 } },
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
  panel: { '1': 1000, '7': 0, '8': 10000, '21': 0, '29': 0, '107': 0, '222': 0, '229': 0, '230': 375 },
  selfMods: {},
  energyMax: 100, energyInitial: 0,
  petEnergyMax: 10, petEnergyInitial: 0,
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

const statsOf = (panel: Record<string, number>): StatsResult => ({
  raw: { ...panel }, bundles: [], totals: { ...panel }, whiteTotals: { ...panel }, effects: [], equipment: [],
  sets: [], affixLevels: {}, selfMods: {}, axisSources: [], axisActor: { heroId: 'test', grade: 0 },
});

const buffSetup = (panel: Record<string, number>, overrides: Partial<RotationBuffSetup> = {}): RotationBuffSetup => ({
  stats: statsOf(panel), static: [], triggers: [], ...overrides,
});

describe('排轴模拟', () => {
  it('按动作时长从 t=0 连续执行到击杀，并记录逐段快照', () => {
    const result = simulateRotation({
      segments: [segment('a'), segment('a'), segment('a')], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2500)] }],
    });
    expect(result.killed).toBe(true);
    expect(result.killTimeMs).toBe(3000);
    expect(result.totalDamage).toBe(2500);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.map(row => row.index)).toEqual([0, 1, 2]);
    expect(result.rows[2].enemies[0].hp).toBe(0);
    expect('cycles' in result).toBe(false);
  });

  it('普通技能按来源破韧值×技能破韧倍率逐击扣少量架势，不按目标上限百分比', () => {
    const result = simulateRotation({
      segments: [segment('a', {
        component: component('a', 100, 2, { nativeElementId: 99 }),
        durationMs: 1000,
      })],
      actors, effects: [], data: { ...data, weakBreak: { 99: 1666 } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].hit).toBe(1);
    expect(result.rows[0].hitTotal).toBe(2);
    // 375 × 16.66% = 62.475，取偶五成双为 62；10 下也打不空 2750 的首领架势条。
    expect(result.rows[0].enemies[0].toughness).toBe(2750 - 62);
    expect(result.rows[1].enemies[0].toughness).toBe(2750 - 62 * 2);
    expect(result.rows[1].enemies[0].broken).toBe(false);

    const normalHits = simulateRotation({
      segments: [segment('a', {
        component: component('a', 100, 10, { nativeElementId: 99 }),
        durationMs: 1000,
      })],
      actors, effects: [], data: { ...data, weakBreak: { 99: 1666 } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    });
    expect(normalHits.rows[9].enemies[0].toughness).toBe(2750 - 62 * 10);
    expect(normalHits.rows[9].enemies[0].broken).toBe(false);
  });

  it('破坏职业、奇波与星结合击用各自破韧值和倍率，效率 222 在基础 1 倍上乘算', () => {
    const tryHit = (actor: RotationActorBuild, weak: number) => simulateRotation({
      segments: [segment('a', {
        panel: actor.panel,
        component: component('a', 100, 1, { nativeElementId: 99 }),
      })],
      actors: [actor], effects: [], data: { ...data, weakBreak: { 99: weak } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    }).rows[0].enemies[0].toughness;
    const normalActor: RotationActorBuild = {
      ...actors[0], panel: { ...actors[0].panel, '230': 375, '222': 0 },
    };
    const breakerActor: RotationActorBuild = {
      ...actors[0], panel: { ...actors[0].panel, '230': 770, '222': 0 },
    };
    const efficientActor: RotationActorBuild = {
      ...actors[0], panel: { ...actors[0].panel, '230': 375, '222': 2000 },
    };
    expect(tryHit(normalActor, 1666)).toBe(2750 - 62);
    expect(tryHit(breakerActor, 1666)).toBe(2750 - 128);
    expect(tryHit(normalActor, 4166)).toBe(2750 - 156);
    expect(tryHit(efficientActor, 1666)).toBe(2750 - 75);
  });

  it('一次施放按第一击→后续派生顺序结算，冷却与能量只扣一次', () => {
    const actorWithEnergy: RotationActorBuild[] = [{ ...actors[0], energyInitial: 100 }];
    const parts = [
      segment('p0', { component: component('p0', 100, 1), produce: { 风: 1 } }),
      segment('p1', { component: component('p1', 200, 3, { nativeElementId: 88 }), consume: { 风: 1 } }),
    ];
    const cast: RotationSegment = segment('cast', {
      parts, componentKey: 'p0', consume: {}, produce: {}, durationMs: 4000, chainMs: 2000,
      cooldownMs: 5000, energyCost: 100, skillId: 'castSkill', component: component('p0', 100, 1),
    });
    const result = simulateRotation({
      segments: [cast], actors: actorWithEnergy, effects: [],
      data: { ...data, weakBreak: { 88: 10000 }, recovery: {} },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 100000, { toughnessMax: 2750, toughness: 2750, canBreak: true }),
      ] }],
    });
    expect(result.rows.map(row => row.segmentId)).toEqual(['p0', 'p1', 'p1', 'p1']);
    expect(result.rows.map(row => row.index)).toEqual([0, 1, 2, 3]);
    expect(result.rows.map(row => row.hitTotal)).toEqual([undefined, 3, 3, 3]);
    expect(result.rows.slice(1).map(row => row.hit)).toEqual([1, 2, 3]);
    expect(result.rows[0].damage).toBe(1000);
    expect(result.rows.slice(1).map(row => row.damage)).toEqual([2000, 2000, 2000]);
    expect(result.totalDamage).toBe(7000);
    expect(result.rows[0].enemies[0].toughness).toBe(2750);
    expect(result.rows[3].enemies[0].toughness).toBe(2750 - 375 * 3);
    expect(result.rows[3].energy[0].hero).toBe(0);
    expect(result.rows[0].marks).toEqual({ 风: 1 });
    expect(result.rows[3].marks).toEqual({ 风: 0 });
    expect(result.actions).toBe(1);
    expect(result.killTimeMs).toBe(2000);
    expect(result.rows[0].endMs).toBe(2000);
  });

  it('缺少前置段的派生施放会被拒绝或跳过', () => {
    const orphan = segment('orphan', {
      prerequisiteMissing: '星鸣技 第一击', skillTitle: '穿流之舞',
    });
    const strict = simulateRotation({
      segments: [orphan], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(strict.valid).toBe(false);
    expect(strict.invalidReason).toContain('前置段');
    const manual = simulateRotation({
      segments: [orphan], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(manual.rows[0].skipped).toContain('前置段');
    expect(manual.totalDamage).toBe(0);
    expect(manual.killTimeMs).toBe(0);
  });

  it('动作在可衔接点立即结束并接下一段，不等完整动作时长', () => {
    const result = simulateRotation({
      segments: [
        segment('a', { durationMs: 4000, chainMs: 2000 }),
        segment('b', { durationMs: 1000, chainMs: 500 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows.map(row => row.startMs)).toEqual([0, 2000]);
    expect(result.rows.map(row => row.endMs)).toEqual([2000, 2500]);
    expect(result.rows.map(row => row.chainMs)).toEqual([2000, 500]);
    expect(result.rows.map(row => row.durationMs)).toEqual([4000, 1000]);
  });

  it('角色技能冷却会延后同技能下一段，不同技能不受影响', () => {
    const result = simulateRotation({
      segments: [
        segment('a', { cooldownMs: 5000, skillId: 's1' }),
        segment('a', { cooldownMs: 5000, skillId: 's1' }),
        segment('b', { skillId: 's2', durationMs: 500 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows.map(row => row.startMs)).toEqual([0, 5000, 6000]);
  });

  it('星决能量不足会跳过并记录原因；命中回能后可以施放', () => {
    const ult = segment('ult', {
      component: component('ult', 200), energyCost: 100, energyPool: 'hero', skillId: 'ult',
    });
    const skipped = simulateRotation({
      segments: [ult], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(skipped.rows[0].skipped).toContain('星决能量不足');
    expect(skipped.rows[0].energy[0].hero).toBe(0);
    const strict = simulateRotation({
      segments: [ult], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
    });
    expect(strict.valid).toBe(false);
    expect(strict.invalidReason).toContain('星决能量不足');

    const charge = segment('charge', { component: component('charge', 10, 1, { nativeElementId: 99 }), skillId: 'charge' });
    const cast = simulateRotation({
      segments: [charge, ult], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 10000)] }],
    });
    expect(cast.invalidReason ?? '').not.toContain('能量');
    expect(cast.rows).toHaveLength(2);
    expect(cast.rows[0].energy[0].hero).toBe(100);
    expect(cast.rows[1].energy[0].hero).toBe(0);
    expect(cast.rows[1].damage).toBe(2000);
  });

  it('奇波特技同时受冷却与奇波能量约束，命中后按 petRecoverSP 充能', () => {
    const pet = segment('pet', {
      source: 'pet', skillId: 'petSkill', component: component('pet', 200),
      energyCost: 5, energyPool: 'pet', cooldownMs: 18000,
    });
    const charge = segment('charge', { component: component('charge', 10, 1, { nativeElementId: 99 }), skillId: 'charge' });
    const result = simulateRotation({
      segments: [charge, pet, charge, pet], actors, effects: [], data, strict: true,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows.map(row => row.startMs)).toEqual([0, 1000, 2000, 19000]);
    expect(result.rows[0].energy[0].pet).toBe(10);
    expect(result.rows[1].energy[0].pet).toBe(5);
    expect(result.rows[2].energy[0].pet).toBe(10);
    expect(result.rows[3].energy[0].pet).toBe(5);
  });

  it('多波次之间加入波次间隔', () => {
    const result = simulateRotation({
      segments: [segment('a'), segment('a')], actors, effects: [], data,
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

  it('逐击按破韧值×倍率消耗架势条，破韧后记录剩余时间；可自定义 buff 按时到期', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 100, 1, { nativeElementId: 99 }) }),
        segment('a', { component: component('a', 100, 1, { nativeElementId: 99 }) })],
      actors, effects: [{
        id: 'buff', name: '增伤', scope: 'team', kind: 'damage', value: 100, durationMs: 1500, stacks: 1,
      }], data: { ...data, weakBreak: { 99: 4000 } },
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [
        enemy('e', 10000, { toughnessMax: 200, toughness: 200, canBreak: true }),
      ] }],
    });
    // 第一击在 1s 结束，增伤有效；第二击在 2s 结束，增伤到期。375×40%=150 架势/击。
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

  it('自动搜索从候选动作池连续生成最短击杀轴，无需用户先添加输出轴', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('a', { component: component('a', 30), durationMs: 1000 }),
        segment('b', { component: component('b', 200), durationMs: 100 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      beamWidth: 8, maxResults: 50,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].order).toEqual(['b']);
    expect(result.solutions[0].killTimeMs).toBe(100);
  });

  it('自动搜索会重复施放同一动作并生成到击杀的完整连续序列，没有循环模板', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 4500)] }],
      beamWidth: 8, maxResults: 10,
    });
    expect(result.solutions).toHaveLength(1);
    expect(result.solutions[0].killed).toBe(true);
    expect(result.solutions[0].killTimeMs).toBe(45_000);
    expect(result.solutions[0].segments).toHaveLength(45);
    expect(result.solutions[0].order).toHaveLength(45);
  });

  it('自动搜索按顺序约束星决能量：先充能再施放星决', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('charge', { component: component('charge', 10, 1, { nativeElementId: 99 }), durationMs: 100, skillId: 'charge' }),
        segment('ult', { component: component('ult', 200), durationMs: 100, skillId: 'ult', energyCost: 100 }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 2000)] }],
      beamWidth: 8, maxResults: 10,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].killed).toBe(true);
    expect(result.solutions[0].killTimeMs).toBe(200);
    expect(result.solutions[0].order).toEqual(['charge', 'ult']);
  });

  it('星鸣技条件冷却：命中时用覆盖的 18 秒，未命中时用基础 3 秒', () => {
    const hit = simulateRotation({
      segments: [
        segment('s', { cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000, component: component('s', 10) }),
        segment('s', { cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000, component: component('s', 10) }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(hit.rows[1].startMs).toBe(18000);
    expect(hit.rows[1].endMs).toBe(19000);
    // castOnly 不造成命中时仍走基础冷却 3 秒。
    const miss = simulateRotation({
      segments: [
        segment('m', {
          cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000,
          component: component('m', 10, 1, { castOnly: true }),
        }),
        segment('m', {
          cooldownMs: 3000, hitCooldownMs: 18000, durationMs: 1000,
          component: component('m', 10, 1, { castOnly: true }),
        }),
      ],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(miss.rows[1].startMs).toBe(3000);
  });

  it('默认开场满能量：未显式填能量时三名角色与奇波都能直接放星决与特技', () => {
    const full: RotationActorBuild = {
      ...actors[0], energyInitial: undefined, petEnergyMax: 10, petEnergyInitial: undefined,
    };
    const ult = segment('ult', {
      skillId: 'ult', energyCost: 100, energyPool: 'hero', component: component('ult', 200), durationMs: 100,
    });
    const pet = segment('pet', {
      skillId: 'petSkill', energyCost: 5, energyPool: 'pet', source: 'pet', component: component('pet', 100),
      durationMs: 100,
    });
    const result = simulateRotation({
      segments: [ult, pet], actors: [full], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 10000)] }],
    });
    expect(result.rows[0].damage).toBeGreaterThan(0);
    expect(result.rows[1].damage).toBeGreaterThan(0);
    expect(result.rows[1].energy[0].hero).toBe(0);
    expect(result.rows[1].energy[0].pet).toBe(5);
  });

  it('西芙莉雅风语叠满10层进入风息，风息期间重击每击叠1层绽放，四层才触发绽放伤害', () => {
    const bloom = component('10700101:4', 168, 1, {
      name: '绽放', label: '绽放 · 168%', nativeElementId: 107001285, element: '木', category: '普攻', tag: '绽放',
    });
    const basic = segment('basic', {
      component: component('basic', 100, 10, { nativeElementId: 107001001 }), durationMs: 1000,
    });
    const heavy = segment('heavy', {
      component: component('heavy', 100, 2, { nativeElementId: 107001081, bloom }), durationMs: 1000,
    });
    const symActor: RotationActorBuild = { ...actors[0], heroId: '107001', grade: 0 };
    const beforeWind = simulateRotation({
      segments: [heavy, heavy], actors: [symActor], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000000)] }],
    });
    expect(beforeWind.rows.some(row => row.derived === '绽放')).toBe(false);

    const result = simulateRotation({
      segments: [basic, heavy, heavy], actors: [symActor], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000000)] }],
    });
    // 10 下普攻后第 11 行开始重击；第一次重击 2 击只有 2 层绽放，第二次重击第 2 击达到 4 层才派生绽放。
    expect(result.rows.slice(0, 10).every(row => row.componentName.includes('basic'))).toBe(true);
    expect(result.rows.filter(row => row.derived === '绽放')).toHaveLength(1);
    expect(result.rows.findIndex(row => row.derived === '绽放')).toBe(14);
    const bloomRow = result.rows.find(row => row.derived === '绽放')!;
    expect(bloomRow.componentName).toBe('绽放');
    expect(bloomRow.element).toBe('木');
    expect(bloomRow.damage).toBeGreaterThan(0);
  });

  it('手动把绽放段放进轴也不会绕过风息与四层条件', () => {
    const bloomComponent = component('10700101:4', 168, 1, { nativeElementId: 107001285, element: '木' });
    const result = simulateRotation({
      segments: [segment('bloom', { component: bloomComponent, durationMs: 1000 })],
      actors: [{ ...actors[0], heroId: '107001' }], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
    });
    expect(result.rows[0].damage).toBe(0);
    expect(result.rows[0].skipped).toContain('风息');
    expect(result.rows[0].skipped).toContain('绽放');
  });

  it('自动搜索不再有 120 次施放上限，会一直生成到击杀或 10 分钟时限', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [segment('a', { component: component('a', 10), durationMs: 10, chainMs: 10 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 12500)] }],
      beamWidth: 4, maxResults: 5,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].killed).toBe(true);
    expect(result.solutions[0].order).toHaveLength(125);
    expect(result.solutions[0].killTimeMs).toBe(1250);
  });

  it('自动搜索达到时限且未击杀时仍返回已生成的最长候选，而不是零结果', async () => {
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }],
      beamWidth: 8, maxResults: 10, maxMs: 5000,
    });
    expect(result.solutions.length).toBeGreaterThan(0);
    expect(result.solutions[0].killed).toBe(false);
    expect(result.solutions[0].order).toHaveLength(5);
    expect(result.solutions[0].killTimeMs).toBe(5000);
    expect(result.reason).toContain('未击杀');
  });

  it('手动输出轴执行完仍未击杀时停止并提示，不再自动循环', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 10), durationMs: 1000 })],
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 4500)] }],
      collectRows: false,
    });
    expect(result.killed).toBe(false);
    expect(result.actions).toBe(1);
    expect(result.totalDamage).toBe(100);
    expect(result.invalidReason).toContain('输出轴已执行完');
  });

  it('空闲段逐段序号连续递增，不跳号', () => {
    const idle = segment('idle', {
      actor: -1, source: 'idle', componentKey: 'idle:segment',
      component: component('idle:segment', 0), skillTitle: '空闲', skillId: 'idle',
      durationMs: 0, delayMs: 1000,
    });
    const result = simulateRotation({
      segments: [idle, idle, idle, idle, idle], actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1000)] }],
      maxMs: 5000, collectRows: true,
    });
    expect(result.rows).toHaveLength(5);
    expect(result.rows.map(row => row.index)).toEqual([0, 1, 2, 3, 4]);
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
    });
    expect(result.rows[0].actorName).toBe('空闲');
    expect(result.rows[0].damage).toBe(0);
    expect(result.rows[1].startMs).toBe(1000);
    expect(result.rows[1].damage).toBe(1000);
    expect(result.rows[1].enemies[0].enraged).toBe(false);
  });

  it('狂暴阶段按解包血条权重触发，不按固定 50% 生命值', () => {
    const result = simulateRotation({
      segments: [0, 1, 2].map(index => segment(`a${index}`, { component: component(`a${index}`, 25), durationMs: 1000 })),
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('triple', 1000)] }],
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

  it('默认按 10 分钟时限结算，不在时限后继续执行', () => {
    const result = simulateRotation({
      segments: Array.from({ length: 600 }, (_, index) => segment(`a${index}`, {
        component: component(`a${index}`, 10), durationMs: 1000,
      })),
      actors, effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
      collectRows: false,
    });
    expect(result.killed).toBe(false);
    expect(result.actions).toBe(600);
    expect(result.killTimeMs).toBe(600_000);
    expect(result.totalDamage).toBe(60_000);
    expect(result.invalidReason).toContain('10 分钟时限');
    expect(result.finalEnemies[0].hp).toBe(940_000);
  });

  it('时限之后才完成的动作不计入伤害', () => {
    const result = simulateRotation({
      segments: [segment('a', { component: component('a', 100), durationMs: 1000 }), segment('a', { component: component('a', 100), durationMs: 1000 })],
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
    expect(result.solutions[0].killed).toBe(false);
    expect(result.solutions[0].killTimeMs).toBe(1000);
    expect(result.solutions[0].totalDamage).toBe(100);
  });

  it('静态装备/牵绊面板增益计入伤害并在详情列出', () => {
    const baseActor: RotationActorBuild = { ...actors[0] };
    const buffActor: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(actors[0].panel, {
        static: [{ id: 'gear-atk', owner: 0, name: '套装 · 攻击提高', scope: 'self', attributes: { '1001': 5000 } }],
      }),
    };
    const wave = [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 100000)] }];
    const plain = simulateRotation({ segments: [segment('a', { component: component('a', 100), durationMs: 1000 })], actors: [baseActor], effects: [], data, waves: wave });
    const buffed = simulateRotation({ segments: [segment('a', { component: component('a', 100), durationMs: 1000 })], actors: [buffActor], effects: [], data, waves: wave });
    expect(buffed.rows[0].damage).toBeGreaterThan(plain.rows[0].damage);
    expect(buffed.rows[0].damage / plain.rows[0].damage).toBeCloseTo(1.5, 2);
    expect(buffed.rows[0].buffs.map(item => item.name)).toContain('套装 · 攻击提高');
  });

  it('队友命中后触发的全队增益作用于后续命中，并按持续时间过期', () => {
    const panel = actors[0].panel;
    const caster: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(panel, {
        triggers: [{
          trigger: { on: 'hit', action: '普攻', skillId: 's1' },
          buff: { id: 'team-atk', owner: 0, name: '队友 · 全队攻击提高', scope: 'party', attributes: { '1001': 5000 }, durationMs: 4000, maxStacks: 1, stackMode: 'refresh' },
        }],
      }),
    };
    const ally: RotationActorBuild = { ...actors[0], index: 1, name: '队友', buffs: buffSetup(panel) };
    const result = simulateRotation({
      segments: [
        segment('a', { actor: 0, skillId: 's1', kind: '普攻', component: component('a', 100), durationMs: 500 }),
        segment('b', { id: 'b', actor: 1, skillId: 's2', kind: '普攻', panel, component: component('b', 100), durationMs: 500 }),
        segment('c', { id: 'c', actor: 1, skillId: 's3', kind: '普攻', panel, component: component('c', 100), durationMs: 500, delayMs: 4000 }),
      ],
      actors: [caster, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
    });
    expect(result.rows).toHaveLength(3);
    expect(result.rows[0].damage).toBeGreaterThan(0);
    expect(result.rows[1].damage / result.rows[0].damage).toBeCloseTo(1.5, 2);
    expect(result.rows[1].buffs.map(item => item.name)).toContain('队友 · 全队攻击提高');
    expect(result.rows[1].buffs.find(item => item.name === '队友 · 全队攻击提高')?.remainingMs).toBe(3250);
    expect(result.rows[2].damage).toBe(result.rows[0].damage);
    expect(result.rows[2].buffs).toHaveLength(0);
  });

  it('敌方减益/易伤作用于全队后续命中，装备套装事件程序随状态生效并可克隆', () => {
    const panel = actors[0].panel;
    const squad: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(panel, {
        program: {
          triggers: [{
            id: 'set:cast', on: { kind: 'cast', actor: 'main', action: '星鸣技' },
            actions: [{ grant: { id: 'set:status', max: 1, mode: 'refresh', seconds: 10 }, amount: 1 }],
          }],
          bonuses: [
            { source: { id: '19998299', label: '测试套装', level: 4, text: '全队攻击提高' }, status: 'set:status', attributes: { '1001': 5000 }, recipient: 'party' },
            { source: { id: '19998298', label: '测试易伤', level: 4, text: '敌方易伤' }, status: 'set:status', vulnerability: 20, recipient: 'party' },
          ],
        },
      }),
    };
    const ally: RotationActorBuild = { ...actors[0], index: 1, name: '队友', buffs: buffSetup(panel) };
    const input = {
      segments: [
        segment('a', { actor: 0, skillId: 'echo', kind: '星鸣技', component: component('a', 100), durationMs: 1000 }),
        segment('b', { id: 'b', actor: 1, skillId: 'hit', kind: '普攻', panel, component: component('b', 100), durationMs: 1000 }),
      ],
      actors: [squad, ally], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1_000_000)] }],
    };
    const runner = createRotationRunner(input);
    expect(runner.step(input.segments[0]).ok).toBe(true);
    const clone = runner.clone();
    expect(clone.step(input.segments[1]).ok).toBe(true);
    expect(runner.step(input.segments[1]).ok).toBe(true);
    expect(clone.totalDamage).toBe(runner.totalDamage);
    const result = simulateRotation(input);
    const plain = simulateRotation({ ...input, actors: [{ ...actors[0], index: 0 }, ally] });
    expect(result.rows[0].damage).toBeGreaterThan(plain.rows[0].damage);
    expect(result.rows[1].damage).toBe(result.rows[0].damage);
    expect(result.rows[1].buffs.some(item => item.name.includes('测试套装') && item.description?.includes('全队攻击提高'))).toBe(true);
    expect(result.rows[1].buffs.some(item => item.name.includes('测试易伤'))).toBe(true);
  });

  it('自动搜索克隆事件状态后仍保留施放触发的装备增益', async () => {
    const panel = actors[0].panel;
    const actor: RotationActorBuild = {
      ...actors[0],
      buffs: buffSetup(panel, {
        program: {
          triggers: [{ id: 't', on: { kind: 'cast', actor: 'main', action: '星鸣技' }, actions: [{ grant: { id: 's', max: 1, mode: 'refresh', seconds: 20 }, amount: 1 }] }],
          bonuses: [{ source: { id: 'test-set', label: '测试套装', level: 4, text: '' }, status: 's', attributes: { '1001': 5000 } }],
        },
      }),
    };
    const result = await solveRotation({
      segments: [], auto: true,
      actions: [
        segment('a', { skillId: 'echo', kind: '星鸣技', component: component('a', 10), durationMs: 100, cooldownMs: 5000 }),
        segment('b', { skillId: 'hit', kind: '普攻', component: component('b', 100), durationMs: 1000 }),
      ],
      actors: [actor], effects: [], data,
      waves: [{ id: 'w1', name: '第一波', gapMs: 0, enemies: [enemy('e', 1400)] }],
      beamWidth: 4, maxResults: 4,
    });
    const first = result.solutions[0];
    expect(first.order[0]).toBe('a');
    expect(first.killed).toBe(true);
    expect(first.totalDamage).toBe(1400);
    expect(first.killTimeMs).toBe(1100);
  });
});
