import type { Condition, Query, Stack, Trigger } from '../engine/events';
import type { AxisSource, EffectProgram } from './axisEffects';
import { MARK_ELEMENTS } from './marks';
import { valuesFor } from './values';
import type { SoulSkill } from '../../logic/soulessence';

// 新目录随数据带来的纯常驻团队条款。只接受整句无条件、每星同属性的格式；
// 不允许截取条件句或多效果中的片段来绕过事件规则。按来源对象编译，避免跨数据版本复用。
const permanentTeam = new WeakMap<SoulSkill, Map<number, Record<string, number>> | null>();
const teamStats: Record<string, string> = { 攻击力: '1001', 防御力: '1003', 生命值上限: '1005', 暴击率: '7', 暴击伤害: '8',
  伤害: '21', 防御穿透: '29', 超限强度: '1229', 超限会心率: '231', 普攻伤害: '21:300', 重击伤害: '21:301' };
export function permanentTeamSoul(skill: SoulSkill, star: number) {
  if (!permanentTeam.has(skill)) {
    const rows = new Map<number, Record<string, number>>();
    let attr: string | undefined;
    for (const { level, description } of skill.levels) {
      const m = /^全队([^，。；\s]+)提高(\d+(?:\.\d+)?)%。?$/.exec(description.trim());
      const id = m && teamStats[m[1]];
      if (!m || !id || (attr && attr !== id) || rows.has(level) || !Number.isFinite(Number(m[2]))) break;
      attr = id;
      rows.set(level, { [id]: Math.round(Number(m[2]) * 100) });
    }
    permanentTeam.set(skill, rows.size === skill.levels.length ? rows : null);
  }
  return permanentTeam.get(skill)?.get(star);
}

// 规则引用技能 ID，不依赖名字。下标对应 effect-values 的描述槽，百分数均为基点。
export const staticSouls: Record<string, string> = {
  '1901270': '21', '1901260': '29', '1900890': '59', '1900810': '52', '1900840': '60',
  '1900820': '53', '1900860': '55', '1900870': '54', '1900850': '58', '1900800': '56',
  '1900830': '57', '1901220': '222', '1901230': '23', '1901190': '1229', '1901200': '231',
  '1901210': '7', '1901240': '105', '1901250': '8',
};

export interface TimedBonus {
  /** 缺省只有携带者受益。受治疗者还需匹配实际治疗事件。 */
  recipient?: 'party' | 'healed';
  on: Query | Query[];
  attribute: string;
  slot?: number;
  seconds?: number;
  max?: number;
  only?: string;
  when?: Condition;
  limit?: Trigger['limit'];
}
const cast = (action: string): Query => ({ kind: 'cast', action });
const hit = (action: string): Query => ({ kind: 'hit', action, damageType: 'normal' });
const elemental = (element: string): Query => ({ kind: 'hit', element });
const overload = (element: string): Query => ({ ...elemental(element), damageType: 'overload' });
const spend = (element: string, action?: string): Query => ({ kind: 'spend', element, action });
const gain = (element: string): Query => ({ kind: 'gain', element });
const castBonus = (action: string, attribute: string, seconds: number, max = 1): TimedBonus =>
  ({ on: cast(action), attribute, seconds, max });
const held = (marks: string): Condition => ({ marks, atLeast: 2 });
const waterOrLight: Condition = { any: [held('水'), held('光')] };
const previous = (event: Query, within: number): Condition => ({ previous: { actor: 'main', ...event }, within });
export const criticalRules: Record<string, { maximum: number; attrs: string[]; action?: string }> = {
  '19998205': { maximum: 10, attrs: ['8'] },
  '1025': { maximum: 5, attrs: ['1001', '8'], action: '普攻' },
  '1901050': { maximum: 3, attrs: ['21'] },
};
const timed: Record<string, TimedBonus[]> = {
  '1900690': [castBonus('星鸣技', '7', 12)],
  '1900700': [castBonus('普攻', '7', 3, 5)],
  // 只接受实际经过的完整秒；无间隔的轴不能用行数、击数或满层代替。
  '1901100': [{ on: { kind: 'second' }, attribute: '1001', max: 5 }],
  '1900480': [castBonus('重击', '222', 10)],
  '1900120': [{ on: [spend('水', '重击'), spend('木', '重击')], attribute: '222', seconds: 12 }],
  '1900530': [{ ...castBonus('星鸣技', '1001', 12), recipient: 'party', when: held('地') }],
  '1900400': [{ on: { kind: 'heavyContact' }, recipient: 'party', attribute: '58', seconds: 12, max: 5, when: held('雷') }],
  '1901010': [{ on: elemental('地'), attribute: '59', seconds: 5 }, { on: elemental('光'), slot: 1, attribute: '21:301', seconds: 5 }],
  '1900340': [{ on: { kind: 'cast', action: '星携技', target: 'leave' }, recipient: 'party', attribute: '1001', slot: 1, seconds: 24 }],
  '1900450': [castBonus('星鸣技', '1229', 20, 3)],
  '1900550': [{ on: [overload('火'), overload('风')], attribute: '52', seconds: 16 }],
  '1900920': [{ on: { kind: 'fieldEnter' }, attribute: '1001', seconds: 8 }],
  '1900910': [{ on: { kind: 'gain' }, attribute: '23', seconds: 10 }],
  '1900930': [{ ...castBonus('星决技', '1229', 20), recipient: 'party' }],
  '1900900': [castBonus('星鸣技', '21:300', 24)],
  '1900650': [{ on: { kind: 'inventory' }, when: waterOrLight, attribute: '7', only: '重击' },
    { on: { kind: 'inventory' }, when: waterOrLight, attribute: '21:301', slot: 1 }],
  '1900460': ['21:302', '21:303'].map(attribute => ({ on: { kind: 'inventory' }, when: held('雷'), attribute })),
  '1901000': [{ on: elemental('暗'), recipient: 'party', attribute: '1001', seconds: 20, max: 5, limit: { cooldown: 2.8 } }],
  '1900600': [castBonus('重击', '1229', 6, 4)],
  '1900660': [castBonus('星鸣技', '21:301', 15)],
  '1900320': [{ on: gain('风'), recipient: 'party', when: { any: [previous(cast('精准防御'), 5), previous(cast('完美招架'), 5)] },
    attribute: '1001', seconds: 16 }],
  '1900670': [{ on: hit('重击'), attribute: '21:301', seconds: 4, limit: { oncePer: 'cast' } }],
  '1900200': [{ on: hit('普攻'), attribute: '222', only: '普攻', seconds: 4, max: 5 }],
  '1900350': [{ ...castBonus('星鸣技', '8', 15), recipient: 'party', slot: 1 }],
  '1900980': [{ on: elemental('冰'), recipient: 'party', attribute: '1229', seconds: 12 }],
  '1900590': [{ on: overload('风'), attribute: '53', seconds: 12 }],
  '1900280': [{ on: elemental('雷'), attribute: '21:301', seconds: 5 }],
  '1900430': [{ on: { kind: 'heal', target: 'main' }, recipient: 'healed', attribute: '1001', seconds: 8 }],
  '1900420': [{ ...castBonus('重击', '1001', 20), recipient: 'party', when: { any: [previous(gain('风'), 6), previous(gain('木'), 6)] } }],
  '1900110': [{ on: [spend('水'), spend('木')], recipient: 'party', attribute: '21:301', slot: 1, seconds: 24 },
    { on: { ...cast('星携技'), target: 'enter' }, only: '重击', attribute: '222', seconds: 6 }],
  '1900220': [{ on: gain('火'), recipient: 'party', attribute: '1229', seconds: 24 }],
  '1900240': [{ on: spend('火'), attribute: '7', only: '普攻', seconds: 20 },
    { ...castBonus('普攻', '8', 5, 5), slot: 1, only: '普攻' }],
  '1900250': [{ on: hit('普攻'), attribute: '52', seconds: 5, max: 5 }],
  '1900740': [{ on: [{ kind: 'shield', target: 'main' }, { kind: 'shield', actor: 'party', skill: '1900780', target: 'main' }],
    recipient: 'party', attribute: '1001', seconds: 20 }],
  '1900140': [{ on: { kind: 'heal', target: 'main', action: '星决技' }, recipient: 'healed', attribute: '1001', seconds: 20 }],
  '1900790': MARK_ELEMENTS.map(element => ({ on: [gain(element), { ...gain(element), actor: 'party' }], recipient: 'party', attribute: '1001', seconds: 24 })),
  '1900760': [{ on: [cast('星鸣技'), { kind: 'petCast' }], attribute: '52', seconds: 8 }],
  '1900960': [{ ...castBonus('星鸣技', '1001', 15, 2), recipient: 'party' }],
  '1901140': [{ on: { kind: 'hurt' }, attribute: '1003', seconds: 8 }, { on: { kind: 'hurt' }, attribute: '24', slot: 1, seconds: 8 }],
  '1901180': [{ on: { kind: 'fieldEnter' }, attribute: '1001', seconds: 15, limit: { cooldown: 12 } }],
  '1901170': [castBonus('星鸣技', '222', 16)],
  '1901160': [{ on: { kind: 'spend' }, recipient: 'party', attribute: '1001', seconds: 24 }],
  '1901060': [{ on: { kind: 'break' }, recipient: 'party', attribute: '1001', seconds: 24 }],
  '1901080': [{ ...castBonus('星携技', '21', 24), recipient: 'party', slot: 1 },
    { ...castBonus('星携技', '22', 24), recipient: 'party' }],
  '1900940': [castBonus('重击', '54', 5, 4)],
  '1901280': [{ ...castBonus('星鸣技', '1001', 15), recipient: 'party' },
    { ...castBonus('星决技', '21', 15), recipient: 'party', slot: 1, when: { status: '1901280:0', atLeast: 1 } }],
  '1901040': [{ on: [spend('雷', '星决技'), spend('暗', '星决技')], recipient: 'party', attribute: '7', slot: 1, seconds: 24 },
    { on: [spend('雷', '重击'), spend('暗', '重击')], attribute: '222', seconds: 24 }],
  '19998203': [{ on: { kind: 'fieldEnter' }, attribute: '1229', seconds: 30 }, { on: { kind: 'hit', damageType: 'overload' }, attribute: '29', slot: 1, seconds: 15 }],
  '19998207': [{ on: { kind: 'fieldEnter' }, attribute: '1001', seconds: 30 }, { on: { kind: 'brokenHit' }, attribute: '1001', slot: 1, seconds: 15 }],
  '19998213': [{ on: [cast('普攻'), cast('重击')], recipient: 'party', attribute: '21', seconds: 30, max: 6 }],
  // 隙间锐影由 targetStagger 记在敌方，不能写进携带者的 222 面板。
  '19998221': [{ on: { kind: 'heal', target: 'main' }, recipient: 'healed', attribute: '1001', seconds: 30 }],
  '19998225': [{ ...castBonus('星鸣技', '105', 30), recipient: 'party' }],
};

export function timedCatalog(rules: Readonly<Record<string, readonly TimedBonus[]>>, values: typeof valuesFor) {
  const timedIds = Object.keys(rules);
  const partyTimedIds = timedIds.filter(id => rules[id].some(spec => spec.recipient));
  function addTimedRules(program: EffectProgram, source: AxisSource): boolean {
    const specs = rules[source.id];
    if (!specs) return false;
    appendTimedRules(program, source, specs, values(source.id, source.level));
    return true;
  }
  return { timedIds, partyTimedIds, addTimedRules };
}
export const { timedIds, partyTimedIds, addTimedRules } = timedCatalog(timed, valuesFor);

/** 数据更新演练可注入隔离的档位与条款，无须修改运行中的规则表或触发器。 */
export function appendTimedRules(program: EffectProgram, source: AxisSource, specs: readonly TimedBonus[], values: readonly number[]) {
  const key = `${source.id} Lv${source.level}`;
  if (!specs.length) throw Error(`缺少效果条款：${key}`);
  for (const spec of specs) {
    const events = Array.isArray(spec.on) ? spec.on : [spec.on];
    if (!events.length || events.some(on => !on.kind)) throw Error(`缺少触发事件：${key}`);
    if (spec.recipient === 'healed' && events.some(on => on.kind !== 'heal' || on.target !== 'main')) throw Error(`缺少受治疗者：${key}`);
    if (!Number.isFinite(values[spec.slot ?? 0])) throw Error(`效果参数无法匹配：${key} 槽${spec.slot ?? 0}`);
    if (!(Number.isSafeInteger(spec.max ?? 1) && (spec.max ?? 1) > 0) || (spec.seconds !== undefined && !(spec.seconds > 0 && Number.isFinite(spec.seconds)))) {
      throw Error(`无效层数或持续时间：${key}`);
    }
  }
  for (const [index, spec] of specs.entries()) {
    const id = `${source.id}:${index}`;
    const buff: Stack = { id, max: spec.max ?? 1, mode: 'add', seconds: spec.seconds };
    for (const on of Array.isArray(spec.on) ? spec.on : [spec.on]) {
      program.triggers.push({ id: `${id}:${program.triggers.length}`, on: { actor: 'main', ...on },
        when: spec.when, limit: spec.limit, actions: [{ grant: buff, amount: 1 }] });
      if (on.kind === 'inventory' && spec.when && !spec.seconds) program.triggers.push({ id: `${id}:clear`, on,
        when: { not: spec.when }, actions: [{ remove: id }] });
    }
    const value = values[spec.slot ?? 0];
    program.bonuses.push({ source, status: id, only: spec.only, recipient: spec.recipient, attributes: { [spec.attribute]: value } });
  }
}
