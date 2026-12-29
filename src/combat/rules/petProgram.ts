import type { PetSkill } from '../../logic/team';
import type { DamageBasis } from '../../logic/skills';
import rules from '../../data/combat-rules.json';

interface PetStage { line: number; stage: number; basis: DamageBasis; ratio: number; hits: number; element: string; nativeElementId?: number; nativeHits?: import('../../logic/skills').DamageComponent['nativeHits']; split?: boolean }
export interface PetProgram {
  recovery?: readonly {kind:string;ticks:number}[];
  level: number;
  parts: readonly PetStage[];
  scales?: { base: number; per: number; gain: number; cap: number }[];
  nebula?: number;
  fire?: Record<string, number>;
  gain?: Record<string, number>;
  spend?: { element: string; count: number; kind: 'critical' | 'overload' | 'shock' | 'bind'; criticalBonus?: number };
  counter?: number;
  rolling?: { ratio: number; interval: number };
  execute?: { percent: number; cap: number; combined: boolean };
  hot?: number;
  fate?: { ratio: number; hits: number };
  follow?: number;
}

// JSON 导入把已由 combat-data 逐档核对的 [帧,元素,倍率] 元组推断成 number[]。
export const petPrograms = rules.petTechniques as unknown as Record<string, PetProgram[]>;
export function petProgram(skill?: PetSkill) {
  if (!skill) return;
  const level = skill.descriptions[0]?.length;
  return petPrograms[skill.id]?.[level - 1];
}

export interface PetCastFacts {
  /** 与角色好感度独立；毕业口径按满牵绊，同物种各读自己的携带者。 */
  bondLevel?: number;
  /** 出手前的奇波状态。缺省只结算一次轴首施放，不借用主控生命或受击开关。 */
  hpPercent?: number;
  elapsed?: number;
  tookDot?: boolean;
  marksGained?: number;
  normalCasts?: number;
  /** 之前已施放的特技次数；持续层数按仍在窗口内的次数输入，不重复计入历史直伤。 */
  priorTechniques?: number;
  /** 本次奇波出手期间实际受击次数，仅供反应型特性，不能借用角色受击。 */
  incomingHits?: number;
  /** 轴首前仍在触发窗口内的普技直接命中，不能从普技次数或特技治疗跳数反推。 */
  normalHits?: number;
  defeatedEnemy?: boolean;
  partnerDefeated?: boolean;
  /** 未指定由求解器选择；true 只在该奇波施放时有库存才实付。 */
  spendMarks?: boolean;
  randomDebuff?: 'defense' | 'attack' | 'vulnerability';
  shieldContacts?: number;
  rollingContacts?: number;
  fateReady?: boolean;
  followReady?: boolean;
  targetLostHp?: number;
}

// 条件挂在主动作的零时触发列表；按触发后立即进入子动作估算，保留原动作后摇。
export const heatRoutes:Readonly<Record<string,{check:number;first:number;water:number}>>={
  50029301:{check:80,first:1,water:500293103},
  50029401:{check:183,first:4,water:500294102},
  50029501:{check:151,first:5,water:500295102},
};
export function hotAtBranch(skill:string,elapsed=0) {
  return Math.round(elapsed*1000)+Math.round((heatRoutes[skill]?.check??0)*1000/60)>=40000;
}

export function conditionalTechniqueText(skill: PetSkill, attack: number, facts?: PetCastFacts) {
  const p = petProgram(skill);
  if (!p) return '\n当前档位没有对应的施放记录。';
  const notes: string[] = [];
  if(skill.id==='50030901')notes.push('按两次起手、四十次光柱和一次收尾全中估算，神圣惩戒在命中后叠加。');
  if (p.counter) notes.push(`护盾受接触后每次反击基础伤害 ${Math.round(attack * p.counter / 100)}，未发生接触时不计。`);
  if (p.rolling) notes.push(`每次滚动接触基础伤害 ${Math.round(attack * p.rolling.ratio / 100)}，间隔 ${p.rolling.interval} 秒；未指定接触次数时仅计砸地。`);
  if (p.execute) notes.push(`收割按目标已损生命的 ${p.execute.percent}% 估算，额外一击上限 ${Math.round(attack * p.execute.cap / 100)}。${p.execute.combined?'正文写合计上限，按独立伤害公式取值。':''}轴首未知已损生命时不预付额外伤害。`);
  if (p.hot) notes.push((hotAtBranch(skill.id,facts?.elapsed) ? '分支判定时已高热，末段撞击替换为火伤。' : '分支判定时尚未高热，末段保留水伤。')+'按判定后立即转入对应动作、命中时读取暴击率估算。');
  if (p.fate) notes.push(facts?.fateReady ? '已有缘聚，计入额外灵狐火焰。' : '轴首未叠满九层缘，不预付缘聚追加攻击。');
  if (p.follow) notes.push(facts?.followReady ? '已有糖葫芦，计入同伴撞击。' : '本次施放后才获得糖葫芦，首次不计后续撞击。');
  if (!facts?.spendMarks && (p.spend?.kind === 'bind' || p.spend?.kind === 'shock')) notes.push('纯控制消费不提高输出，推荐路线保留这枚印记。');
  return notes.length ? `\n${notes.join('')}` : '';
}
