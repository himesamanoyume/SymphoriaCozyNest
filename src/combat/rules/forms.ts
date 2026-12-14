import type { AxisEntry } from '../../logic/axis';
import type { FormRule, HeroAction } from '../engine/heroActions';
import { actionOf, castSequence } from '../engine/timeline';

/** 同一施放的派生段共用一次许可；每次轴重放独立创建，未知持续时间不补轮转。 */
export function createFormRule(hero: string, grade: number, entries: readonly AxisEntry[]): FormRule | undefined {
  if (!['108001', '101010', '109002'].includes(hero)) return;
  const casts = castSequence(entries.map(e => e.component));
  let charge = 0, bonded = false, ready = false, permitted = -1;
  let fireSource: 'fifth' | 'heavy' | undefined;
  let paidCast = -1;
  const addMark = (action: HeroAction, element: string, count: number) => {
    const row = action.row;
    if (!row.produce[element]) action.row = { ...row, produce: { ...row.produce, [element]: count } };
  };
  return {
    before(action) {
      const d = action.row.component, kind = actionOf(d), { start, cast, summon } = casts[action.parent];
      if (d.mark?.skillId === '10800101' && (!fireSource || paidCast === cast)) action.blocked = '需要普攻第五段或已执行的派生重击，每次限一次';
      if (d.mark || d.markParent || d.secondary || summon) return;
      const skill = d.key.split(':')[0];
      if (hero === '108001') {
        fireSource = d.nativeSkillId === '10800105' ? 'fifth' : undefined;
        if (start && ((skill === '10800121' && ['星携技', '精准防御'].includes(kind)) || (skill === '10800112' && kind === '星鸣技')
          || (skill === '10800113' && kind === '星决技'))) {
          ready = true;
          action.signal = { kind: 'ignite', afterHit: 0 };
          action.note = '获得炽腾，可触发一次派生重击。';
          if (grade >= 2 && kind === '星鸣技') addMark(action, '风', 1);
        }
        if (d.block === '10800101:2' || d.key === '10800101:2') {
          if (start && ready) { ready = false; permitted = cast; action.note = '消耗炽腾；本次派生重击各组共享一次许可。'; }
          if (permitted !== cast) action.blocked = '未获得炽腾或本次许可已用完';
          else fireSource = 'heavy';
        }
      }
      if (hero === '101010') {
        if (start && kind === '星携技' && grade >= 2) addMark(action, '风', 1);
        if (start && kind === '星决技') {
          bonded = true;
          action.signal = { kind: 'bond', afterHit: 0 };
          action.note = '星决施放后获得或刷新与君结缘。';
          if (grade >= 4) addMark(action, '光', 1);
        }
        if (d.block === '10101001:3' || d.key === '10101001:3' || d.key === '10101001:5' || d.key === '10101001:1') {
          if (!bonded) action.blocked = '未获得与君结缘';
          return;
        }
        if (bonded) return;
        const perHit = d.block === '10101001:2' ? (grade >= 1 ? 8 : 5) : kind === '极限反击' ? 4 : 0;
        if (perHit) {
          const before = charge;
          charge = Math.min(100, charge + perHit * d.hits);
          if (charge === 100) {
            bonded = true;
            action.signal = { kind: 'bond', afterHit: Math.ceil((100 - before) / perHit) };
          }
          action.note = `缘结值 ${before} → ${charge}${bonded ? '，达到阈值后获得与君结缘' : ''}。`;
        }
      }
      if (hero === '109002') {
        if (start && (kind === '星鸣技' || kind === '星决技')) {
          ready = true;
          action.signal = { kind: 'courage', afterHit: 0 };
          action.note = '获得勇毅；可施放一次重击第二型。';
        }
        if (d.block === '10900201:3' || d.key === '10900201:3') {
          if (start && ready) { ready = false; permitted = cast; action.note = '消耗勇毅，按未确认额外强化的基础投枪计算。'; }
          if (permitted !== cast) action.blocked = '未确认勇毅来源，或已用于此前的投枪';
        }
      }
    },
    after(action, receipt) {
      const d = action.row.component;
      if (hero === '108001' && d.mark?.skillId === '10800101' && receipt.paid['火']) {
        paidCast = casts[action.parent].cast;
        if (fireSource !== 'fifth') return;
        ready = true;
        action.signal = { kind: 'ignite' };
        action.note = '普攻第五段实付火印记，获得炽腾。';
      }
    },
  };
}
