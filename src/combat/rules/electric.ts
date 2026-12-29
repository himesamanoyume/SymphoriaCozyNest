import { endsAt } from '../engine/events';
import type { AxisEntry } from '../../logic/axis';
import type { ParsedSkill } from '../../logic/skills';
import type { HeroAction } from '../engine/heroActions';
import { actionOf, castSequence } from '../engine/casts';

const weak = 108003125, full = 108003126;
const counter = 108003024;
const sphere = new Map([[weak, 108003127], [full, 108003129], [counter, 108003026]]);
const dischargeIds = new Set(sphere.values());

export function compileElectric(skill: ParsedSkill) {
  if (skill.id !== '10800301' && skill.id !== '10800322') return;
  for (const [source, el] of sphere) {
    const shot = skill.damage.find(d => d.nativeElementId === source);
    const ball = skill.damage.find(d => d.nativeElementId === el);
    if (!shot && !ball) continue;
    const ticks = source === weak ? 6 : 12;
    const guard = source === counter;
    const total = skill.damage.find(d => d.key === '10800322:2' && d.reference);
    if (!shot || !ball || ball.hits !== ticks || shot.nativeSkillId !== ball.nativeSkillId
      || (guard ? !total || shot.nativeSkillId !== '10800349' || shot.hits !== 1 || !skill.description.includes('格挡成功后，射出1支箭矢，并生成闪电球')
        || Math.abs(shot.ratio + ball.ratio * ticks - total.ratio) > 0.501 : !skill.description.includes(`放电${ticks}次`))) {
      throw Error(`米蒂闪电球归属或次数变化 ${el}@${skill.level}`);
    }
    ball.secondary = true;
    ball.category = '闪电球';
    ball.tag = undefined;
    ball.nativeAction = '闪电球';
    ball.name = guard ? '精准防御 · 反击闪电球' : source === weak ? '弱闪电球' : '闪电球';
    ball.label = `${ball.name} · ${ball.ratio}% ×${ticks}`;
    ball.hitEvidence = guard ? 'label' : 'description';
    ball.sourceText += ' · 放电按独立雷伤估算，不继承重击增伤，不重复触发重击或精准防御。';
    shot.discharge = ball;
  }
}

/** 蓄电仅供一次满蓄力。两支追加箭矢未见独立倍率，不复制满蓄力本体；按全中计追猎、回能和闪电球。 */
export function electricActions(entries: AxisEntry[], grade = 0, clock?: readonly number[]): HeroAction[] {
  const actions: HeroAction[] = [];
  const casts = castSequence(entries.map(r => r.component));
  let expires = -1, quickUntil = -1;
  for (let parent = 0; parent < entries.length; parent++) {
    const now = clock?.[parent] ?? 0;
    const charged = now < expires;
    const row = entries[parent], d = row.component, kind = actionOf(d);
    const action: HeroAction = { row, parent };
    actions.push(action);
    if (d.nativeElementId && dischargeIds.has(d.nativeElementId)) {
      action.blocked = '未紧接对应蓄力或精准防御反击箭，或已结算该次放电';
      continue;
    }
    if (casts[parent].start && (kind === '星鸣技' || kind === '星决技')) {
      expires = endsAt(now,24);
      if (kind === '星决技' && grade >= 4) quickUntil = Infinity;
      action.note = '获得蓄电，按24秒内未到期估算，下次满蓄力消耗。';
    }
    if (casts[parent].start && d.nativeElementId===full && now < quickUntil) {
      quickUntil = -1;
      action.note = '四定弦按星决后首次满蓄缩短蓄力，不改写手填间隔；全队超限强度提高24秒。';
    }
    if (d.nativeElementId===weak && now<quickUntil) {
      action.blocked='星决加速期间只开放未蓄和满蓄，不能接小蓄';
      continue;
    }
    const ball = d.discharge;
    if (!ball) continue;
    const strong = d.nativeElementId === full;
    const count = strong && charged ? 3 : 1;
    if (strong) {
      action.signal = { kind: charged ? 'chargedArrow' : 'arrow', afterHit: d.hits };
      if (charged) {
        action.note = (action.note ?? '') + '消耗蓄电，按本体与2支额外箭矢全中估算，计3层追猎与3个闪电球；额外箭矢本身的直伤未确认。';
        if (!row.produce['雷']) action.row = { ...row, produce: { ...row.produce, 雷: 1 } };
      }
      expires = -1;
    }
    for (let n = 0; n < count; n++) {
      const next = entries[parent + 1];
      if (next?.component.nativeElementId === ball.nativeElementId) {
        actions.push({ parent: ++parent, row: { ...next, consume: {}, produce: {} }, note: '已使用手填的完整放电段，不重复派生或记印记收支。' });
      } else actions.push({ parent: action.parent, derived: '闪电球', row: { component: ball, hits: row.hits, produce: {}, consume: {} } });
    }
  }
  return actions;
}
