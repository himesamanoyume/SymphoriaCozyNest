import { isDeepStrictEqual } from 'node:util';
import type { HeroSkillsMap } from '../../src/logic/loadout';
import type { HeroSegmentBundle } from '../../src/logic/heroSegments';
import { planSupports } from '../../src/logic/teamSolve';
import { compileSkills, suggestedProduction } from '../../src/combat/axisCompiler';
import { mainLedger } from '../../src/combat/engine/axisFacts';
import { actionOf, castSequence } from '../../src/combat/engine/casts';
import { transact } from '../../src/combat/engine/resources';
import { MARK_CAP } from '../../src/combat/rules/marks';
import type { Quantities } from '../../src/combat/engine/resources';

// 独立复核正文中的「一次完整本体、零前置、未付费」产出。未列出的主动技能应为零。
// 不通过运行时的正则生成预期，否则两条路径一起漏读时仍会通过。
const base: Record<string, Quantities> = {
  '10100312': { 火: 1 }, '10100313': { 火: 3 }, '10100322': { 火: 1 },
  '10100712': { 地: 1 }, '10100713': { 地: 3 }, '10100722': { 地: 1 },
  '10100812': { 地: 1 }, '10100813': { 地: 1 }, '10100821': { 地: 1 },
  '10101412': { 冰: 1 }, '10101413': { 暗: 2 }, '10101422': { 冰: 1 },
  '10200112': { 风: 1 }, '10200113': { 风: 3 }, '10700121': { 木: 1 },
  '10400112': { 暗: 1 }, '10400113': { 暗: 2 },
  '10700212': { 风: 1 }, '10700213': { 木: 1, 风: 1 }, '10700312': { 水: 2 },
  '10800112': { 火: 1 }, '10800121': { 火: 1 }, '10800213': { 冰: 1 },
  '10800312': { 雷: 1 }, '10800313': { 雷: 3 }, '10800322': { 雷: 1 },
  '10800512': { 地: 1 }, '10800513': { 地: 1 }, '10900213': { 光: 1 },
  '11100112': { 风: 2 }, '11200112': { 雷: 1, 暗: 1 }, '11200212': { 光: 1 },
  '19900312': { 地: 1 }, '19900812': { 光: 1 }, '19900813': { 光: 2, 木: 1 }, '19900822': { 光: 1 },
};
function expected(id: string, grade: number): Quantities {
  if (id === '10100713' && grade >= 6) return { 地: 4 };
  if (id === '10101021' && grade >= 2 || id === '10700112' && grade >= 1) return { 风: 1 };
  if (id === '10101013' && grade >= 4) return { 光: 1 };
  if (id === '10101412' && grade >= 4) return { 冰: 2 };
  if (id === '10800112' && grade >= 2) return { 火: 1, 风: 1 };
  if (id === '19900321' && grade >= 2) return { 地: 2 };
  return base[id] ?? {};
}

/** 一次独立施放检查总量，不证明逐击时点、重复施放间隔或条件派生。 */
export function checkSupportMarks(heroes: HeroSkillsMap, bundle: HeroSegmentBundle) {
  const problems: string[] = [], checked = new Set<string>();
  let rows = 0, charges = 0, carries = 0;
  for (const [heroId, hero] of Object.entries(heroes)) {
    const active = hero.skills.filter(s => ['星携技', '星鸣技', '星决技'].includes(s.kind));
    if (active.length !== 3) problems.push(`${heroId} 主动技能数 ${active.length}`);
    for (let level = 1; level <= 12; level++) for (let grade = 0; grade <= 6; grade++) {
      const levels = Object.fromEntries(hero.skills.map(s => [s.id, level]));
      const compiled = compileSkills(heroId, hero, levels, bundle, grade);
      const member = { heroId, grade, level: 100, pet: null, equipment: [] };
      const plans = planSupports([], 0, heroes, {}, undefined, { [heroId]: levels }, { alternate: false, chases: 0 })([
        { ...member, heroId: heroId === '107001' ? '107002' : '107001' }, member,
      ]);
      const plan = plans.find(p => !p.payments.length);
      if (!plan?.steps) { problems.push(`${heroId}@${level} 定弦${grade} 缺少无消费支援计划`); continue; }
      let inventory: Quantities = {};
      for (const step of plan.steps) {
        const receipt = transact(inventory, {}, expected(step.skill, grade), MARK_CAP);
        const late = step.skill === '10800213';
        if (!isDeepStrictEqual(step.before, inventory) || !isDeepStrictEqual(step.gained, late ? {} : receipt.gained)
          || !isDeepStrictEqual(step.later, late ? receipt.gained : {})) problems.push(`${step.skill}@${level} 定弦${grade} 支援产印不符`);
        inventory = receipt.after;
      }
      if (!isDeepStrictEqual(plan.opening, inventory)) problems.push(`${heroId}@${level} 定弦${grade} 支援开场库存不符`);
      for (const { id } of active) {
        const key = `${id}@${level} 定弦${grade}`;
        const skill = compiled.find(s => s.id === id);
        if (!skill || skill.level !== level) { problems.push(`${key} 没有同级本体`); continue; }
        // 枫糖第二段需要喵喵连击；勇气之灵降临算作星决支付后的产出，不额外算施放。
        const body = skill.damage.filter(d => !d.reference && !d.mark && !d.markParent && !d.secondary
          && d.castGroup !== '19900812:follow' && (d.key === '10800213:1' || (actionOf(d) === skill.kind && (!d.summon || d.summonCast))));
        const entries = body.map((component, i) => ({ component, hits: 5, consume: {}, produce: suggestedProduction(skill, component, body.slice(0, i)) }));
        const ledger = mainLedger(entries, {}, heroId, grade);
        const casts = plan.steps.filter(c => c.skill === id);
        if (skill.kind === '星携技') {
          // 独立用技能主键与准备位置核对正文。姬瑟贝露的子技能 11200122 不能当作离场。
          const enter = id.endsWith('21'), phase = enter ? 'enter' : 'leave';
          const position = enter ? 0 : plan.steps.length - 1;
          if ((!enter && !id.endsWith('22')) || plan.steps[position]?.skill !== id || !body.length
            || body.some(d => d.carryPhase !== phase) || skill.damage.some(d => d.carryPhase && !body.includes(d))) {
            problems.push(`${key} 星携阶段、施放位置或反击归属不符`);
          }
          carries++;
        }
        const times = ['10800212', '10900112'].includes(id) || id === '10100312' && grade >= 2 ? 2 : 1;
        const stated = /星鸣技可充能(\d+)次/.exec(skill.description);
        if ((['10800212', '10900112'].includes(id) && Number(stated?.[1]) !== times)
          || casts.length !== times || casts.some((c, i) => times === 2 && c.charge !== i + 1)) {
          problems.push(`${key} 支援充能次数不符`);
        }
        if (castSequence(body).filter(c => c.start).length !== 1 || ledger.blockedRows.length) problems.push(`${key} 本体施放或动作前置异常`);
        const want = expected(id, grade);
        if (!isDeepStrictEqual(ledger.production, want)) {
          problems.push(`${key} 主控产印不符 ${JSON.stringify({ expected: want, main: ledger.production })}`);
        }
        checked.add(id);
        charges += casts.length - 1;
        rows++;
      }
    }
  }
  for (const id of Object.keys(base)) if (!checked.has(id)) problems.push(`支援产印来源失效 ${id}`);
  return { rows, charges, carries, skills: checked.size, problems };
}
