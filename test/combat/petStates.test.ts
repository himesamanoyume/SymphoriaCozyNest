import { expect, it } from 'vitest';
import { petStateText, petStates, staggerStacks } from '../../src/combat/rules/petStates';
import { techniqueHits } from '../../src/combat/rules/petHits';
import { attackDownText, petAttackDown } from '../../src/combat/formulas/petAttackDown';
import { petAfterHit } from '../../src/combat/formulas/petAfterHit';
import { petSkillEffects } from '../../src/logic/petEffects';
import { resolvedReduction, resolvedVulnerability } from '../../src/logic/effects';
import { petPayment } from '../../src/combat/rules/petPayment';
import type { PetOpening } from '../../src/combat/rules/petOpening';
import { evaluatePetTechnique, petOutputPanel } from '../../src/logic/petOutput';
import { petTeamBuffs, petTechniques, type PetSkillsMap } from '../../src/logic/team';
import type { PetBuildData } from '../../src/logic/petBuild';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { read } from './fixtures/data';

const pets: PetSkillsMap = read('pet-skills'), builds: PetBuildData = read('pet-builds');
const skill = (id: string) => petTechniques(pets[id])[0];
const run = (id: string, strengthTiming?: PetOpening['strengthTiming']) => evaluatePetTechnique(builds, id, pets[id], undefined,
  () => DEFAULT_TARGET, { attributes: {}, allElement: 0, payment: petPayment(skill(id), builds.pets[id], { 火: 1 }), strengthTiming });

it('尾火羊与炎灼角羊按正文后置，提前生效的两种假设只放大对应阶段，不把4.5%发给搭档', () => {
  for (const id of ['500038', '500039']) {
    const normal = run(id), middle = run(id, 'beforePayment'), early = run(id, 'beforeTechnique');
    expect(normal.parts.map(p => p.component.hits)).toEqual(id === '500038' ? [2, 1, 1, 6] : [1,1,1,1,1,1,6]);
    if(id==='500039')expect(normal.parts.slice(0,5).map(p=>p.component.nativeElementId)).toEqual([500039003,500039003,500039004,500039004,500039004]);
    expect(normal).toEqual(run(id, 'afterPayment'));
    expect(middle.parts[0]).toEqual(normal.parts[0]);
    expect(early.parts[0].damage).toBeGreaterThan(normal.parts[0].damage);
    const panel = petOutputPanel(builds, id)!;
    for (const index of [normal.parts.length - 2, normal.parts.length - 1]) {
      const factor = (out: typeof normal) => out.parts[index].outcomes[0].result.breakdown.strength;
      expect(factor(middle) - factor(normal)).toBeCloseTo(panel.base['229'] * 0.045 / 100);
      expect(factor(early)).toBe(factor(middle));
    }
    expect(petTeamBuffs(pets[id], {}, { data: builds, profile: builds.pets[id] })).toEqual([]);
    expect(petStateText(skill(id))).toContain('灼烧沿用超限快照');
  }
  expect(run('500037', 'beforeTechnique')).toEqual(run('500037'));
});

it('架势增幅仅列作用对象，不能转为敌方易伤或额外触发破架势', () => {
  for (const [id, element, percent] of [['500319', '暗', 12.5], ['500320', '暗', 18.8], ['500321', '暗', 25], ['500468', '地', 25]] as const) {
    const s = skill(id);
    expect(petStates[s.id]).toMatchObject({ target: 'enemy', element, percent, trigger: 'hit' });
    expect(petStateText(s)).toContain(`${element}属性攻击`);
    expect(petStateText(s, false)).toContain('没有可破坏');
    expect(run(id).parts[0].outcomes[0].result.breakdown.other).toBe(1);
  }
  expect(run('500092').parts.map(p => [p.component.hits, p.component.ratio])).toEqual([[6, 349]]);
  expect(petStateText(skill('500110'))).toContain('生命比例未知');
  expect(petStateText(skill('500814'))).toContain('末段砸地');
  expect(petStateText(skill('500353'))).toContain('自身攻击前');
  expect(petStateText({ ...skill('500319'), descriptions: [[]] })).toContain('未确认命中');
});

it('蓝结晶只读冰刺命中及来源常驻攻击，五次恶灵摄取只降攻一次，均不提供减防或易伤', () => {
  for (const id of ['500714','500715','500750']) {
    const s = skill(id), source = petSkillEffects.get(s.id)!;
    const fixed = id === '500750';
    expect(petAttackDown(s, { 1: 500 })).toMatchObject({ percent: fixed ? 2.5 : 4.096, seconds: 16 });
    expect(petAttackDown(s, { 1: 10000 })?.percent).toBe(fixed ? 2.5 : 15);
    expect(petAttackDown(s, {})?.percent).toBe(fixed ? 2.5 : undefined);
    expect(resolvedReduction(source, 5)).toBe(0);
    expect(resolvedVulnerability(source, { targetKind: 'hero', targetElements: [], sourceBase: {}, sourceTotal: {} })).toEqual({ all: 0, elements: {} });
    const panel = petOutputPanel(builds, id)!;
    const expected=fixed?2.5:Number((Math.min(1500,150+panel.totals[1]*5192/10000)/100).toFixed(2));
    expect(attackDownText(s, panel.totals)).toContain(`降低 ${expected}%`);
    expect(petTeamBuffs(pets[id], {}, { data: builds, profile: builds.pets[id] }).some(b => b.id === s.id)).toBe(false);
    if (!fixed) {
      const miss = { ...s, descriptions: [[]] };
      // 缺档时不能套用五档特技的预编译倍率。
      expect(techniqueHits(miss)).toBe(0);
      expect(petAttackDown(miss, panel.base)).toBeUndefined();
    }
  }
});

it('野性撕咬逐击截断，影蝠九击禁用，裂伤及付费风超限读取吸血属性', () => {
  expect(petAfterHit('5101210', [])).toBeUndefined();
  for (const id of ['500120', '500132', '500360', '500573', '500574', '500575']) {
    const payment = petPayment(skill(id), builds.pets[id], { 风: 1 });
    const result = evaluatePetTechnique(builds, id, pets[id], undefined, () => DEFAULT_TARGET, { attributes: {}, allElement: 0, payment });
    const copy = structuredClone(result);
    const allowed=result.parts.filter(p=>p.component.nativeElementId!==500575000);
    const damage = allowed.reduce((s, p) => s + p.damage, 0);
    let exact=0;
    for(const p of allowed)for(const {probability,result:r} of p.outcomes){
      const n=r.component.hits;
      const normal=Math.max(1,Math.floor(r.normal*7/(100*n))),critical=Math.max(1,Math.floor(r.critical*7/(100*n)));
      exact+=n*probability*(normal*(1-r.critRate)+critical*r.critRate);
    }
    expect(petAfterHit('5101210', result.parts)).toMatchObject({damage,amount:Math.round(exact)});
    if(id==='500575')expect(allowed.map(p=>p.component.hits)).toEqual([1,30]);
    else expect(damage).toBe(result.total);
    expect(result).toEqual(copy);
  }
});

it('吸血逐击分普通和暴击保底，不对合计乘七个百分点',()=>{
  const p=run('500132').parts[0],outcome=p.outcomes[0];
  const take=(normal:number,critical:number,critRate:number)=>petAfterHit('5101210',[{...p,outcomes:[{...outcome,probability:1,
    result:{...outcome.result,normal:normal*3,critical:critical*3,critRate}}]}])?.amount;
  expect(take(1,2,.5)).toBe(3);
  expect(take(28,56,.5)).toBe(6);
  expect(take(99,198,0)).toBe(18);
});

it('铁蹄按一次施放共享的分支计算至少一次暴击；不合并地震波的目标易伤，不可破时不估算', () => {
  for (const id of ['500467', '500468']) {
    const parts = run(id).parts;
    const part = parts[0], branch = part.outcomes[0];
    expect(petAfterHit('5101218', parts, false)).toBeUndefined();
    const group = { ...part, component: { ...part.component, hits: 2 }, outcomes: [0, 0.5].map(critRate => ({
      ...branch, probability: 0.5, result: { ...branch.result, critRate },
    })) };
    expect(petAfterHit('5101218', [group, group])).toMatchObject({ chance: 0.5 * (1 - 0.5 ** 4), percent: 30, seconds: 5 });
    expect(petAfterHit('5101218', parts)?.text).toContain('只提高本奇波');
  }
});

it('无坚不摧按已发生的直接命中而非施放次数叠层，四矛四层、七矛封顶五层', () => {
  expect(staggerStacks(0).layers).toBe(0);
  for (const id of ['500079', '500080', '500081']) {
    const count = staggerStacks(techniqueHits(skill(id)));
    expect(count.layers).toBe(id === '500081' ? 5 : 4);
    expect(count.reason).toContain(id === '500081' ? '15%' : '12%');
  }
});
