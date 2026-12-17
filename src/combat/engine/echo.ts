import type { AxisLedgerRow } from '../../logic/axis';
import { selectedSkillLevel } from '../../logic/loadout';
import type { TeamSolveInput } from '../contracts';
import type { SupportPlan } from '../optimizer/supportPlan';
import { isDerivedHeavy, jessieFullHit } from '../rules/derivedHeavy';
import { echoCharges } from '../rules/support';
import { supportShield } from '../rules/katalu';
import { actionOf, carryPhase, castSequence, type CarryPhase } from './casts';
import type { PartyPanels } from './partyPanels';

interface EchoTiming {
  member: number;
  skill: string;
  level: number;
  base: number;
  /** 西芙莉雅后续攻击替换基础时间，先替换再按比例缩减。 */
  duration: number;
  seconds: number;
  panelBp: number;
  generalBp: number;
  gradeBp: number;
  charges: number;
  casts: number;
  follows: number;
  unproven: number[];
  /** 仅有明确间隔时，记录当次仍需的等待秒数。 */
  waits?: { row: number; seconds: number }[];
}
interface EchoChange {
  source: number;
  row: number;
  reason: string;
  change: number | 'refresh';
  /** 仅列本次触发前已经施放过、且没有刷新过的对象，不代表实际仍有剩余冷却。 */
  targets: number[];
  lockout?: number;
  uncertain: boolean;
}
interface CarryTiming {
  member: number;
  skill: string;
  phase: CarryPhase;
  level: number;
  /** Wiki 切换间隔，非已证实的技能冷却。0 行为准备期，重复施放不能由时间轴证明。 */
  wikiSeconds: number | null;
  rows: number[];
}
export interface EchoReport { skills: EchoTiming[]; changes: EchoChange[]; carries: CarryTiming[] }
type Ledger = { rows: Pick<AxisLedgerRow, 'component' | 'parent' | 'skipped' | 'signal' | 'shield' | 'resources' | 'time'>[] };

/** 只复核已执行的施放。轴没有时刻，减秒不能当作多一次施放，更不能提前存给后手。 */
export function echoReport(input: Pick<TeamSolveInput, 'heroSkills' | 'skillSelections'>,
  { team, party, main, panel }: PartyPanels, plan: SupportPlan | undefined, ledger: Ledger): EchoReport {
  const skills: EchoTiming[] = [], changes: EchoChange[] = [], carries: CarryTiming[] = [];
  if (!ledger.rows.length) return { skills, changes, carries };
  function carry(member: number, id: string, row: number) {
    const { heroId } = team[member];
    const known = carries.find(c => c.member === member && c.skill === id);
    if (known) { known.rows.push(row); return; }
    const skill = input.heroSkills[heroId]?.skills.find(s => s.id === id && s.kind === '星携技');
    const source = skill && selectedSkillLevel(skill, input.skillSelections?.[heroId]);
    const phase = source && carryPhase(source.description);
    if (source && phase) carries.push({ member, skill: id, phase, level: source.level, wikiSeconds: source.cooldownSeconds || null, rows: [row] });
  }
  const pending = new Set<number>(), triggered = new Map<number, number>();
  const charges = new Map<number, number[]>();
  let now: number | undefined;
  function cast(member: number, row: number, follow: boolean) {
    const { heroId, grade } = team[member];
    const id = `${heroId}12`;
    let timing = skills.find(s => s.member === member);
    if (!timing) {
      const skill = input.heroSkills[heroId]?.skills.find(s => s.id === id && s.kind === '星鸣技');
      const source = skill && selectedSkillLevel(skill, input.skillSelections?.[heroId]);
      if (!source || source.cooldownSeconds == null || follow) return;
      const base = source.cooldownSeconds;
      // 支援按完整本体命中；主控只有本体攻击组才进入这里，不由露米、超限或合击反推施放。
      const duration = id === '10700112' ? 18 : base;
      // CD_SKILL 和 CD_SKILL_3 分列。按同一携带者加算，SKILL_MIN_CD_PER 暂按基础时间的 25% 保底。
      const { totals } = panel(member);
      const generalBp = totals['115'] ?? 0, panelBp = totals['118'] ?? 0;
      const gradeBp = id === '11200212' && grade >= 1 ? 1600 : 0;
      const seconds = duration * Math.max(2500, 10000 - generalBp - panelBp - gradeBp) / 10000;
      timing = { member, skill: id, level: source.level, base, duration, seconds, generalBp, panelBp, gradeBp,
        charges: echoCharges(id, grade, source.description), casts: 0, follows: 0, unproven: [] };
      skills.push(timing);
    }
    if (follow) { timing.follows++; return; }
    timing.casts++;
    if (now === undefined) {
      if (timing.casts > timing.charges) timing.unproven.push(row);
    } else {
      // 每格从实际使用时开始冷却。等待不足仅记录，不虚构额外施放或修改印记账。
      const queue = charges.get(member) ?? [];
      while (queue.length && queue[0] <= now) queue.shift();
      if (queue.length >= timing.charges) {
        timing.unproven.push(row);
        (timing.waits ??= []).push({ row, seconds: Math.round((queue.shift()! - now) * 1000) / 1000 });
      }
      queue.push(now + timing.seconds);
      charges.set(member, queue);
    }
    pending.add(member);
  }
  function change(source: number, row: number, reason: string, change: EchoChange['change'], lockout?: number, shared = false) {
    const before = triggered.get(source);
    const uncertain = !!lockout && before !== undefined && now === undefined;
    if (lockout && before !== undefined && now !== undefined && now - before < lockout) return;
    if (lockout && !uncertain) triggered.set(source, now ?? 0);
    const targets = uncertain ? [] : (shared ? party : [source]).filter(member => pending.has(member));
    if (now !== undefined) for (const target of targets) {
      const queue = charges.get(target);
      if (!queue) continue;
      if (change === 'refresh') queue.length = 0;
      else for (let i = 0; i < queue.length; i++) queue[i] -= change;
      if (queue.every(t => t <= now!)) pending.delete(target);
    }
    if (change === 'refresh') pending.delete(source);
    changes.push({ source, row, reason, change, targets, lockout, uncertain });
  }
  const shield = (member: number, row: number) => change(member, row, '卡塔露技能获盾 · 全队', 1, 10, true);
  const refresh = (member: number, row: number) => change(member, row, '末音星决（同时刷新星携）', 'refresh');
  const overload = (member: number, row: number) => change(member, row, '阿比二定弦超限命中', 3, 15, true);
  const fullHit = (member: number, row: number) => change(member, row, '姬瑟贝露满蓄命中', 3);
  const charged = (member: number, row: number) => change(member, row, '诺诺四定弦第三段蓄力', 1);
  const heavy = (member: number, row: number) => change(member, row, '芃芃派生重击命中（每次施放暂计一次）', 1);
  const spear = (member: number, row: number) => change(member, row, '夏儿四定弦重击第二型', 1, 10);
  for (const step of plan?.steps ?? []) {
    const { member, skill, extension } = step;
    if (!step.chase && skill === `${team[member].heroId}12`) cast(member, 0, extension === 'mapleFollow');
    if (!step.chase && !extension) carry(member, skill, 0);
    if (supportShield(step)) shield(member, 0);
    if (skill === '10900113') refresh(member, 0);
    if ((skill === '10700313' || skill === '10700301') && step.paid.length && team[member].grade >= 2) overload(member, 0);
    if (skill === '11200101' && isDerivedHeavy(step)) fullHit(member, 0);
    if (extension === 'charged' && team[member].grade >= 4) charged(member, 0);
    if (extension === 'enhanceEcho') heavy(member, 0);
    if (extension === 'summerSpear' && team[member].grade >= 4) spear(member, 0);
  }
  const sequence = castSequence(ledger.rows.map(r => r.component));
  const { heroId, grade } = team[main];
  for (const [i, entry] of ledger.rows.entries()) {
    now = entry.time;
    if (now !== undefined) for (const [member, queue] of charges) {
      if (queue.every(t => t <= now!)) pending.delete(member);
    }
    if (entry.skipped) continue;
    const d = entry.component, row = (entry.parent ?? i) + 1, { start, summon } = sequence[i];
    if (start && d.carryPhase && actionOf(d) === '星携技') carry(main, d.key.split(':')[0], row);
    if (start && actionOf(d) === '星鸣技' && d.key.startsWith(`${heroId}12:`)) cast(main, row, entry.signal?.kind === 'comboFollow');
    if (summon || d.secondary) continue;
    if (heroId === '107003' && grade >= 2 && d.type === 'overload' && d.hits && entry.resources?.paid[d.element]) overload(main, row);
    if (d.type !== 'normal') continue;
    if (entry.shield) shield(main, row);
    if (start && heroId === '109001' && actionOf(d) === '星决技') refresh(main, row);
    if (start && heroId === '199003' && grade >= 4 && entry.signal?.kind === 'fullCharge') charged(main, row);
    if (start && d.block === '10100701:2' && d.hits) heavy(main, row);
    if (start && d.block === '10900201:3' && grade >= 4) spear(main, row);
    if (heroId === '112001' && jessieFullHit(d)) fullHit(main, row);
  }
  return { skills, changes, carries };
}
