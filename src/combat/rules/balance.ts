import type { DamageComponent, ParsedSkill } from '../../logic/skills';

// 地伤变体与本体一一对应。第三、四段的部分伤害不参与替换，不能给所有地伤逐击乘1.2。
const replacements = new Map([[101008102, 101008182], [101008106, 101008184], [101008111, 101008186],
  [101008118, 101008188], [101008084, 101008190]]);
const order = [101008102, 101008103, 101008106, 101008107, 101008110, 101008111, 101008112,
  101008116, 101008125, 101008117, 101008118, 101008119, 101008027, 101008041, 101008033, 101008034,
  101008080, 101008081, 101008084, 101008087, 101008088];

/** 保留旧 seg 键。替换轨道仅作运行时引用，不给自动选择列表再添加一套伤害。 */
export function compileBalance(skill: ParsedSkill, damage: DamageComponent[]) {
  const byId = new Map(damage.map(d => [d.nativeElementId, d]));
  const rank = (d: DamageComponent) => order.indexOf(d.nativeElementId!);
  const sorted = damage.filter(d => rank(d) >= 0).sort((a, b) => rank(a) - rank(b));
  let next = 0;
  for (const [i, d] of damage.entries()) if (rank(d) >= 0) damage[i] = sorted[next++];
  for (const d of sorted) {
    const stage = /^强化重击([1-4])伤害(\d+)/.exec(d.nativeLabel ?? '');
    if (stage) {
      d.castGroup = `10100843:${stage[1]}`;
      d.name = `强化重击 第${stage[1]}段 · ${stage[2]}组${d.element}伤`;
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
    }
    const el = replacements.get(d.nativeElementId!);
    if (!el) continue;
    const variant = byId.get(el);
    if (!variant || variant.nativeSkillId !== d.nativeSkillId || variant.element !== '地' || d.hits !== 1 || !variant.formula) {
      throw Error(`佩佩引爆轨道缺失 ${skill.id}/${skill.level}/${el}`);
    }
    const name = `${d.name} · 引爆`;
    d.chargedVariant = { ...variant, block: d.block, castGroup: d.castGroup, name, label: `${name} · ${variant.ratio}%`,
      sourceText: `${d.sourceText} · 持印时替换为元素 ${el}。` };
  }
  const delta = sorted.reduce((sum, d) => d.chargedVariant
    ? sum + d.chargedVariant.formula!.baseRatio - d.formula!.baseRatio : sum, 0);
  const ultimate = skill.id === '10100813';
  if (!ultimate && skill.id !== '10100801') return;
  const text = skill.damage.find(d => d.key === (ultimate ? '10100813:0' : '10100801:2'));
  const multiplier = ultimate ? 0.3 : 0.2;
  if (!text || Math.abs(delta - text.ratio * multiplier) > 0.151) throw Error(`佩佩引爆增量不符 ${skill.id}/${skill.level}`);
}
