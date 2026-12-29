import { expect, it } from 'vitest';
import { procDistribution } from '../../src/combat/rules/petSecondary';
import { evaluatePetTechnique, petOutputPanel } from '../../src/logic/petOutput';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import type { PetBuildData } from '../../src/logic/petBuild';
import type { PetSkillsMap } from '../../src/logic/team';
import { collectTeamContext } from '../../src/logic/teamSolve';
import { data, heroes, read } from './fixtures/data';

const pets: PetSkillsMap = read('pet-skills'), builds: PetBuildData = read('pet-builds');
const run = (id: string, defense = 500) => evaluatePetTechnique(builds, id, pets[id], undefined, () => ({ ...DEFAULT_TARGET, defense }));

it('每击概率按有限层数合并，和独立枚举结果一致，0次也保留概率质量', () => {
  const chances = [0.1, 0.3, 0.8, 0.2];
  const expected = [0, 0, 0];
  for (let n = 0; n < 16; n++) {
    let p = 1, hits = 0;
    chances.forEach((chance, i) => { const success = !!(n & (1 << i)); p *= success ? chance : 1 - chance; hits += Number(success); });
    expected[Math.min(hits, 2)] += p;
  }
  procDistribution(chances, 2).forEach((p, i) => expect(p).toBeCloseTo(expected[i], 12));
});

it('撕裂之爪只抽三击，特技另行赋予的裂伤完整30跳不产生新的抽取', () => {
  const claws = run('500354').parts.find(p => p.component.name === '撕裂之爪')!;
  expect(claws.outcomes.map(o => o.result.component.hits)).toEqual([1, 2, 3]);
  expect(claws.outcomes.reduce((n, o) => n + o.probability, 0)).toBeCloseTo(1 - 0.8 ** 3);
  const wolf = run('500600').parts.filter(p => p.component.secondary);
  expect(wolf.map(p => p.component.name)).toEqual(['裂伤', '撕裂之爪']);
  expect(wolf[0].component.hits).toBe(30);
  expect(wolf[1].outcomes).toHaveLength(12);
  expect(wolf[1].outcomes.reduce((sum, o) => sum + o.probability, 0)).toBeCloseTo(1 - 0.8 ** 12);
});

it('钢尾按特技实际暴击率取至多三层，燃烧按重复刷新估算，诅咒有完整周期及结束段', () => {
  const monkey = run('500129').parts, crit = monkey[0].outcomes[0].result.critRate;
  expect(monkey.slice(0,3).map(p=>p.component.hits)).toEqual([1,1,1]);
  expect(monkey[3].outcomes.map(o => o.result.component.hits)).toEqual([30, 60, 90]);
  expect(monkey[3].outcomes[2].probability).toBeCloseTo(crit ** 3);
  const fire = run('500611').parts.at(-1)!;
  expect(fire.component.hits).toBe(16);
  expect(fire.outcomes[0].probability).toBeCloseTo(1 - 0.9 ** 9);
  const curse = run('500095').parts;
  expect(curse.slice(0,2).map(p=>p.component.hits)).toEqual([1,3]);
  expect(curse.slice(2).map(p => [p.component.ratio,p.component.hits])).toEqual([[4,5],[12,1]]);
  for (const row of curse.slice(2)) expect(row.outcomes[0].probability).toBeCloseTo(1 - 0.7 ** 4);
});

it('中毒按100%穿透，不当作真实伤害；先前命中叠风舞只影响后续段', () => {
  const a = run('500602', 0), b = run('500602', 9999);
  expect(a.parts[0].damage).toBeGreaterThan(b.parts[0].damage);
  expect(a.parts.at(-1)?.damage).toBe(b.parts.at(-1)?.damage);
  expect(b.parts.at(-1)?.component).toMatchObject({ type: 'normal', element: '无', hits: 30, ratio: 0.4 });
  const poison = run('500897').parts.at(-1)!;
  expect(poison.outcomes).toHaveLength(3);
  expect(poison.outcomes[2].probability).toBeCloseTo(0.15 ** 3);
  for(const [id,cap,hits] of [['500305',10,20],['500306',15,28]] as const) {
    const storm=run(id).parts.filter(p=>!p.component.secondary),panel=petOutputPanel(builds,id)!;
    const atk=storm.flatMap(p=>Array<number>(p.component.hits).fill(p.outcomes[0].result.breakdown.base*100/p.component.ratio));
    expect(atk).toHaveLength(hits+4);
    for(const [i,n] of atk.entries()) expect(n-atk[0]).toBeCloseTo(panel.base[1]*0.012*Math.min(i,cap));
  }
});

it('折光表皮只提供一份带光标签的强度比例，不重复叠加正文增伤', () => {
  const team = ['107001', '107002'].map(heroId => ({ heroId, grade: 0, level: 100, equipment: [], pet: '500206' }));
  const ctx = collectTeamContext(data, team, pets, heroes, 0, builds);
  expect(ctx.mods.overloadElement).toBeUndefined();
  expect(ctx.bundles.filter(b=>b.attributes['1229:38']).map(b=>b.attributes['1229:38'])).toEqual([2200]);
  expect(ctx.mods.overloadDamage).toBeUndefined();
  expect(ctx.petBuffs.flat().filter(b => b.id === '5101311')).toHaveLength(1);
});
