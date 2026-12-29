import { selectedSkillLevel } from '../../logic/loadout';
import type { StatsResult } from '../../logic/stats';
import type { TeamMods } from '../../logic/damage';
import type { PlannedCast } from '../../logic/team';
import type { TeamMemberState, TeamSolveInput } from '../contracts';
import type { SupportPlan } from '../optimizer/supportPlan';
import { inheritedShield, shieldAmount, shieldBenefits } from './katalu';
import { isDerivedHeavy } from './derivedHeavy';
import { thornReduction } from './support';
import { mapleAttackBonus } from './maple';
import { misaResistance } from '../../data/combatRules';

/** 派生交接只读本成员的实际施放和分支。回调延迟读取常驻面板，不在规则中访问候选池。 */
interface ActionContext {
  member: number;
  actor: TeamMemberState;
  plan: SupportPlan;
  casts: readonly PlannedCast[];
  skills: TeamSolveInput['heroSkills'][string]['skills'];
  levels?: Readonly<Record<string, number>>;
  panel: () => StatsResult;
  grant: (skill: string, label: string, attributes: Record<string, number>, detail: string, stacks?: number) => void;
  modify: (skill: string, label: string, mods: TeamMods, detail: string, stacks?: number) => void;
}

type Rule = (ctx: ActionContext) => void;
function description(ctx: ActionContext, id: string) {
  const skill = ctx.skills.find(s => s.id === id);
  return skill && selectedSkillLevel(skill, ctx.levels)?.description;
}

const shield: Rule = ({ plan, member, actor, panel, grant }) => {
  if (!inheritedShield(plan, member)) return;
  const carrier = panel(), upgraded = actor.grade >= 6;
  const kind = inheritedShield(plan, member, 'ultimate') ? 'ultimate' : inheritedShield(plan, member, 'heavy') ? 'heavy' : 'guard';
  const label = kind === 'ultimate' ? '星决' : kind === 'guard' ? '精准防御' : '重击';
  const defense = (upgraded ? carrier.whiteTotals : carrier.totals)['3'];
  grant('10800522', '不屈者', { 2001: defense * (upgraded ? 0.4 : 0.2) },
    `${label}护盾存在时离场。按卡塔露${upgraded ? '基础' : '常驻面板'}防御力 ${defense.toFixed(2)} × ${upgraded ? 40 : 20}% 估算，持续24秒。`
    + `${label}理论盾量 ${shieldAmount(kind, carrier)}，不计破盾和实际吸收。`);
  if (actor.grade >= 1) grant('10800513', `继承${label}护盾`, shieldBenefits(actor.grade),
    '一定弦后护盾持续时间永久，按护盾未破裂估算。架势破坏效率与减伤不折算成伤害。');
};
const combo: Rule = ({ plan, member, panel, grant }) => {
  if (plan.maple?.member !== member || plan.maple.grade < 2) return;
  const source=panel(),attack=(source.formulaBase??source.totals)[1];
  grant('19900801', '喵喵连击 · 二定弦', { 2001: mapleAttackBonus(attack) },
    `继承喵喵连击后，按枫糖常驻攻击力 ${attack.toFixed(2)} × 8% 增加固定攻击力，不借主控面板或重复放大。`);
};
const mapleEcho: Rule = ({ casts, grant }) => {
  const ultimate = casts.findIndex(c => c.id === '19900813');
  if (ultimate < 0) return;
  const count = 1 + Math.min(2, casts.slice(ultimate + 1).filter(c => c.id === '19900812').length);
  grant('19900861', '喵呜斗志', { 55: 600 * count, 59: 600 * count }, '星决末击后先获得连击再检查天赋，后续星鸣每段各叠一次。', count);
  if (count === 3) grant('19900812', '闪亮旋风 · 第二段', { 21: 500 }, '额外施放第二段，全队伤害提高5%。');
};
const thorns: Rule = ctx => {
  const { actor, casts, modify } = ctx;
  const stacks = Math.min(actor.grade >= 1 ? 2 : 1, casts.filter(c => c.id === '10700201' && c.kind === '重击').length);
  if (!stacks) return;
  const text = description(ctx, '10700201');
  if (!text) return;
  modify('10700201', `荆棘 · ${stacks}层`, { defenseReduction: thornReduction(text) * stacks }, text, stacks);
  if (actor.grade >= 2) modify('10700201', '二定弦', {resistanceReduction:misaResistance},
    '重击第三击后，敌方木、风属性抗性降低15%，持续24秒。');
};
const detonate: Rule = ({ casts, actor, grant, modify }) => {
  const echo = casts.findIndex(c => c.id === '10100312');
  if (echo < 0 || !casts.slice(echo + 1).some(c => c.id === '10100301' && c.kind === '重击')) return;
  grant('10100361', '来点好玩的！', { 52: 1000 }, '重击引爆焰火，切换主控继承火属性伤害提高10%，持续24秒。');
  if (actor.grade >= 1) modify('10100301', '一定弦', { resistanceReduction: { 火: 12 } },
    '被引爆焰火的目标受到的火属性伤害提高12%，持续24秒。');
};
const water: Rule = ctx => {
  if (!ctx.casts.some(c => c.id === '10800201' && c.kind === '重击')) return;
  const text = description(ctx, '10800201');
  const reduction = Number(/降低敌方防御力([\d.]+)%/.exec(text ?? '')?.[1]);
  if (text && Number.isFinite(reduction)) ctx.modify('10800201', '流水之灵', { defenseReduction: reduction }, text);
};
const electric: Rule = ({ casts, actor, grant, modify }) => {
  if (!casts.some(c => c.id === '10800301' && c.kind === '重击')) return;
  modify('10800301', '追猎', { resistanceReduction: { 雷: 18 } }, '消耗蓄电的满蓄力按三箭全中估算，雷减抗至多3层。', 3);
  const ultimate = casts.findIndex(c => c.id === '10800313');
  if (actor.grade >= 4 && ultimate >= 0 && casts.slice(ultimate + 1).some(c => c.id === '10800301' && c.kind === '重击')) {
    grant('10800313', '星决后蓄力', { 1229: 1500 }, '四定弦：星决后的下一次蓄力重击已施放。');
  }
};
const boxing: Rule = ({ casts, actor, grant, modify }) => {
  const fourth = casts.findIndex(c => c.id === '10100701' && c.kind === '普攻' && c.times >= 4);
  if (fourth < 0) return;
  grant('10100761', '连珠拳！', { 127: actor.grade >= 1 ? 1200 : 600 }, '普攻第四段进入一次，不重复刷层。', actor.grade >= 1 ? 2 : 1);
  if (casts[fourth + 1]?.kind === '重击' && casts.slice(fourth + 2).some(c => c.id === '10100712')) {
    const bp = actor.grade >= 2 ? 1800 : 1000;
    grant('10100712', '强化蛟龙戏珠', { 52: bp, 54: bp }, '派生重击后强化星鸣，二定弦额外提高8%。');
  }
  if (actor.grade >= 4) modify('10100701', '第四段命中', { resistanceReduction: { 地: 2, 火: 2 } }, '按首次命中估算，未假定持续连按。');
};
const charged: Rule = ({ plan, member, grant }) => {
  if (plan.steps?.some(s => s.member === member && s.extension === 'charged' && s.paid.some(p => p.element === '地' && p.count))) {
    grant('19900361', '铛铛铛', { 1001: 1500 }, '第三段蓄力重击命中，全队攻击力提高15%，重复命中只刷新。');
  }
};
const strength: Rule = ({ plan, member, grant }) => {
  if (plan.steps?.some(s => s.member === member && isDerivedHeavy(s))) {
    grant('11200101', '怪力', { 222: 3000 }, '派生重击满蓄命中，按12秒内未过期估算。全队架势破坏效率提高30%，重复刷新，不等于易伤。');
  }
};
const rules: Record<string, readonly Rule[]> = {
  '108005': [shield], '199008': [combo, mapleEcho], '107002': [thorns], '101003': [detonate],
  '108002': [water], '108003': [electric], '101007': [boxing], '199003': [charged], '112001': [strength],
};
export function applySupportActions(context: ActionContext) {
  for (const rule of rules[context.actor.heroId] ?? []) rule(context);
}
