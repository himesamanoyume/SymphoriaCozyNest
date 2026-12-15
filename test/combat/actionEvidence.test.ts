import { expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { actionEvidence, referenceGap } from '../../src/combat/engine/actionEvidence';
import { markExtras } from '../../src/combat/rules/markExtras';
import { bundle, heroes } from './fixtures/data';

it('伤害来源使用实际引爆变体、印记条款及同档公式，不能把附伤或手填正文说成原生命中', () => {
  const skills = (id: string) => compileSkills(id, heroes[id], {}, bundle, 6);
  const balance = skills('101008'), base = balance[0].damage.find(d => d.chargedVariant)!;
  const source = actionEvidence(balance);
  expect(source(base)).toContain(`元素 ${base.nativeElementId}`);
  expect(source(base.chargedVariant!)).toContain(`元素 ${base.chargedVariant!.nativeElementId}`);
  expect(source(base.chargedVariant!)).not.toContain(`元素 ${base.nativeElementId}`);
  const x = skills('101010'), evidence = actionEvidence(x);
  expect(evidence(x[0].damage.find(d => d.key === '10101001:4')!)).toContain('按技能正文估算');
  expect(evidence(x[0].damage.find(d => d.mark)!)).toContain('合并为一次命中');
  expect(evidence(x.find(s => s.id === '10101013')!.damage.find(d => d.mark)!)).toContain('每枚单算');
  expect(evidence(markExtras('10101013', '火', 1)[0])).toContain('6 跳');
});

it('倍率核对只比较基础值；定弦加成与额外轨道不制造缺口，确有差异的本体保留说明', () => {
  const skills = compileSkills('107001', heroes['107001'], {}, bundle, 0);
  const d = skills[0].damage.find(d => d.key === '10700101:seg:0')!;
  expect(actionEvidence(skills)(d)).toContain('基础倍率合计待核');
  const ref = { ...d, key: d.block!, reference: true, ratio: d.formula!.baseRatio * d.hits };
  expect(referenceGap(ref, [{ ...d, ratio: d.ratio * 2 }, { ...d, inactiveVariant: true }])).toBeUndefined();
  expect(referenceGap(ref, [])).toBe(0);
  const ruby = compileSkills('103002', heroes['103002'], {}, bundle, 6);
  expect(actionEvidence(ruby)(ruby[0].damage.find(d => d.rubyStage === 12)!)).not.toContain('合计待核');
});
