import type { PlannedCast } from '../../logic/team';
import type { AxisSource, EffectProgram } from './axisEffects';
import type { Query } from '../engine/events';
import { propertyBp } from '../../data/combatRules';
import { mapleAreaSeconds } from './maple';

/** 只列能跨阶段交接的产物。技能本体、定弦和同技能的不同状态不共用默认时长。 */
const windows: Record<string, number | 'shield'> = {
  '10100301': 24, '10100313': 15, '10100361': 24, 'grade:101003:6': 24,
  '10100701': 24, '10100712': 24, '10100713': 24, '10100761': 24,
  'grade:101008:1': 10,
  '10101413': 24, '10101461': 24, 'grade:101014:2': 24, 'grade:101014:6': 24,
  '10200112': 24, '10200122': 6, 'grade:102001:2': 15,
  '10700201': 24, '10700213': 24, '10700261': 24, 'grade:107002:6': 24,
  '10700313': 20, 'grade:107003:6': 24,
  '10800201': 24, '10800212': 24, '10800213': 24, '10800261': 24, 'grade:108002:1': 24, 'grade:108002:6': 6,
  '10800301': 24, '10800313': 24, '10800361': 24, 'grade:108003:2': 24,
  '10800512': 24, '10800513': 'shield', '10800522': 24,
  '11100112': 15, '11100161': 24, 'grade:111001:4': 24, 'grade:111001:6': 20,
  '11200101': 12, 'grade:112001:6': 24,
  '11200212': 24, '11200213': 24, '11200222': 24, 'grade:112002:2': 24, 'grade:112002:4': 24,
  '19900112': 24, '19900122': 24, '19900161': 24, 'grade:199001:6': 24,
  '19900361': 24, 'grade:199003:6': 24,
  '19900801': 24, '19900812': 24, '19900813': mapleAreaSeconds, '19900861': 24, 'grade:199008:4': 24, 'grade:199008:6': 20,
};
export function transferWindow(id: string, _grade: number, stacks?: number) {
  if (id === '10100313' && stacks === 2) return 24; // 灼灼与星决本体分列
  return windows[id];
}

/** 主控与支援共用「命中后12秒内破坏」的时限、受益者和等级参数。进入已破状态不算破坏。 */
export function addBreakReward(program: EffectProgram, source: AxisSource, previous: Query) {
  const amount = propertyBp(112001272,source.level);
  const status = source.member === undefined ? `hero:${source.id}:break` : `transfer:${source.member}:${source.id}:break`;
  program.bonuses.push({ status, source, attributes: { 1001: amount } });
  const grant = { id: status, max: 1, mode: 'refresh' as const, seconds: 15 };
  // 星决命中者固定，破坏者可为队友。毕业搭配的单目标轴没有实例表；排轴只接受被该星决命中的敌人。
  program.triggers.push({ id: status, on: { kind: 'break', actor: source.member===undefined ? undefined : 'main' },
    when: { previous, within: 12, sameEnemy:source.member===undefined },
    actions: [{ grant, amount: 1 }] });
  // 本人星决末击破坏，按同次命中后立即生效。另一位队友的动作间隔未知，不能代触发。
  if (source.member !== undefined) program.triggers.push({ id: `${status}:self`,
    on: { kind: 'break', actor: 'party', skill: source.id }, actions: [{ grant, amount: 1 }] });
}

// 111001510 常驻目标，触发一次后移除；111001512 从新破坏起独立持续15秒。
export function addBrand(program:EffectProgram,source:AxisSource,on:Query) {
  const mark=`brand:${source.member??'self'}`,status=mark+':active';
  program.triggers.push({id:mark,on,actions:[{grant:{id:mark,max:1,mode:'replace'},amount:1}]},
    {id:status,on:{kind:'break'},when:{status:mark,atLeast:1},perEnemy:true,
      actions:[{grant:{id:status,max:1,mode:'refresh',seconds:15},amount:1},{remove:mark}]});
  program.bonuses.push({source,status,mitigationReduction:15});
}

/** 只从获选步骤重建授权。准备阶段没有精确时刻，按最后一次命中在交接零点估算，
 * 不注入虚构的主控星决命中，避免触发主控自身的装备、回能或天赋。 */
export function transferReactions(casts: readonly PlannedCast[][]) {
  let program: EffectProgram | undefined;
  for (const [member, actions] of casts.entries()) {
    const wing=actions.find(c=>c.id==='11100112' && c.kind==='星鸣技' && c.times>0);
    if(wing) {
      program??={triggers:[],bonuses:[]};
      addBrand(program,{member,id:'11100112',level:wing.level??1,label:`队友${member} · 法兰塔 · 烙印`,text:wing.text},{kind:'enter',actor:'main'});
    }
    const cast = actions.find(c => c.id === '11200113' && c.kind === '星决技' && c.times > 0);
    if (!cast) continue;
    program ??= { triggers: [], bonuses: [] };
    addBreakReward(program, { id: '11200113', level: cast.level ?? 1, member,
      label: `队友${member} · 姬瑟贝露 · ${cast.title}`, text: `${cast.text}\n按交接时星决命中估算，本人星决末击明确破坏或主控12秒内新破坏架势后生效。` },
    { kind: 'enter', actor: 'main' });
  }
  return program;
}
