import { selectedSkillLevel, type HeroData } from '../../logic/loadout';
import type { PlannedCast } from '../../logic/team';
import type { LayerInput } from '../../logic/layers';
import type { TeamMods } from '../../logic/damage';
import type { SupportPayment } from '../optimizer/supportPlan';
import { coffinBonus, scaleSupport, travelerResistance } from './support';
import { propertyBp } from '../../data/combatRules';

interface SourceSkill {
  id?: string;
  title: string;
  levels: { level: number; description: string }[];
}
interface Transfer {
  sourceId: string;
  title: string;
  detail: string;
  stacks: number;
  attributes?: Record<string, number>;
  mods?: TeamMods;
}
interface Context {
  skillLevel: number;
  grade: number;
  paid: boolean;
  facts: LayerInput;
  count: (skill: string) => number;
  percent: (pattern: RegExp) => number;
  scaled: (stacks?: number) => Record<string, number>;
  coffin: () => number;
  waitForHeal: boolean;
}
interface Rule {
  /** 被动效果的触发动作与来源技能不同；缺省要求施放来源技能本体。 */
  trigger?: string | readonly string[];
  resolve: (ctx: Context) => Pick<Transfer, 'attributes' | 'mods'> & { stacks?: number } | undefined;
}
const attributes = (values: Record<string, number>): Rule => ({ resolve: () => ({ attributes: { ...values } }) });

/** 只定义可交接的技能效果。同一技能按 ID 读取一次，个人状态不参与跨技能去重。
 * 目标减防、共享趁胜追击及需要特定顺序的派生动作由各自的事件路径结算。 */
const rules: Record<string, Rule> = {
  '10100313': attributes({ 1229: 2400 }),
  '10100713': attributes({ 52: 2000, 54: 2000 }),
  '10101413': { resolve: ({ skillLevel }) => ({ attributes: { 21: propertyBp(101014142,skillLevel) } }) },
  '10101461': { trigger: '10101412', resolve: ({ count, coffin }) => {
    const stacks = Math.min(3, count('10101412') + count('10101413'));
    return { stacks, mods: { allElement: stacks * coffin() } };
  } },
  '10200112': attributes({ 53: 2000 }),
  '10200122': { resolve: ({ percent }) => ({ attributes: { 22: percent(/接下来受到的伤害将降低([\d.]+)%/) * 100 } }) },
  '10700213': { resolve: ({ paid, scaled }) => paid ? { attributes: scaled() } : undefined },
  '10700261': { trigger: ['10700212', '10700213'], resolve: ({ facts, scaled }) => {
    const stacks = Math.min(4, (facts.pickups?.灵木之种 ?? 0) + (facts.pickups?.蝶生之种 ?? 0));
    return stacks ? { stacks, attributes: scaled(stacks) } : undefined;
  } },
  '10700313': { resolve: ({ skillLevel }) => ({ mods: { mitigationReduction: -propertyBp(107003263,skillLevel)/100 } }) },
  '10800212': { resolve: ({ scaled }) => ({ attributes: scaled() }) },
  '10800213': { resolve: ({ paid, skillLevel }) => paid ? { attributes: { 7: propertyBp(108002012,skillLevel) } } : undefined },
  '10800261': { trigger: '10800222', resolve: ({ facts, waitForHeal, scaled }) =>
    (facts.skillHeals ? facts.skillHeals['10800222'] : waitForHeal) ? { attributes: scaled() } : undefined },
  '10800313': attributes({ 58: 2000 }),
  '10800361': { trigger: '10800312', ...attributes({ 1001: 1000 }) },
  '10800512': { resolve: ({ paid, grade }) => paid ? { mods: { mitigationReduction: grade >= 6 ? 20 : 10 } } : undefined },
  '11100112': { resolve: () => ({}) }, // 交接烙印授权，实际破坏由 transferReactions 判定。
  '11100161': { trigger: ['11100121', '11100112'], resolve: ({ facts }) => {
    const stacks = Math.min(6, facts.chase ?? 0);
    return stacks ? { stacks, attributes: { 8: 800 * stacks } } : undefined;
  } },
  '11200212': { resolve: ({ grade }) => ({ attributes: { 1001: grade >= 1 ? 1600 : 800 } }) },
  '11200213': { resolve: ({ paid, grade }) => paid ? { attributes: { '21:301': grade >= 6 ? 3000 : 1500 } } : undefined },
  '11200222': attributes({ 1001: 800 }),
  '19900112': { resolve: ({ grade }) => ({ attributes: { 29: grade >= 4 ? 1500 : 1000 } }) },
  '19900122': { resolve: ({ skillLevel }) => ({ attributes: { 1001: propertyBp(199001049,skillLevel) } }) },
  '19900161': { trigger: '19900112', resolve: ({ grade }) => ({ mods: travelerResistance(grade) }) },
  '19900812': attributes({ 1001: 500 }),
  '19900813': attributes({ 1229: 600 }),
};

export const preparedSkillIds = new Set(Object.keys(rules));
export function preparedSkills(hero: HeroData, skills: readonly SourceSkill[], levels: Readonly<Record<string, number>> | undefined,
  level: number, grade: number, casts: readonly PlannedCast[], facts: LayerInput, payments: readonly SupportPayment[], waitForHeal = true,panel?:Record<string,number>) {
  const out: Transfer[] = [];
  const count = (id: string) => casts.reduce((n, c) => n + (c.id === id ? c.times : 0), 0);
  const seen = new Set<string>();
  for (const skill of skills) {
    const id = skill.id;
    if (!id || !preparedSkillIds.has(id) || seen.has(id) || !id.startsWith(hero.id)) continue;
    seen.add(id);
    const rule = rules[id];
    const trigger = rule.trigger ?? id;
    if (!(typeof trigger === 'string' ? count(trigger) : trigger.some(count))) continue;
    const source = selectedSkillLevel(skill, levels);
    if (!source) continue;
    const detail = casts.find(c => c.id === id)?.text ?? source.description;
    const effect = rule.resolve({ skillLevel: source.level, grade, facts, count, waitForHeal, paid: payments.some(p => p.skill === id && p.count > 0),
      coffin: () => coffinBonus(hero, level, grade,panel),
      scaled: (stacks = 1) => scaleSupport(id, hero, level, grade, stacks,panel),
      percent(pattern) {
        const value = Number(pattern.exec(detail)?.[1]);
        if (!Number.isFinite(value)) throw Error(`队友技能参数缺失 ${id} Lv${source.level}`);
        return value;
      },
    });
    if (!effect) continue;
    if (id === '10100313') out.push({ sourceId: id, title: '灼灼', stacks: 2, attributes: { 1229: 1600 },
      detail: '星决技获得2层灼灼，每层全队超限强度提高8%。' });
    out.push({ sourceId: id, title: skill.title, detail, stacks: 1, ...effect });
  }
  return out;
}
