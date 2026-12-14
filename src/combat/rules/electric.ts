import type { AxisEntry } from '../../logic/axis';
import type { ParsedSkill } from '../../logic/skills';
import type { HeroAction } from '../engine/heroActions';
import { actionOf, castSequence } from '../engine/timeline';

const weak = 108003125, full = 108003126;
const sphere = new Map([[weak, 108003127], [full, 108003129]]);

export function compileElectric(skill: ParsedSkill) {
  if (skill.id !== '10800301') return;
  for (const [source, el] of sphere) {
    const shot = skill.damage.find(d => d.nativeElementId === source);
    const ball = skill.damage.find(d => d.nativeElementId === el);
    if (!shot || !ball) continue;
    const ticks = source === weak ? 6 : 12;
    if (ball.hits !== ticks || !skill.description.includes(`放电${ticks}次`) || shot.nativeSkillId !== ball.nativeSkillId) {
      throw Error(`米蒂闪电球归属或次数变化 ${el}@${skill.level}`);
    }
    ball.secondary = true;
    ball.name = source === weak ? '弱闪电球' : '闪电球';
    ball.label = `${ball.name} · ${ball.ratio}% ×${ticks}`;
    ball.hitEvidence = 'description';
    shot.discharge = ball;
  }
}

/** 蓄电仅供一次满蓄力。两支追加箭矢未见独立倍率，不复制满蓄力本体；按全中计追猎、回能和闪电球。 */
export function electricActions(entries: AxisEntry[]): HeroAction[] {
  const actions: HeroAction[] = [];
  const casts = castSequence(entries.map(r => r.component));
  let charged = false;
  for (let parent = 0; parent < entries.length; parent++) {
    const row = entries[parent], d = row.component, kind = actionOf(d);
    const action: HeroAction = { row, parent };
    actions.push(action);
    if (d.nativeElementId === 108003127 || d.nativeElementId === 108003129) {
      action.blocked = '未紧接对应蓄力命中，或已结算该次放电';
      continue;
    }
    if (casts[parent].start && (kind === '星鸣技' || kind === '星决技')) {
      charged = true;
      action.note = '获得蓄电，按24秒内未到期估算，下次满蓄力消耗。';
    }
    const ball = d.discharge;
    if (!ball) continue;
    const strong = d.nativeElementId === full;
    const count = strong && charged ? 3 : 1;
    if (strong) {
      action.signal = { kind: charged ? 'chargedArrow' : 'arrow', afterHit: d.hits };
      if (charged) {
        action.note = '消耗蓄电，按本体与2支额外箭矢全中估算，计3层追猎与3个闪电球；额外箭矢本身的直伤未确认。';
        if (!row.produce['雷']) action.row = { ...row, produce: { ...row.produce, 雷: 1 } };
      }
      charged = false;
    }
    for (let n = 0; n < count; n++) {
      const next = entries[parent + 1];
      if (next?.component.nativeElementId === ball.nativeElementId) {
        actions.push({ parent: ++parent, row: next, note: '已使用手填的完整放电段，不重复派生。' });
      } else actions.push({ parent: action.parent, derived: '闪电球', row: { component: ball, hits: row.hits, produce: {}, consume: {} } });
    }
  }
  return actions;
}
