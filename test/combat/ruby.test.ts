import { expect, it } from 'vitest';
import { compileSkills, resolveAxis } from '../../src/combat/axisCompiler';
import { axisFacts, mainLedger } from '../../src/combat/engine/axisFacts';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { rubyWindows } from '../../scripts/client/ruby-windows.mjs';
import { bundle, heroes, data } from './fixtures/data';
import { readFileSync } from 'node:fs';

const id = '103002', hero = data.heroes.find(h => h.id === id)!;
function ruby(grade: number, level = 12) {
  const skills = compileSkills(id, heroes[id], { '10300201': level }, bundle, grade);
  const all = skills.flatMap(s => s.damage);
  const row = (suffix: string) => ({ component: all.find(d => d.key === id + suffix)!, consume: {}, produce: {} });
  const chain = all.filter(d => d.rubyStage).map(component => ({ component, consume: {}, produce: {} }));
  return { skills, row, chain };
}

it('十二级逐档：十二个动作共42击，前六段各3击、后六段各4击，终结段用独立倍率，六定弦仅乘一次', () => {
  for (let level = 1; level <= 12; level++) for (const grade of [0, 6]) {
    const { chain, row } = ruby(grade, level);
    expect(chain.map(r => r.component.rubyStage)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(axisFacts(chain)).toMatchObject({ casts: 12, hits: 42 });
    expect(chain.map(r => r.component.nativeSkillId)).toEqual(Array.from({ length: 12 }, (_, i) => String(10300201 + Math.floor(i / 3))));
    expect(chain.at(-1)!.component.nativeElementId).toBe(103002140);
    expect(chain.reduce((n, r) => n + r.component.hits * r.component.ratio, 0)).toBeCloseTo(row('01:1').component.ratio * (grade === 6 ? 1.15 : 1), 6);
  }
});

it('实付才能跳到第七段；跳段不消耗弹药，闪击保留段号，终结后不得续接', () => {
  for (const grade of [0, 1, 6]) {
    const { chain, row, skills } = ruby(grade);
    const trigger = skills.find(s => s.id === '10300212')!.damage.filter(d => d.block === '10300212:0')
      .map(component => ({ component, consume: {}, produce: {} }));
    const flash = skills[0].damage.find(d => d.category === '闪击' && !d.reference)!;
    const valid = chain.slice(grade ? 6 : 0);
    const axis = [row('01:reload'), ...trigger, row('12:mark:火'), chain[11], valid[0], { component: flash, produce: {}, consume: {} }, ...valid.slice(1), chain[11]];
    const result = teamReplay({ data, hero, heroSkills: heroes, mainIndex: 0, axis, petMap: {}, battle: {}, targetFor: () => DEFAULT_TARGET })([
      { heroId: id, grade, level: 100, equipment: [], pet: null },
    ]);
    expect(result.blockedRows.map(r => r.line)).toEqual([trigger.length + 3, axis.length]);
    const executed = result.axisResult.rows.filter(r => r.component.rubyStage && !r.skipped);
    expect(executed.map(r => r.component.rubyStage)).toEqual(valid.map(r => r.component.rubyStage));
    expect(executed[0].note).toContain('剩余12发');
    expect(executed.at(-1)!.note).toContain('终结');
    if (grade === 6) expect(result.axisResult.final!.panel['29'] - executed[0].snapshot!.panel['29']).toBe(6 * 60);
    const single = mainLedger([row('01:reload'), chain[1], chain[0], chain[1]], {}, id, grade);
    expect(single.blockedRows.map(r => r.line)).toEqual([2, 4]);
    expect(single.rows[2].note).toContain('剩余0发');
  }
});

it('重击后四秒只约束首发，实付跳段窗口在十五秒结束，不打断已开始的连段', () => {
  const { row, chain } = ruby(1);
  const reload = row('01:reload'), echo = row('12:seg:0'), paid = row('12:mark:火');
  const run = (axis: ReturnType<typeof row>[]) => mainLedger(axis, {}, id, 1);
  const at = (item: ReturnType<typeof row>, delayMs: number) => ({ ...item, delayMs });
  expect(run([reload, at(chain[0], 3999)]).valid).toBe(true);
  expect(run([reload, at(chain[0], 4000)]).blockedRows[0].reason).toContain('4秒');
  expect(run([reload, reload, at(chain[0], 3999), at(chain[1], 1)]).valid).toBe(true);
  expect(run([reload, echo, paid, at(chain[6], 14999), at(chain[7], 1)]).valid).toBe(true);
  expect(run([reload, echo, paid, at(chain[6], 15000), chain[0]]).blockedRows.map(r => r.line)).toEqual([4]);
  expect(run([reload, echo, paid, at(reload, 15000), chain[0]]).valid).toBe(true);
});

it('星决无限弹药按同次实付枚数估算，二定弦逐枚加两秒；火附伤和之后的星鸣不重复延长', () => {
  for (const grade of [0, 2]) {
    const { skills, row, chain } = ruby(grade);
    const ult = skills.find(s => s.id === '10300213')!.damage.filter(d => d.block === '10300213:0')
      .map(component => ({ component, consume: {}, produce: {} }));
    const fire = row('13:mark:火'), thunder = row('13:mark:雷');
    const r = mainLedger([...ult, fire, thunder, ...ult, thunder, chain[grade ? 6 : 0]], { 火: 1, 雷: 2 }, id, grade);
    const paid = r.rows.filter(x => x.component.mark);
    const per = grade ? 7 : 5;
    expect(paid.map(x => x.note?.match(/按(\d+)秒无限弹药/)?.[1])).toEqual([`${per}`, `${per * 2}`, `${per}`]);
    expect(r.rows.at(-1)?.note).toContain(`${per}秒无限弹药`);
    expect(r.rows.filter(x => x.derived === '火印记灼烧')).toHaveLength(1);
    const empty = mainLedger([...ult, fire, thunder, chain[0]], {}, id, grade);
    expect(empty.rows.at(-1)?.blocked).toBeTruthy();
  }
});

it('本体手填与独立超限共用实付上限；分组、附伤、合击和无窗口扣费不额外授予弹药', () => {
  const { row, chain } = ruby(2);
  const first = { ...row('13:seg:0'), consume: { 火: 3, 木: 2 } };
  const later = { ...row('13:seg:1'), consume: { 火: 1, 雷: 1 } };
  const fire = row('13:mark:火'), thunder = row('13:mark:雷');
  const opening = { 火: 5, 雷: 5, 木: 5 };
  for (const axis of [[first, later], [first, later, fire, thunder], [row('13:seg:0'), fire, later, thunder]]) {
    const result = mainLedger([...axis, chain[6]], opening, id, 2);
    expect(result.paid).toEqual({ 火: 1, 雷: 1 });
    expect(result.rows.filter(r => r.signal?.kind === 'refill')).toHaveLength(2);
    expect(result.rows.at(-1)?.note).toContain('14秒无限弹药');
    expect(result.rows.find(r => r.parent === axis.indexOf(later))?.skipped).toBeUndefined();
  }
  expect(first.consume).toEqual({ 火: 3, 木: 2 });
  const both = mainLedger([later, chain[6]], opening, id, 2);
  expect(both.rows[0].note).toContain('补充24发');
  const partial = mainLedger([later, chain[6]], { 雷: 1 }, id, 2);
  expect(partial.paid).toEqual({ 雷: 1 });
  expect(partial.rows[1].note).toContain('7秒无限弹药');
  for (const key of ['12:1', '21:seg:2', '01:seg:2']) {
    const result = mainLedger([{ ...row(key), consume: { 雷: 1 } }, row('12:seg:0'), chain[6], chain[0], chain[1]], opening, id, 2);
    expect(result.paid).toEqual({ 雷: 1 }); // 旧轴手填的通用扣费保留，但并非角色技能的实付
    expect(result.rows[0].signal).toBeUndefined();
    if (key === '21:seg:2') {
      // 极限反击命中自带一发，不是实付赠送的十二发，也不允许跳段。
      expect(result.rows[2].blocked).toContain('应为第1段');
      expect(result.rows[3].note).toContain('剩余0发');
    } else expect(result.rows[2].blocked).toContain('可用弹药');
    expect(result.rows[4].blocked).toContain('可用弹药');
  }
});

it('旧键按原来的三击和四击读取，不混入新十二段或改写分享轴', () => {
  const { skills } = ruby(0);
  const saved = ['reload', 'seg:0', 'reload', 'seg:1'].map((suffix, i) => ({ id: String(i), componentKey: `10300201:${suffix}`,
    hits: 1, groupId: null, consume: {}, produce: {} }));
  const copy = structuredClone(saved);
  const resolved = resolveAxis(saved, skills);
  expect(resolved.unresolvedAxis).toEqual([]);
  expect(mainLedger(resolved.axisEntries, {}, id, 0).rows.map(r => r.component.hits)).toEqual([0, 3, 0, 4]);
  expect(saved).toEqual(copy);
});

it('并列形态窗口、播放器编号或客户端倍率变化时拒绝沿用旧连段', () => {
  const wiki = JSON.parse(readFileSync('data-wiki/hero-damage.json', 'utf8'));
  const forms = JSON.parse(readFileSync('data-wiki/form-tracks.json', 'utf8')).tracks;
  const groups = wiki.heroes[id].skills['10300201'].levels[12].groups;
  const run = () => rubyWindows(groups, 12, bundle.formulas, (g: { s: string; el: number }) => forms[`10300201:${g.s}:${g.el}`].frames);
  expect(run()).toHaveLength(12);
  const track = forms['10300201:10300203:103002139'].frames;
  track[0][2] = '1';
  expect(run).toThrow(/接触窗|第7段/);
  track[0][2] = '7';
  track[0][0] = track[1][0];
  expect(run).toThrow(/接触窗/);
  track[0][0] = 17;
  groups.find((g: { el: number }) => g.el === 103002139).r++;
  expect(run).toThrow(/公式/);
});
