import type { AxisLedgerRow } from '../../logic/axis';
import type { SupportStep } from '../optimizer/supportPlan';
import { igniteThrusts } from '../formulas/healing';
import { supportHeavyHits } from './preparation';
import { equalHitGroups } from '../../data/combatRules';

export type RecoveryRow = Pick<AxisLedgerRow, 'component' | 'parent' | 'skipped' | 'before' | 'resources' | 'signal' | 'time' | 'seed' | 'impacts'>;
type RecordEnergy = (line: number, skill: string, amount: number, reason: string) => void;
interface RecoveryContext {
  record: RecordEnergy;
  party: RecordEnergy;
  grade: number;
  timed: boolean;
  uncertain: Set<string>;
}
interface Contact extends RecoveryContext {
  row: RecoveryRow;
  /** 排轴逐击调用；未传时整组结算。 */
  hit?: { index: number; total: number };
  skill: string;
  line: number;
  start: boolean;
  cast: number;
  action: string;
  summon: boolean;
  ready: (id: string, seconds: number, time: number | undefined, reason: string) => boolean;
}
type Support = RecoveryContext & { step: SupportStep; skill: string };
interface Rule {
  support?: (ctx: Support) => void;
  contact?: (ctx: Contact) => void;
  /** 仅本次回放持有命中组、限时状态等可变数据。 */
  create?: (state: RecoveryState) => (ctx: Contact) => void;
}
export interface RecoveryState { glowUntil?: number }

/** 嘟噜的自我修养按含治疗的施放触发，同页其他普攻、反击与后续治疗跳数不重复触发。 */
export function healingCast(skill: string, action: string, d: RecoveryRow['component']) {
  return (action === '星决技' && (skill === '10700213' || skill === '11200213')) || (action === '星鸣技' && skill === '11200212')
    || (action === '星携技' && (skill === '10700222' || skill === '10800222'))
    || d.nativeElementId === 112002008 || d.nativeElementId === 112002116 || d.block === '10800101:2';
}

export function pulseRecovery(skill: string, grade: number, energy: number, line: number, party: RecordEnergy,
  owner: RecordEnergy, active: RecordEnergy) {
  if (skill === '11200213') party(line, skill, energy, '艾妮丝星决周期治疗');
  if (skill === '10800312') party(line, skill, energy, '米蒂星鸣周期回能');
  if (skill === '10101061' && grade >= 4) owner(line, skill, energy, '与君结缘期间每秒恢复');
  if (skill === '10800222') {
    if (grade >= 2) active(line, skill, 5, '活力之灵治疗主控');
    if (grade >= 4) owner(line, skill, 1, '活力之灵治疗自身额外恢复');
  }
}

export function travelerRecovery(heroId: string | undefined, grade: number, fromMs: number, toMs: number) {
  if (grade < 2 || (heroId !== '199001' && heroId !== '199002')) return 0;
  return 2 * Math.max(0, Math.floor(toMs / 5000) - Math.floor(fromMs / 5000));
}
const direct = (ctx: Contact) => !ctx.summon && ctx.row.component.type === 'normal';

const rules: Record<string, Rule> = {
  '101003': { create(state) {
    return ctx => {
      if (!direct(ctx) || ctx.grade < 4) return;
      const { action, start, row, skill, record, line } = ctx;
      const d = row.component, now = row.time ?? 0;
      if ((state.glowUntil ?? -1) > now && (d.nativeSkillId === '48006001' || action === '精准防御')) record(line, skill, 5 * d.hits, '灼灼期间普攻第五段或精准防御命中');
      if ((start && ['星鸣技', '星决技', '精准防御'].includes(action)) || d.nativeElementId === 101003110 || d.nativeElementId === 101003111) state.glowUntil = now + 24;
    };
  } },
  '101007': {
    support({ step, skill, party }) { if (step.extension === 'enhanceEcho') party(0, skill, 2, '芃芃派生重击'); },
    contact(ctx) { if (direct(ctx) && ctx.start && ctx.row.component.block === '10100701:2') ctx.party(ctx.line, ctx.skill, 2, '派生重击'); },
  },
  '101010': {
    support({ timed, grade, skill, uncertain }) {
      if (!timed && skill === '10101013' && grade >= 4) uncertain.add('与君结缘每秒恢复3点，持续时点未知');
    },
    contact({ timed, grade, row, uncertain }) {
      if (!timed && grade >= 4 && row.signal?.kind === 'bond') uncertain.add('与君结缘每秒恢复3点，持续时点未知');
    },
  },
  '101014': {
    support({ grade, skill, party }) { if (skill === '10101412' && grade >= 2) party(0, skill, 2, '召唤木棺触发二定弦冲击'); },
    contact({ grade, row, skill, line, party, hit }) {
      const id = row.component.nativeElementId;
      if (!hit?.index && grade >= 1 && (id === 480141014 || id === 480141031 || id === 480141037)) party(line, skill, 2, '木棺施放冲击');
    },
  },
  '107003': {
    support({ grade, skill, step, record, uncertain }) {
      if (skill === '10700312') record(0, skill, 5, '星鸣全中估算');
      if (skill === '10700301' && step.extension === 'heavyII') record(0, skill, 3, '星鸣后派生重击第二型');
      if (skill === '10700321' && grade >= 4) {
        record(0, '10700361', 15, '四定弦入场攻击首次命中');
        uncertain.add('阿比四定弦20秒冷却');
      }
    },
    create() {
      const echoParts = new Map<number, Map<number, number>>();
      return ctx => {
        if (!direct(ctx)) return;
        const { row, skill, cast, action, start, grade, line, record, ready, timed } = ctx;
        const d = row.component, id = d.nativeElementId;
        if (skill === '10700312' && action === '星鸣技' && id && (!ctx.hit || ctx.hit.index + 1 === ctx.hit.total)) {
          const seen = echoParts.get(cast) ?? new Map<number, number>();
          const group = equalHitGroups['10700312:0'];
          if (group.elements.includes(id) && !seen.has(id)) {
            echoParts.set(cast, seen);
            seen.set(id, ctx.hit?.total ?? d.hits);
            if (seen.size === group.elements.length && [...seen.values()].reduce((n, v) => n + v, 0) === group.hits) {
              record(line, skill, 5, '星鸣本体全部命中');
            }
          }
        }
        if (start && (d.block ?? d.key) === '10700301:2') record(line, skill, 3, '重击第二型');
        if (skill === '10700321' && start && action === '完美招架') record(line, skill, 3, '完美招架反击');
        if (grade >= 4 && action !== '星结合击' && !d.secondary && d.hits && ready('abby', 20, row.time, '阿比四定弦20秒冷却')) {
          record(line, '10700361', 15, timed ? '四定弦冷却后首次命中' : '四定弦首次攻击命中');
        }
      };
    },
  },
  '108001': {
    support({ grade, skill, step, record }) {
      if (['10800121', '10800112', '10800113'].includes(skill) || (step.extension === 'tigerBasics' && step.paid.length)) record(0, skill, 3, '获得炽腾');
      if (step.extension === 'igniteHeavy' && grade >= 4) record(0, skill, igniteThrusts, '派生重击连续戳刺全中估算');
    },
    contact(ctx) {
      const { row, grade, record, line, skill } = ctx, id = row.component.nativeElementId;
      if (row.signal?.kind === 'ignite') record(line, '10800161', 3, '获得炽腾');
      if (direct(ctx) && grade >= 4 && (id === 108001185 || id === 108001187)) record(line, skill, row.component.hits, '派生重击连续戳刺');
    },
  },
  '108003': {
    support({ step, skill, grade, record }) { if (step.extension === 'electricCharge' && grade >= 1) record(0, skill, 6, '蓄电满蓄力三箭全中估算'); },
    contact({ row, grade, record, line }) { if (row.signal?.kind === 'chargedArrow' && grade >= 1) record(line, '10800301', 6, '蓄电满蓄力三箭全中估算'); },
  },
  '109001': {
    support({ step, skill, grade, record }) {
      if (grade >= 2 && (skill === '10900113' || step.chase || step.extension === 'radiantFourth')) record(0, skill, 3 * step.paid.length, '二定弦按超限事件恢复');
    },
    contact(ctx) {
      const { row, grade, record, line, skill, summon, action } = ctx, d = row.component;
      if (grade >= 2 && d.type === 'overload' && !summon) record(line, '10900161', 3 * d.hits, '二定弦超限伤害命中');
      if (direct(ctx) && skill === '10900101' && action === '重击' && row.before.雷 > 0) record(line, skill, d.hits, '持有雷印记时重击命中');
    },
  },
  '109002': {
    support({ step, skill, grade, record }) { if (step.extension === 'summerSpear' && grade >= 4) record(0, skill, 3, '重击第二型'); },
    contact(ctx) {
      if (direct(ctx) && ctx.grade >= 4 && ctx.start && ctx.row.component.block === '10900201:3'
        && ctx.ready('summer', 10, ctx.row.time, '夏儿重击第二型 10 秒冷却')) ctx.record(ctx.line, ctx.skill, 3, '重击第二型');
    },
  },
  '112002': {
    support({ grade, step, skill, party }) { if (skill === '11200213' && grade >= 6 && step.paid.length) party(0, skill, 8, '艾妮丝六定弦星决超限'); },
    contact({ grade, row, line, skill, party, hit }) {
      if (!hit?.index && row.component.mark?.skillId === '11200213' && grade >= 6 && row.component.type === 'overload') party(line, skill, 8, '六定弦星决超限后全队恢复');
    },
  },
  '199001': {
    support({ grade, step, skill, record, timed, uncertain }) {
      if (skill === '19900112' && grade >= 1) record(0, skill, 9, '星鸣九击全中估算');
      if (step.extension === 'travelerHeavy' && grade >= 1) record(0, skill, supportHeavyHits.travelerHeavy.hits[0], '派生重击九击全中估算');
      if (!timed && skill === '19900112' && grade >= 2) uncertain.add('星临者每5秒恢复2点，经过秒数未知');
      if (skill === '19900113' && grade >= 6) record(0, skill, 5, '星决首击命中');
    },
    contact(ctx) {
      if (!direct(ctx)) return;
      const { row, grade, skill, action, record, line } = ctx, d = row.component;
      if (grade >= 1 && d.nativeSkillId === '19900112' && action === '星鸣技') record(line, skill, d.hits, '一定弦星鸣命中');
      if (grade >= 1 && d.block === '19900101:2') record(line, skill, d.hits, '一定弦派生重击命中');
      if (!ctx.hit?.index && grade >= 6 && d.nativeElementId === 199001071) record(line, skill, 5, '六定弦星决首击命中');
    },
  },
};

export function supportRecovery(hero: string, ctx: Support) { rules[hero]?.support?.(ctx); }
export function contactRecovery(hero: string, state: RecoveryState = {}) { return rules[hero]?.create?.(state) ?? rules[hero]?.contact; }
