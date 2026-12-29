import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { actionOf } from '../../src/combat/engine/casts';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { continuations, longPresses } from '../../src/combat/rules/continuations';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { bundle, data, heroes } from './fixtures/data';

function setup(id: string, grade = 0) {
  const skills = compileSkills(id, heroes[id], {}, bundle, grade);
  const parts = skills.flatMap(s => s.damage).filter(d => !d.reference && !d.mark && !d.secondary);
  const row = (key: string) => {
    const component = parts.find(d => d.key === id + key || d.block === id + key || actionOf(d) === key)!;
    expect(component, id + key).toBeDefined();
    return { component, produce: {}, consume: {} };
  };
  const run = (keys: string[]) => {
    const axis = keys.map(row);
    const ledger = mainLedger(axis, { 地: 2 }, id, grade);
    const choice = continuations(skills, ledger.rows).get(keys.length - 1);
    if (choice) {
      const full = mainLedger([...axis, ...choice.parts.map(component => ({ component, consume: {}, produce: {} }))], { 地: 2 }, id, grade);
      expect(full.blockedRows).toEqual([]);
    }
    return choice?.parts;
  };
  return { skills, run, row };
}

it('可选跳段由最后的合法动作决定，合击、失败的突刺不会给出建议，选择后才结算实际命中组', () => {
  expect(setup('101007').run(['精准防御'])?.[0].nativeSkillId).toBe('10100703');
  expect(setup('101010').run(['完美招架'])?.[0].nativeSkillId).toBe('10101003');
  expect(setup('101010').run(['星鸣技', '01:4'])?.[0].nativeSkillId).toBe('10101003');
  expect(setup('112001').run(['极限反击'])?.map(d => d.nativeElementId)).toEqual([112001005, 112001006]);
  expect(setup('109001').run(['星携技', '21:1'])?.[0].nativeSkillId).toBe('10900104');
  expect(setup('199001').run(['星鸣技', '12:1'])?.[0].nativeSkillId).toBe('19900103');
  expect(setup('199001').run(['12:1'])).toBeUndefined();
  expect(setup('199003').run(['星决技'])?.map(d => d.hits)).toEqual([1, 1, 3]);
  expect(setup('199003').run(['星结合击'])).toBeUndefined();
  expect(setup('109002').run(['星携技'])?.[0].basicStage).toBe(5);
  for (const key of ['星鸣技', '01:seg:2']) {
    const water = setup('108002');
    const parts = water.run([key])!;
    expect(parts.map(d => d.nativeElementId)).toEqual([108002238, 108002251]);
    const ledger = mainLedger([water.row(key), water.row('01:seg:5')], {}, '108002', 0);
    expect(ledger.rows[1].note).toContain('加快蓄力');
  }
});

it('流水之灵只由紧接普三、星鸣的二段或三段第五击授予，手填印记独立于减防',()=>{
  const id='108002',{row}=setup(id);
  const hero=data.heroes.find(h=>h.id===id)!;
  const axis=[row('01:seg:5'),row('01:seg:7')];
  for(const before of [undefined,'星鸣技','01:seg:2'])for(const manual of [false,true]){
    const first=manual?{...axis[0],produce:{水:2}}:axis[0];
    const result=teamReplay({data,hero,heroSkills:heroes,mainIndex:0,petMap:{},axis:[...before?[row(before)]:[],first,axis[1]],
      battle:{},targetFor:()=>DEFAULT_TARGET})([{heroId:id,grade:0,level:100,equipment:[],pet:null}]).axisResult;
    expect(result.production.水??0).toBe(manual?2:before?1:0);
    expect((result.rows.at(-1)!.snapshot!.mods.defenseReduction??0)>0).toBe(!!before);
  }
});

function press(id: string, grade = 0) {
  const { skills } = setup(id, grade);
  const all = skills.flatMap(s => s.damage);
  return (keys: string[], delayMs = 0) => {
    const axis = keys.map((key, i) => ({ component: all.find(d => d.key === id + key)!, consume: {}, produce: {}, delayMs: i === keys.length - 1 ? delayMs : 0 }));
    const run = (entries: typeof axis) => mainLedger(entries, {}, id, grade);
    const rows = run(axis).rows;
    const choice = longPresses(skills, rows).get(axis.length - 1);
    if (!choice) return [];
    const replay = run([...axis, ...choice.parts.map(component => ({ component, consume: {}, produce: {}, delayMs: 0 }))]);
    expect(replay.blockedRows).toEqual([]);
    return choice.parts.map(d => d.key.slice(6));
  };
}

it('长按只补剩余攻击组；芃芃可中途转派生，小玉结缘切换形态后按一轮结算，不代付风', () => {
  const boxing = press('101007');
  expect(boxing(['01:seg:7'])).toEqual(['01:seg:11', '01:seg:16', '01:seg:14']);
  expect(boxing(['01:seg:14'])).toEqual([]);
  expect(setup('101007').run(['01:seg:7'])?.length).toBe(3);
  const bond = press('101010');
  const heavy = ['01:seg:13', '01:seg:14'];
  expect(bond(heavy.slice(0, 1))).toEqual(heavy.slice(1));
  expect(bond(heavy)).toEqual(heavy);
  // 一轮完整重击为 15%×5 + 35%×2，三轮已达到 100 点，第四轮普通重击会被拒绝。
  const chain = bond([...heavy, ...heavy, ...heavy]);
  expect(chain).toEqual(['01:seg:0', '01:seg:3', '01:seg:1', '01:seg:2', '01:seg:4', '01:seg:17', '01:5']);
  expect(bond([...heavy, ...heavy, ...heavy, ...chain.slice(0, 4)])).toEqual(chain.slice(4));
  expect(bond([...heavy, ...heavy, ...heavy, chain[0]], 10000)).toEqual([]);
});

it('红宝石长按读取实付、跳段、弹药余量和闪击时限，不从星决名字或未付超限猜测', () => {
  const ruby = press('103002');
  expect(ruby(['01:reload'])).toEqual(['01:burst:1']);
  expect(ruby(['01:reload', '01:burst:1'])).toEqual([]);
  expect(ruby(['01:reload', '01:seg:5'], 4000)).toEqual([]);
  const ult = setup('103002').row('星决技').component.key.slice(6);
  expect(ruby([ult, '13:mark:火'])).toEqual([]);
  const paid = ['01:reload', ult, '13:mark:火'];
  expect(ruby(paid)).toHaveLength(12);
  const later = press('103002', 1);
  expect(later(paid)).toEqual(Array.from({ length: 6 }, (_, i) => `01:burst:${i + 7}`));
  expect(later([...paid, '01:burst:7', '01:seg:5'])).toHaveLength(5);
});

it('芃芃自动第二段与手填第二段均按本体逐击继承枫糖连击，不让附伤再派生', () => {
  const id = '101007', { skills, row } = setup(id);
  const first = row('普攻');
  const second = skills[0].damage.filter(d => d.nativeSkillId === '10100702').map(component => ({ component, consume: {}, produce: {} }));
  const run = (axis: ReturnType<typeof row>[]) => teamReplay({ data, hero: data.heroes.find(h => h.id === id)!, heroSkills: heroes,
    mainIndex: 0, axis, battle: {}, targetFor: () => DEFAULT_TARGET, petMap: {} })([id, '199008'].map(heroId => ({ heroId, grade: 1, level: 100, pet: null, equipment: [] })));
  const a = run([first]), b = run([first, ...second]);
  expect(a.score).toBe(b.score);
  expect(a.axisResult.rows.filter(r => r.derived === '继承连击')).toHaveLength(3);
  expect(a.ctx.memberLayerInputs[0].casts).toBe(2);
});
