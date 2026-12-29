import { endsAt } from '../engine/events';
import type { AxisEntry, prepareAxis } from '../../logic/axis';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { HeroAction } from '../engine/heroActions';
import { actionOf, castSequence } from '../engine/casts';
import { isSummonHit } from '../formulas/summons';
import type { SupportPlan } from '../optimizer/supportPlan';
import { resolveHeroFormula, type HeroFormulas } from '../formulas/hero';

const first = '19900812:cast', explicit = '19900801:2';
const burstId = 199008412;

// 199008312 生成即检查；199008313 不随法阵删除。无位移信息时按主控一直在范围内估算。
export const mapleArea={intervalMs:500,lastMs:9500,retainMs:10000,attributes:{1229:600}} as const;
export const mapleAreaSeconds=(mapleArea.lastMs+mapleArea.retainMs)/1000;

/** 旧轴紧邻本体的显式行也按连击处理；孤立的同键行会在预检时被阻止。 */
export function followsParent(row:{derived?:string;skipped?:string;component:DamageComponent}) {
  return !row.skipped && (row.derived==='继承连击'||row.derived==='喵喵连击'||row.component.key===explicit&&row.component.secondary);
}

export interface MapleSource { member: number; grade: number }

/** 199008405 在获得连击时取 source.ATK[4]，增加固定攻击，星鸣只检查持有状态。 */
export function mapleAttackBonus(attack:number) {
  return Math.fround(Math.fround(attack*800)/10000);
}

/** 只有准备期实际施放星决且随后离场，才把连击交给主控。无时间戳暂按24秒内未过期。 */
export function inheritedCombo(plan: SupportPlan, team: readonly { heroId: string; grade: number }[]): MapleSource | undefined {
  const steps = plan.steps ?? [];
  const at = steps.findIndex(s => s.skill === '19900813');
  if (at < 0) return;
  const member = steps[at].member, actor = team[member];
  if (actor?.heroId === '199008' && actor.grade >= 1 && steps.slice(at + 1).some(s => s.member === member && s.skill === '19900822')) {
    return { member, grade: actor.grade };
  }
}

/** 12档正文均为2%，一定弦提高50%。
 * 继承者暂按主控攻击力计。枫糖星决自身已命中，二定弦爆炸属于准备期，不给主控重置冷却。 */
export function applyInheritedCombo(ledger: ReturnType<typeof prepareAxis>) {
  const rows: typeof ledger.rows = [];
  // 插入继承连击会推后原结算行号。火、光附伤须继续指向原付款行，而不是前面的连击。
  const positions = [0];
  for (const row of ledger.rows) {
    positions.push(rows.length + 1);
    rows.push(row.paymentRow ? { ...row, paymentRow: positions[row.paymentRow] } : row);
    const d = row.component;
    if ((row.time ?? 0) >= 24 || row.skipped || (row.derived && row.derived !== '普攻自动追击') || d.secondary || d.castOnly || d.mark || d.markParent || d.type !== 'normal'
      || !d.hits || isSummonHit(d) || actionOf(d) === '星结合击' || actionOf(d) === '绽放' || d.key === '10700101:4') continue;
    const note = '继承枫糖喵喵连击：按主控本体各击快照追加3%攻击力真伤估算，沿用该段目标数，不重复触发附伤。';
    const component: DamageComponent = { key: `19900801:inherited:${row.parent}`, name: '枫糖 · 喵喵连击',
      label: `继承连击 · 3% ×${d.hits}`, category: '附加伤害', type: 'true', element: '无', secondary: true,
      basis: 'ATK', ratio: 3, hits: d.hits, canCrit: false, sourceText: note };
    const resources = { before: row.after, after: row.after, requested: {}, paid: {}, gained: {}, missing: {}, overflow: {} };
    rows.push({ parent: row.parent, time: row.time, targets: row.targets, derived: '继承连击', component, resources, note,
      before: row.after, after: row.after, failed: [], ok: true, skipped: undefined, blocked: undefined,
      paymentRow: undefined, impacts: undefined, supplied: undefined, windGained: undefined, triggeredWill: false, beforeAction: undefined, restoreBefore: undefined, breakAfterHit: undefined, signal: undefined, shield: undefined, seed: undefined });
  }
  return { ...ledger, rows };
}

/** 星鸣首段无伤害。二定弦爆炸按正文合计和单击倍率推算。 */
export function compileMaple(skills: ParsedSkill[], grade: number, formulas?: HeroFormulas) {
  const basic = skills.find(s => s.id === '19900801');
  const echo = skills.find(s => s.id === '19900812');
  if (echo) {
    const text = echo.description.split('在「喵喵连击」')[0];
    if (!text.includes('全队攻击力提高5%') || !text.includes('获得1枚光印记')) throw Error(`枫糖星鸣首段变化 Lv${echo.level}`);
    for (const d of echo.damage) if (d.nativeElementId === 199008030 || d.key === '19900812:0') {
      d.castGroup = '19900812:follow';
      d.name = '星鸣第二段';
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
    }
    echo.damage.unshift({ key: first, name: '星鸣第一段（仅施放）', label: '星鸣第一段 · 全队攻击力提高5%',
      basis: 'ATK', ratio: 0, hits: 0, element: '无', category: '星鸣技', type: 'normal', canCrit: false,
      sourceText: text.trim(), castOnly: true, castGroup: first });
  }
  const base = basic?.damage.find(d => d.key === explicit);
  if (!basic || !base || base.type !== 'true') return;
  const hit: DamageComponent = { ...base, name: '喵喵连击', secondary: true, category: '附加伤害', element: '无',
    ratio: base.ratio * (grade >= 1 ? 1.5 : 1), canCrit: false };
  hit.label = `${hit.name} · ${hit.ratio}%`;
  let burst: DamageComponent | undefined;
  if (grade >= 2 && formulas) {
    const owner = '19900842', level = basic.level;
    const result = resolveHeroFormula(formulas, { skillId: owner, level, elementId: burstId }, grade);
    const hits = result?.kind === 'damage' ? 250 / result.ratio : 0;
    if (hits !== 4 || result?.kind !== 'damage' || formulas.elements[burstId].type !== 6) {
      throw Error(`枫糖二定弦爆炸倍率不符 Lv${level}`);
    }
    burst = { ...hit, key: '19900801:combo:burst', native: true, nativeSkillId: owner, nativeElementId: burstId,
      recovery: formulas.elements[burstId].recovery,
      name: '喵喵连击 · 二定弦爆炸', label: '二定弦爆炸 · 62.5% ×4', ratio: result.ratio, hits, hitEvidence: 'ratio',
      sourceText: '二定弦合计250%真伤按4击估算。无时间戳仅计首次，不预付10秒冷却后的触发。',
      formula: { id: result.evidence.formula, rows: result.evidence.rows, ratio: result.ratio, baseRatio: result.baseRatio, gradeBonusBp: result.gradeBonusBp } };
  }
  for (const skill of skills) {
    const legacy = skill.damage.filter(d => d.key === explicit || d.nativeElementId === burstId);
    if (legacy.length) {
      skill.legacyDamage = [...(skill.legacyDamage ?? []), ...legacy.map(d => d.key === explicit ? hit : { ...d, secondary: true })];
      skill.damage = skill.damage.filter(d => !legacy.includes(d));
    }
    for (const d of skill.damage) if (!d.castOnly && !d.mark && !d.markParent && d.type === 'normal') d.combo = { hit, burst };
    if (skill.id === '19900813') {
      const field = skill.damage.find(d => d.nativeElementId === 199008038 || d.key === '19900813:1');
      const body = skill.damage.find(d => !d.reference && d !== field && !d.secondary);
      if (body && field) body.mapleField = field;
    }
  }
}

/** 连击只响应已执行的本体命中，不让真伤再触发自身。旧轴相邻手填行消耗对应派生，不重复生成。 */
export function mapleActions(entries: AxisEntry[], grade = 0, clock?: readonly number[]): HeroAction[] {
  const result: HeroAction[] = [];
  const sequence = castSequence(entries.map(r => r.component));
  let combo = false, second = false, field = false;
  let comboEnd = 0, secondEnd = 0, nextBurst = 0, pendingCombo = false;
  for (let parent = 0; parent < entries.length; parent++) {
    const now = clock?.[parent] ?? 0;
    if (now >= comboEnd) combo = false;
    if (now >= secondEnd) second = false;
    const row = entries[parent], d = row.component, kind = actionOf(d), { start } = sequence[parent];
    const action: HeroAction = { parent, row };
    result.push(action);
    if (d.reference) continue;
    if (d.key === explicit || d.nativeElementId === burstId) {
      action.blocked = '没有对应的连击命中，或二定弦未解锁、冷却未确认';
      continue;
    }
    if (d.key === first) {
      second = combo;
      secondEnd = endsAt(now,10);
      if (combo) action.signal = { kind: 'comboCast', afterHit: 0 };
      action.note = `全队攻击力提高5%，本段没有伤害。${combo ? '可在10秒内施放第二段。' : '施放时没有喵喵连击，不能派生第二段。'}`;
      continue;
    }
    if (d.castGroup === '19900812:follow') {
      if (!second) { action.blocked = '需要在喵喵连击期间先施放星鸣第一段'; continue; }
      second = false;
      action.signal = { kind: 'comboFollow', afterHit: 0 };
      action.note = '按第一段后10秒内施放估算，消耗一次第二段机会。';
    }
    const body=kind==='星决技'&&(d.nativeElementId===199008039||d.nativeElementId===199008040);
    const before=combo;
    if (d.nativeElementId === 199008038 || d.key === '19900813:1') {
      if (!field) { action.blocked = '需要先施放星决，每个法阵只结算一次完整十跳'; continue; }
      if(pendingCombo)action.signal={kind:'combo',afterHit:0};
      pendingCombo=false;
      field = false;
    } else if (body) {
      if(start){field=true;pendingCombo=true;}
      // 星决本体 120–138 帧，连击第 139 帧才授予，141 帧检查持有层数。
      if(d.nativeElementId===199008040){action.signal={kind:'comboCast'};pendingCombo=false;}
      action.note = '星决本体只使用此前的连击，末击后获得连击并触发喵呜斗志。';
    } else if (start && ['重击', '极限反击', '完美招架'].includes(kind)) {
      action.signal = { kind: 'combo', afterHit: 0 };
      combo = true;
    }
    if (action.signal?.kind === 'combo' || body&&d.nativeElementId===199008040) {
      combo=true;
      comboEnd = endsAt(now,grade >= 1 ? 24 : 10);
    }
    if (!(body?before:combo) || !d.combo || !d.hits) continue;
    const append = (component: DamageComponent, derived: HeroAction['derived'], manual: boolean) => {
      const targets = row.hits ?? 1;
      if (manual) {
        const source = entries[++parent];
        result.push({ parent, row: { ...source, component, hits: Math.min(targets, source.hits ?? 1), consume: {}, produce: {} } });
      } else result.push({ parent: action.parent, derived, row: { component, hits: targets, consume: {}, produce: {} } });
    };
    append({ ...d.combo.hit, hits: d.hits }, '喵喵连击', entries[parent + 1]?.component.key === explicit);
    if (now >= nextBurst && d.combo.burst) {
      nextBurst = endsAt(now,10);
      append(d.combo.burst, '连击爆炸', entries[parent + 1]?.component.nativeElementId === burstId);
    }
  }
  return result;
}
