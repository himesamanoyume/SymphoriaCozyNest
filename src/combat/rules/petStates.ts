import type { PetSkill } from '../../logic/team';
import { techniqueHits } from './petHits';

/** 架势效率只记录已知的增幅，不把它当作伤害易伤，也不从倍率推断破架势时间。 */
interface State {
  target: 'self' | 'enemy';
  attribute: 'efficiency' | 'overloadStrength';
  percent: number;
  seconds: number;
  trigger: 'start' | 'hit' | 'slam' | 'afterPayment' | 'highHp';
  element?: string;
  /** 只表示同级参数值与正文一致。无名客户端配置不作为动作时序证据。 */
  elementId?: number;
}
const own = (percent: number, trigger: 'start' | 'highHp' = 'start'): State =>
  ({ target: 'self', attribute: 'efficiency', percent, seconds: 16, trigger });
const target = (percent: number, element?: string, elementId?: number): State =>
  ({ target: 'enemy', attribute: 'efficiency', percent, seconds: 16, trigger: element ? 'hit' : 'slam', element, elementId });
const fire: State = { target: 'self', attribute: 'overloadStrength', percent: 4.5, seconds: 16, trigger: 'afterPayment' };
export const petStates: Readonly<Record<string, State>> = {
  '50003801': fire, '50003901': fire,
  '50002616': own(25, 'highHp'), '50011001': own(12.5, 'highHp'), '50011101': own(12.5, 'highHp'),
  '50006401': own(12.5), '50006501': own(12.5), '50013501': own(12.5), '50013701': own(25),
  '50018602': own(12.5), '50018702': own(25), '50026102': own(12.5), '50026202': own(12.5),
  '50026302': own(25), '50029601': own(12.5), '50035301': own(12.5),
  '50031901': target(12.5, '暗', 500319008), '50032001': target(18.8, '暗', 500320007), '50032101': target(25, '暗', 500321010),
  '50046701': target(12.5, '地'), '50046801': target(25, '地'), '50081301': target(12.5), '50081401': target(25),
};

/** 展示与求解共用一个效果定义。火羊按正文顺序：直伤 → 可选超限 → 增幅，灼烧快照暂沿用父段。 */
export function petStateText(skill: PetSkill, breakable?: boolean, facts?: import('./petProgram').PetCastFacts) {
  const state = petStates[skill.id];
  if (!state) return '';
  if (state.trigger === 'afterPayment') return '\n按特技直伤与可选超限之后生效估算，灼烧沿用超限快照，不提前计入本次伤害。';
  if (breakable === false) return '\n当前目标没有可破坏的架势条，不折算为伤害。';
  if (state.trigger === 'highHp') return facts?.hpPercent === undefined ? '\n奇波自身生命比例未知，不预付架势增幅。'
    : facts.hpPercent > 80 ? `\n奇波生命高于80%，自身架势效率提高${state.percent}%。` : '\n奇波生命未高于80%，不计架势增幅。';
  if (state.target === 'self') return '\n按自身攻击前获得架势增幅估算，不改变伤害和破架势状态。';
  if (!techniqueHits(skill)) return '\n未确认命中，未计入架势增幅。';
  return `\n按${state.trigger === 'slam' ? '末段砸地' : '首次命中'}后作用于${state.element ? `${state.element}属性攻击` : '后续攻击'}估算，不作为伤害易伤或已破架势。`;
}

/** 无坚不摧按已发生的直接伤害事件叠层。初击为零，末态不回填到之前的伤害。 */
export function staggerStacks(hits: number) {
  const layers = Math.min(5, Math.max(0, hits));
  return { layers, max: 5, reason: `特技按${hits}次直接命中估算，结束时架势破坏效率提高${layers * 3}%，不计为增伤。` };
}
