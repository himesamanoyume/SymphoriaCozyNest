import { expect, it } from 'vitest';
import { createBattle, type Event, type Stack, type Trigger } from '../../src/combat/engine/events';

const stack: Stack = { id: 'buff', mode: 'add', max: 4, seconds: 5 };
const rule: Trigger = { id: 'r', on: { kind: 'hit', actor: 'a' }, actions: [{ grant: stack, amount: 1 }] };
const hit: Event = { kind: 'hit', actor: 'a', target: 'enemy', cast: 1, hit: 1 };

it('同一施放的多击、多目标与每次命中限制分别计数；模拟相互独立', () => {
  for (const [oncePer, count] of [['cast', 1], ['hit', 2], ['target', 2]] as const) {
    const battle = createBattle([{ ...rule, limit: { oncePer } }]);
    battle.dispatch(hit);
    battle.dispatch({ ...hit, target: 'other' });
    battle.dispatch({ ...hit, hit: 2 });
    battle.dispatch({ ...hit, actor: 'other', cast: 2 });
    expect(battle.stacks('buff')).toBe(count);
    expect(createBattle([rule]).stacks('buff')).toBe(0);
  }
});

it('独立到期、共享刷新、冷却边界与最大次数', () => {
  for (const independent of [true, false]) {
    const battle = createBattle([{ ...rule, limit: { cooldown: 2, maximum: 2 }, actions: [{ grant: { ...stack, independent }, amount: 2 }] }]);
    for (const time of [0, 1, 2, 5]) battle.dispatch({ ...hit, time });
    expect(battle.stacks('buff')).toBe(independent ? 2 : 4);
    battle.dispatch({ ...hit, time: 7 });
    expect(battle.stacks('buff')).toBe(0);
    expect(() => battle.dispatch({ ...hit, time: 6 })).toThrow(/倒退/);
  }
});

it('复合条件不能借未来事件；没有时间信息时窗口判定未知', () => {
  const battle = createBattle([]);
  const condition = { all: [{ previous: { kind: 'hit' as const, actor: 'a' }, within: 12 }, { not: { event: { actor: 'enemy' } } }] };
  expect(battle.test(condition, hit)).toBe('no');
  battle.dispatch({ ...hit, time: 3 });
  expect(battle.test(condition, hit)).toBe('unknown');
  expect(battle.test(condition, { ...hit, time: 15 })).toBe('yes');
  expect(battle.test(condition, { ...hit, time: 16 })).toBe('no');
});

it('衍生事件按因果顺序执行，防止规则递归', () => {
  const seen: string[] = [];
  const battle = createBattle([rule, { id: 'cast', on: { kind: 'cast' }, actions: [{ emit: { kind: 'hit' } }] }], t => seen.push(t.rule));
  battle.dispatch({ ...hit, kind: 'cast' });
  expect(seen).toEqual(['cast', 'r']);
  expect(() => createBattle([{ ...rule, actions: [{ emit: { kind: 'hit' } }] }]).dispatch(hit)).toThrow(/循环/);
});
