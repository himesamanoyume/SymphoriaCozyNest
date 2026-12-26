import { readFileSync } from 'node:fs';
import { combatVersion, equalHitGroups, heroCosts, heroGrades, petSkills } from '../../src/data/combatRules';
import { elementAdvantage } from '../../src/logic/damage';
import { sharedHash } from '../../src/rotation/version';
import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { buildCastPlans } from '../../src/rotation/casts';
import { createRotationRunner, simulateRotation } from '../../src/rotation/engine';
import { solveRotation } from '../../src/rotation/solve';
import { uniqueExtraHits, type HeroSegmentBundle } from '../../src/logic/heroSegments';
import type { HeroSkillsMap } from '../../src/logic/loadout';
import type { RotationData } from '../../src/rotation/types';

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const heroes: HeroSkillsMap = read('hero-skills');
const data: RotationData = read('rotation');
const bundle: HeroSegmentBundle = {
  local: read('hero-damage-local'), formulas: read('hero-formulas'),
  attrs: read('hero-element-attrs'), tree: read('hero-skill-tree'), names: read('hero-element-names'),
};

it('兰香子木棺每三秒一轮，升级不刷新时钟，分支与原始施放互不修改', async () => {
  const hero = heroes['101014'], panel = {1:1000,7:0,8:10000};
  const parsed = compileSkills('101014',hero,{},bundle,2);
  const plans = buildCastPlans(0,parsed,key => ({actor:0,ownerName:hero.name,source:'hero',skillId:key.split(':')[0],skillTitle:hero.name,
    durationMs:1000,chainMs:1000,panel,heroLevel:100,selfMods:{},energyCost:0,cooldownMs:0,energyPool:'hero'}),() => ({}));
  const echo = plans.find(p => p.kind === '星鸣技')!.segment, ult = plans.find(p => p.kind === '星决技')!.segment;
  expect(echo.parts!.every(p => p.component.summonCast)).toBe(true);
  const before = JSON.stringify(ult);
  const input = {segments:[echo],actors:[{index:0,heroId:'101014',name:hero.name,grade:2,level:100,panel,selfMods:{},energyInitial:0}],
    effects:[],data,waves:[{id:'w',name:'测试',gapMs:0,enemies:[{id:'e',name:'目标',category:'普通',elements:['无'],level:100,hp:1e8,maxHp:1e8,
      defense:0,resistance:0,elementResistance:0,toughness:0,toughnessMax:0,canBreak:false,broken:false,brokenUntil:0,enraged:false}]}]};
  const runner = createRotationRunner(input);
  runner.step(echo);
  const branch = runner.clone();
  branch.step({...ult,delayMs:3000});
  const base = runner.finish(), upgraded = branch.finish();
  const ticks = base.rows.filter(r => r.derived === '木棺周期');
  expect(ticks).toHaveLength(18);
  expect([...new Set(ticks.map(r => r.timeMs))]).toEqual([4000,7000,10000,13000,16000,19000]);
  expect(base.actions).toBe(1);
  expect(base.rows.filter(r => r.derived === '木棺冲击')).toHaveLength(2);
  expect(upgraded.actions).toBe(2);
  expect(upgraded.rows.at(-1)?.timeMs).toBe(19000);
  expect(upgraded.rows.filter(r => r.derived === '木棺周期')).toHaveLength(3+5*14);
  expect(upgraded.rows.at(-1)?.energy[0].hero).toBe(12);
  expect(upgraded.rows.at(-1)?.marks.冰).toBe(4);
  expect(upgraded.rows.some(r => r.componentName.includes('星决召唤'))).toBe(false);
  expect(JSON.stringify(ult)).toBe(before);
  expect(simulateRotation({...input,segments:[echo,{...ult,delayMs:3000}],collectRows:false}).totalDamage).toBe(upgraded.totalDamage);
  const hit = {...echo.parts![0],id:'hit',skillId:'other',kind:'普攻',produce:{},consume:{},component:{...echo.parts![0].component,
    key:'other',category:'普攻',name:'普通攻击',summon:false,summonCast:false,coffinCycles:undefined,coffinWave:undefined,hits:1}};
  const delayed = simulateRotation({...input,segments:[echo,ult,{...hit,parts:[hit,{...hit,delayMs:6500}]}]});
  const direct = delayed.rows.filter(row=>row.segmentId==='hit');
  expect(direct.map(row=>row.timeMs)).toEqual([3000,9500]);
  expect(direct[1].marksBefore?.冰).toBe((direct[0].marks.冰??0)+1);
  expect(delayed.rows.filter(r=>r.derived==='木棺周期')).toHaveLength(6*14);
  expect(delayed.rows.every((r,i,rows)=>i===0 || rows[i-1].timeMs<=r.timeMs)).toBe(true);
  const hp = base.rows.filter(r=>r.timeMs===1000).reduce((n,r)=>n+r.damage,0)+1;
  const waves = [{...input.waves[0],gapMs:4000,enemies:[{...input.waves[0].enemies[0],hp,maxHp:hp}]}];
  const gap = simulateRotation({...input,waves:[...waves,input.waves[0]]});
  expect([...new Set(gap.rows.filter(r=>r.derived==='木棺周期').map(r=>r.timeMs))]).toEqual([4000,10000,13000,16000,19000]);
  const auto = await solveRotation({...input,auto:true,segments:[],actors:[{...input.actors[0],energyInitial:100}],actions:[{...echo,energyCost:100}],waves});
  expect(auto.solutions[0]).toMatchObject({killed:true,killTimeMs:4000,order:[echo.id],totalDamage:hp});
  expect(runner.finish()).toEqual(base);
});

it('逐角色核对排轴技能目录：每档可编译、键不重复，合击独立，不使用外部命中轨道', () => {
  const errors: string[] = [];
  for (const [id, hero] of Object.entries(heroes)) for (const level of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    try {
      const levels = Object.fromEntries(hero.skills.map(s => [s.id, Math.min(level, s.levels.length)]));
      const parsed = compileSkills(id, hero, levels, bundle, level % 2 ? 0 : 6);
      const rows = parsed.flatMap(s => s.damage);
      const byKey = new Map(rows.map(d => [d.key, d]));
      if (byKey.size !== rows.length) throw Error('重复动作键');
      if (rows.some(d => d.hitFrames || d.hitEvidence === 'windows' || !Number.isFinite(d.ratio) || !Number.isFinite(d.hits))) throw Error('非本地轨道或非法数值');
      for (const [key, group] of Object.entries(equalHitGroups)) if (key.startsWith(id)) {
        const parts = rows.filter(d => d.block === key);
        expect(parts.map(d => d.nativeElementId)).toEqual(group.elements);
        expect(parts.reduce((n, d) => n + d.hits, 0)).toBe(9);
        expect(parts.every(d => d.hitEvidence === 'ratio' && d.sourceText.includes('推算共9击'))).toBe(true);
      }
      if (id === '101007' || id === '101010') expect(rows.filter(d => d.block === `${id}01:0`).every(d => d.hits < 30)).toBe(true);
      const plans = buildCastPlans(0, parsed, key => {
        const component = byKey.get(key)!;
        const skillId = key.split(':')[0];
        const durationMs = (data.skills[component.nativeSkillId ?? skillId]?.seconds ?? 1) * 1000;
        return { actor: 0, ownerName: hero.name, source: 'hero', skillId, skillTitle: hero.name,
          durationMs, chainMs: durationMs, panel: {}, heroLevel: 100, selfMods: {}, energyCost: 0, cooldownMs: 0, energyPool: 'hero' };
      }, () => ({}));
      if (!plans.some(p => p.auto && p.kind === '普攻')) throw Error('无普攻');
      const joints = plans.filter(p => p.kind === '星结合击');
      if (joints.length !== 1 || joints[0].skillId !== `${id}26`) throw Error(`合击归属 ${joints.map(p => p.skillId)}`);
      for (const plan of plans) if (plan.parts.some(p => p.component.mark && p.component.category !== plan.kind)) throw Error('印记挂错动作');
    } catch (error) { errors.push(`${id} Lv${level}: ${error}`); break; }
  }
  expect(errors).toEqual([]);
}, 30000);

it('差额可由多组混合补齐时不擅自放大单段；仅接受唯一整数解', () => {
  expect(uniqueExtraHits([3, 5, 10, 20], 243)).toBeUndefined();
  expect(uniqueExtraHits([8, 10, 16, 20], 264)).toBeUndefined();
  expect(uniqueExtraHits([6, 10], 16)).toEqual([1, 1]);
  expect(uniqueExtraHits([6, 10], 30)).toBeUndefined();
  expect(uniqueExtraHits([6, 10], 13)).toBeUndefined();
  expect(uniqueExtraHits([31.5], 126.5)).toEqual([4]);
});

it('按 4.1.1 校验共用技能、定弦与克制方向', () => {
  expect(combatVersion).toBe('4.1.1');
  expect(data.source).toMatchObject({ exportVersion: combatVersion, sharedHash });
  expect(Object.keys(heroCosts)).toHaveLength(144);
  expect(heroCosts['10700113']).toEqual({ cooldownMs: 0, energyCost: 100 });
  expect(heroGrades['107001'][4].description).toContain('消耗1枚木印记');
  expect(heroGrades['107001'][3].attributes).toEqual({ 53: 600, 229: 40 });
  expect(elementAdvantage('风', ['冰', '地'])).toBe(2);
  expect(elementAdvantage('风', ['木', '木'])).toBe(-1);
  expect(elementAdvantage('光', ['暗'])).toBe(1);
  expect(elementAdvantage('暗', ['光'])).toBe(1);
});

it('按图鉴物种读取特技与合击槽，共用技能保留各自升级表', () => {
  expect(data.petEnergy!['50000102'].cooldownMs).toBe(18000);
  expect(Object.keys(data.joint!.pets)).toHaveLength(216);
  expect(data.joint!.pets['500297']).toMatchObject({ skillId: '50002305', techniqueId: '50002304' });
  expect(data.joint!.pets['500298']).toMatchObject({ skillId: '50002415', techniqueId: '50002404' });
  expect(data.joint!.pets['500544'].levels).toEqual([1]);
  for (const [id, pet] of Object.entries(data.joint!.pets)) {
    expect(petSkills[id]).toMatchObject({ technique: pet.techniqueId, joint: pet.skillId });
    expect(data.petTechniques![pet.techniqueId]).toHaveLength(5);
    expect(data.petEnergy![pet.techniqueId].max).toBeGreaterThan(0);
  }
  expect(Object.keys(data.joint!.skills)).toHaveLength(214);
  expect(Object.values(data.petTechniques!).flat()).toHaveLength(1070);
  for (const tiers of Object.values(data.petTechniques!)) for (const { parts } of tiers) for (const p of parts) {
    expect(p.ratio).toBeGreaterThan(0);
    expect(Number.isInteger(p.hits) && p.hits > 0).toBe(true);
  }
  expect(data.petTechniques!['50000102'][4].parts[0]).toMatchObject({ hits: 18, ratio: 116.3, nativeElementId: 500001032 });
  expect(data.weakBreak['500001032']).toBe(580);
  expect(data.petTechniques!['50000702'][4].parts[0]).toMatchObject({ hits: 3, ratio: 618.5 });
  expect(data.petTechniques!['50003801'][4].parts.map(p => [p.hits, p.ratio])).toEqual([[2, 324.2], [1, 972.5]]);
  expect(data.petTechniques!['50000202'][4]).toMatchObject({ parts: [], gain: { 水: 1 } });
  expect(heroCosts['10400121'].cooldownMs).toBe(24000);
  expect(data.enemyPhases!['400121']).toMatchObject({ breakDurationMs: 11000, joint: { points: [7000], toughnessRate: 8000 } });
  expect(data.enemyPhases!['400084'].breakDurationMs).toBe(19000);
  expect(data.enemyPhases!['400093'].joint?.points).toEqual([6000]);
  expect(data.enemyPhases!['400068'].joint).toBeUndefined();
  expect(data.enemyPhases!['400121'].rageStages[0].description).not.toContain('吸血');
});
