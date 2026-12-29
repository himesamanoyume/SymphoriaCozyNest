import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { createBattle, type StateChange } from '../../src/combat/engine/events';
import { changeNotes, createJournal } from '../../src/combat/engine/journal';
import { mainSkillIds, mainSkillProgram } from '../../src/combat/rules/mainSkills';
import { teamReplay } from '../../src/combat/replayTeam';
import { DEFAULT_TARGET } from '../../src/logic/damage';
import { data, heroes, bundle } from './fixtures/data';

it('交错组按实际帧顺序记录触发，不得把第二组命中标到首组', () => {
  const log = createJournal({ triggers: [], bonuses: [] });
  log.pair([0, 2], [0, 2, 0, 0, 0].map(index => ({ index })));
  for (let i = 0; i < 5; i++) {
    log.row(i === 4 ? 2 : 0);
    log.hit(i % 4 + 1);
    log.push({ status: 'combo', before: i, after: i + 1, cause: 'grant' });
  }
  expect(log.changes.get(0)?.map(c => [c.localHit, c.after])).toEqual([[1, 1], [2, 3], [3, 4], [4, 5]]);
  expect(log.changes.get(2)?.map(c => [c.localHit, c.after])).toEqual([[1, 2]]);
});

it('注册表只接收本人技能，重复来源不覆盖也不叠加，插入其他来源不改同一条款的状态键', () => {
  const seen = new Set<string>();
  for (const hero of data.heroes) {
    const skills = heroes[hero.id].skills;
    const all = mainSkillProgram(hero, 100, 6, skills);
    expect(mainSkillProgram(hero, 100, 6, [...skills, ...skills, ...heroes['107002'].skills])).toEqual(all);
    createBattle(all.triggers);
    for (const skill of skills) if (mainSkillIds.has(skill.id)) {
      const one = mainSkillProgram(hero, 100, 6, [skill]);
      expect(one.triggers.length, skill.id).toBeGreaterThan(0);
      for (const effect of one.bonuses) expect(all.bonuses).toContainEqual(effect);
      seen.add(skill.id);
    }
  }
  expect(seen).toEqual(mainSkillIds);
});

it('事件明细报告前置拒绝、限次、逐层到期与移除，不改变状态推进', () => {
  const out: StateChange[] = [];
  const battle = createBattle([{ id: 'r', on: { kind: 'hit' }, limit: { oncePer: 'cast' }, when: { marks: '风', atLeast: 1 },
    actions: [{ grant: { id: 'test', mode: 'add', independent: true, max: 3, seconds: 4 }, amount: 1 }] },
  { id: 'stop', on: { kind: 'dodge' }, actions: [{ remove: 'test' }] }], undefined, c => out.push(c));
  const hit = { kind: 'hit' as const, actor: 'main', inventory: { 风: 1 }, cast: 1, time: 0 };
  battle.dispatch({ ...hit, inventory: {} });
  battle.dispatch(hit);
  battle.dispatch(hit);
  battle.dispatch({ ...hit, cast: 2, time: 1 });
  battle.dispatch({ kind: 'dodge', actor: 'main', time: 4.5 });
  expect(out.map(c => [c.cause, c.before, c.after])).toEqual([['reject', 0, 0], ['grant', 0, 1], ['reject', 1, 1], ['grant', 1, 2], ['expire', 2, 1], ['remove', 1, 0]]);
  expect(out[4].time).toBe(4);
  expect(out[0].reason).toBe('风印记需1枚，当前0枚');
  expect(out[2].reason).toBe('次数限制');
  expect(battle.stacks('test')).toBe(0);
});

it('米砂重击第三击后施加荆棘，下一行到期；延后治疗的刷新归属治疗者而非受益者', () => {
  const id = '107002', hero = data.heroes.find(h => h.id === id)!;
  const heavy = compileSkills(id, heroes[id], {}, bundle, 0)[0].damage.find(d => d.nativeElementId === 107002224)!;
  const axis = [0, 24000].map(delayMs => ({ component: heavy, consume: {}, produce: {}, delayMs }));
  const input = { data, hero, heroSkills: heroes, mainIndex: 0, axis, petMap: {}, battle: {}, targetFor: () => DEFAULT_TARGET };
  const team = [id, '108002', '102001'].map(heroId => ({ heroId, grade: 0, level: 100, equipment: [], pet: null }));
  const actual = teamReplay(input, 'page')(team);
  const [first, last] = actual.axisResult.rows;
  expect(first.changes?.find(c => c.source?.id === '10700201')).toMatchObject({ before: 0, after: 1, cause: 'grant', localHit: 3 });
  expect(last.changes?.find(c => c.source?.id === '10700201')).toMatchObject({ before: 1, after: 0, time: 24, cause: 'expire' });
  expect(last.changes?.filter(c => c.source?.member === 1 && c.event === 'heal')).toHaveLength(5);
  expect(changeNotes(first.changes).join('')).toContain('第3击后');
  expect(changeNotes(last.changes).join('')).toContain('到期');
  expect(actual).toEqual(teamReplay(input)(team));
});
