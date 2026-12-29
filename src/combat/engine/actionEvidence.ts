import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { baseTotal, matchesTotal } from '../formulas/segmentGroups';

/** 只核对零定弦合计，不能用倍率差选择动作、补段或反推命中。 */
export function referenceGap(reference: DamageComponent, rows: readonly DamageComponent[]) {
  if (!reference.reference) return;
  const parts = rows.filter(d => (d.referenceKey ?? d.block) === reference.key && !d.reference && !d.inactiveVariant);
  const total = baseTotal(parts);
  if (!parts.length || !matchesTotal(total, reference.ratio)) return total;
}

const hits: Record<NonNullable<DamageComponent['hitEvidence']>, string> = {
  windows: '按客户端判定起始帧估算全中', contacts: '接触窗口按全中估算', label: '命中按动作标签估算',
  ratio: '次数按同动作单枚倍率与合计推导', description: '次数按技能正文估算',
};

/** 说明读取最终采用的组件，包括持印替换、派生与旧轴键。只在展示阶段建立，不参与候选评分。 */
export function actionEvidence(skills: readonly ParsedSkill[]) {
  const gaps = new Map<string, string>(), levels = new Map<string, number>();
  for (const skill of skills) {
    levels.set(skill.id, skill.level);
    for (const d of skill.damage) if (d.reference) {
      const total = referenceGap(d, skill.damage);
      if (total !== undefined) gaps.set(d.key, `基础倍率合计待核：正文 ${d.ratio}%，已归属组 ${Number(total.toFixed(3))}%。仅计实际选中的组，不补差额。`);
    }
  }
  return (d: DamageComponent) => {
    const level = d.key.includes(':inherited:') ? undefined : levels.get(d.key.split(':')[0]);
    const source = [`动作 ${d.key}${level ? ` · Lv${level}` : ''}`];
    if (d.reference) source.push('正文合计仅供参考，不单独施放或计伤。');
    else if (d.inactiveVariant) source.push('旧轴并列轨道，不另计伤。');
    else if (d.markParent) source.push(`印记附伤 · ${d.sourceText}`);
    else if (d.mark) source.push(`印记超限 · 按实际付款，${d.mark.perMark ? '每枚单算一次命中' : '同属性合并为一次命中'}。`);
    else if (d.key==='10800212:0' && d.nativeHits) source.push('六种同级元素交替，按生成后立即启动、继承角色面板估算。正文合计为前40击，一定弦延长至80击。暴击率按施放起24秒估算，召唤退场是否提前清除尚不确定。');
    else if (d.launchHit) source.push(`球体一击，落地后${d.hits-1}击，各按同级公式独立计算回能。按近身接触后立即生成地爆估算。`);
    else if (d.formula) {
      const rows = d.formula.rows.length ? `，来源行 ${d.formula.rows.join('、')}` : '';
      source.push(`客户端公式 ${d.formula.id}，子动作 ${d.nativeSkillId}，元素 ${d.nativeElementId}${rows}。`);
      if (d.finalElement) source.push(`末击元素 ${d.finalElement.id}，按末击一次估算，碰撞间隔未知。`);
    } else if (d.nativeHits) {
      source.push(`按同级原生元素逐击计算，共 ${d.nativeHits.length} 击。`);
    } else if (d.secondary) source.push(d.sourceText);
    else if (!d.castOnly) source.push('倍率按技能正文估算，缺少可单独归属的同级原生公式。');
    if (d.hitEvidence) source.push(`${hits[d.hitEvidence]}，本组 ${d.hits} 击。`);
    const gap = gaps.get(d.referenceKey ?? d.block ?? d.key);
    if (gap) source.push(gap);
    return source.join('\n');
  };
}
