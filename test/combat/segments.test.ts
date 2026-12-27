import { expect, it } from 'vitest';
import { parseSkill } from '../../src/logic/skills';
import { buildSegments, mergeSegments } from '../../src/logic/heroSegments';
import { parseMarks } from '../../src/logic/team';
import { bundle, heroes } from './fixtures/data';
import { hitSequence } from '../../src/combat/formulas/hits';
import { compileSkills } from '../../src/combat/axisCompiler';
import { referenceGap } from '../../src/combat/engine/actionEvidence';

it('交叉换级时突刺取触发页倍率，补齐的单击不会额外生成参考行',()=>{
  const id='199001';
  const skills=compileSkills(id,heroes[id],{'19900101':2,'19900112':12},bundle,6);
  const rows=skills.flatMap(s=>s.damage).filter(d=>d.tag==='突刺');
  expect(rows.map(d=>[d.key,d.ratio,d.hitFrames,d.reference])).toEqual([
    ['19900101:3',16.5,[9],undefined],['19900112:1',31.5,[9],undefined],
  ]);
});

it('全部角色参考行指向独立多击，定弦隐藏的形态不留孤立合计；单次倍率与持续跳数不相乘生成合计',()=>{
  for(const [id,hero] of Object.entries(heroes)) for(const grade of [0,4,6]) {
    for(const skill of compileSkills(id,hero,{},bundle,grade)) {
      const rows=skill.damage;
      for(const ref of rows.filter(d=>d.reference)) {
        const parts=rows.filter(d=>(d.referenceKey??d.block)===ref.key);
        expect(parts.reduce((sum,d)=>sum+d.hits,0),ref.key).toBeGreaterThan(1);
        expect(referenceGap(ref,rows),ref.key).toBeUndefined();
        expect(parts.some(d=>d.reference||d.mark||d.castOnly||d.inactiveVariant)).toBe(false);
      }
      for(const part of rows.filter(d=>d.referenceKey)) expect(rows.some(r=>r.reference&&r.key===part.referenceKey)).toBe(true);
      if(skill.id==='10101401') expect(rows.find(d=>d.key==='10101401:heavy')).toMatchObject({reference:true,ratio:126});
      if(skill.id==='19900813') expect(rows.find(d=>d.key==='19900813:1')?.referenceKey).toBeUndefined();
      if(skill.id==='10800301') expect(rows.find(d=>d.key==='10800301:5')?.referenceKey).toBeUndefined();
    }
  }
});

it('非连续命中序号不补虚构的中间击', () => {
  expect(hitSequence('入场技 hit2/4~6')).toEqual([2, 4, 5, 6]);
  expect(hitSequence('重击 hit2~4/6~8')).toEqual([2, 3, 4, 6, 7, 8]);
  expect(hitSequence('hit1/1~3')).toBeUndefined();
  expect(compile('10900221').rows.find(d => d.nativeElementId === 109002363)?.hits).toBe(4);
});

it('原生窗口与本级总倍率同时吻合，不按标签命中上限或重复形态计数', () => {
  for (const level of [1, 6, 12]) for (const [skill, count] of [['11200112', 6], ['10300213', 25], ['10200101', 23], ['10200113', 12]] as const) {
    const { text, rows } = compile(skill, level);
    const children = rows.filter(r => r.block === text.damage[0].key);
    expect(children.every(d => d.hitFrames ? d.hitEvidence==='windows' && d.hitFrames.length===d.hits : d.hitEvidence==='ratio'), `${skill}@${level}`).toBe(true);
    expect(children.reduce((n, d) => n + d.hits, 0), `${skill}@${level}`).toBe(count);
    expect(Math.abs(children.reduce((n, d) => n + d.hits * d.ratio, 0) - text.damage[0].ratio)).toBeLessThanOrEqual(0.501);
  }
});

it('接触窗按整组同等级倍率复核，不把卡塔露末段扩成11击', () => {
  for (let level = 1; level <= 12; level++) for (const [skill, hits] of [
    ['10800512', [6, 4, 3]], ['10800513', [1, 2, 4]], ['10800312', [3, 3, 5]], ['19900112', [5, 4]],
  ] as const) {
    const { text, rows } = compile(skill, level);
    const children = rows.filter(d => d.block === text.damage[0].key);
    expect(children.map(d => d.hits), `${skill}@${level}`).toEqual(hits);
    if (skill==='10800512' || skill==='19900112') expect(children.map(d=>d.hitFrames?.length)).toEqual(hits);
    expect(children.every(d => d.hitFrames ? d.hitEvidence==='windows' && d.hitFrames.length===d.hits : d.hitEvidence === 'ratio' || d.hitEvidence === 'label')).toBe(true);
  }
});
it('多倍率普攻不能把整套伤害强塞给其中一段，强化普攻另列终结段', () => {
  for (let level = 1; level <= 12; level++) {
    for (const id of ['10100701', '10700201', '10900201', '11100101', '11200101']) {
      const {rows, text} = compile(id, level);
      const parts = rows.filter(d => d.block === `${id}:0`);
      expect(parts.length).toBeGreaterThan(1);
      expect(Math.abs(parts.reduce((sum,d) => sum+d.hits*d.ratio,0)-text.damage[0].ratio)).toBeLessThanOrEqual(0.501);
      expect(parts.every(d => d.hits <= 15 && (!d.hitFrames || d.hitFrames.length===d.hits))).toBe(true);
    }
    const ruby = compile('10300201', level).rows;
    expect(ruby.filter(d => d.nativeLabel?.includes('爆发普攻')).map(d => d.hits)).toEqual([3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4]);
    expect(compile('10101013', level).rows.filter(d => d.block === '10101013:0').map(d => d.hits)).toEqual([5, 4, 3]);
  }
});

function compile(id: string, level = 12, grade = 0) {
  const heroId = id.slice(0, 6);
  const hero = heroes[heroId];
  const skill = hero.skills.find(s => s.id === id)!;
  const text = parseSkill(skill, skill.levels.find(l => l.level === level)!.description, level);
  const native = buildSegments(heroId, id, level, text, bundle, hero.name, grade);
  return { text, rows: mergeSegments(text, native, bundle, grade) };
}

it('米砂的治疗不参与伤害匹配，星决技按五次攻击结算并应用一定弦', () => {
  const { text, rows } = compile('10700213');
  expect(text.heal).toContainEqual(expect.objectContaining({ ratio: 12.6, basis: 'MAXHP' }));
  const attacks = rows.filter(d => !d.reference && d.type === 'normal');
  expect(attacks).toHaveLength(1);
  expect(attacks[0]).toMatchObject({ ratio: 262.5, hits: 5, nativeElementId: 107002290 });
  const revised = compile('10700213', 12, 1).rows.find(d => d.key === attacks[0].key);
  expect(revised).toMatchObject({ ratio: 294, hits: 5, formula: { gradeBonusBp: 1200 } });
});

it('或至多保留两种候选；获得两种印记不产生消费', () => {
  expect(parseMarks('获得1枚木印记与1枚风印记').consumes).toEqual({});
  expect(compile('10700313').rows.filter(d => d.type === 'overload').map(d => d.element)).toEqual(['水', '木']);
});

it('全部技能等级：机制段不被原生攻击覆盖，负值、未知配置和治疗不参与攻击', () => {
  const issues: string[] = [];
  for (const hero of Object.values(heroes)) for (const skill of hero.skills) for (const rec of skill.levels) {
    const { text, rows } = compile(skill.id, rec.level);
    for (const d of text.damage.filter(d => d.key.includes(':mark:'))) {
      if (rows.find(row => row.key === d.key) !== d) issues.push(`${d.key}@${rec.level}`);
    }
    for (const row of rows.filter(d => d.native)) {
      const config = bundle.formulas!.elements[row.nativeElementId!];
      if (!config || config.unresolved || config.type === 5 || row.ratio <= 0) issues.push(`${row.key}@${rec.level}`);
    }
  }
  expect(issues).toEqual([]);
});
