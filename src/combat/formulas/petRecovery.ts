import evidence from '../../data/hit-windows.json';
import { basisValue, computeHeal } from '../../logic/damage';
import type { FactorDef } from '../../logic/petBuild';
import type { DamageBasis } from '../../logic/skills';

interface Recovery {
  el: number;
  kind: string;
  basis: string;
  ratio: number;
  ticks: number;
  interval: number;
  target: string;
  formula?: number;
  frames?: number[];
}
const tracks: Readonly<Record<string, Recovery[]>> = evidence.petRecovery;
const gentle: Record<string, number> = { '532086': 1000, '532087': 1500, '532088': 2000 };

/** 单个受益者的理论量，不是有效治疗或当前盾值。奇波不是携带者，不冒充角色的治疗或在场事件。 */
export function petRecovery(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[]) {
  const effects = tracks[skill] ?? [];
  const bonus = factors.reduce((sum, f) => sum + (gentle[f.id] ?? 0) + (f.static ? f.attributes['23'] ?? 0 : 0), 0);
  const totals = { ...panel, '23': bonus };
  return effects.map(effect => {
    const basis = effect.basis as DamageBasis;
    const unit = effect.kind === 'shield' ? Math.round(basisValue(totals, basis) * effect.ratio / 100)
      : computeHeal({ key: `${skill}:${effect.el}`, label: '奇波治疗', sourceText: '', basis, ratio: effect.ratio }, totals);
    return { ...effect, unit, total: unit * effect.ticks };
  });
}

export function petRecoveryText(skill: string, panel: Readonly<Record<string, number>>, factors: readonly FactorDef[]) {
  const rows = petRecovery(skill, panel, factors);
  if (!rows.length) return '';
  const parts = rows.map(row => {
    const target = row.target === '范围' ? '范围内每人' : '每人';
    if (row.kind === 'shield') return `${target}护盾 ${row.unit}`;
    const source = row.kind === 'estimate' ? '（按正文估算）' : '';
    const ticks = row.ticks > 1 ? ` × ${row.ticks} 次` : '';
    return `${target}治疗 ${row.unit}${ticks}${source}`;
  });
  return `\n按本奇波常驻面板估算：${parts.join('；')}。未计受疗方加成与溢出，不计入输出伤害。`;
}
