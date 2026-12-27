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
  expect(evidence(x[0].damage.find(d => d.key === '10101001:4')!)).toContain('次数按同动作单枚倍率与合计推导');
  const water = skills('108002');
  expect(actionEvidence(water)(water.flatMap(s=>s.damage).find(d=>d.key==='10800212:0')!)).toContain('一定弦延长至80击');
  expect(evidence(x[0].damage.find(d => d.mark)!)).toContain('合并为一次命中');
  expect(evidence(x.find(s => s.id === '10101013')!.damage.find(d => d.mark)!)).toContain('每枚单算');
  expect(evidence(markExtras('10101013', '火', 1)[0])).toContain('6 跳');
});

it('单组投射物按独立子动作、元素和全部十二档正文核实次数，不改键或按定弦反推', () => {
  for (const [key, owner, el, hits] of [
    ['10100322:1', '10100325', 101003191, 3], ['10700201:2', '10700215', 107002158, 3],
    ['10800301:6', '10800315', 108003130, 3], ['19900801:1', '19900810', 199008007, 5],
    ['19900822:0', '19900822', 199008029, 10], ['19900822:2', '19900849', 199008042, 5],
  ] as const) {
    const id = key.slice(0, 6), skill = key.split(':')[0];
    for (let level = 1; level <= 12; level++) {
      const rows = compileSkills(id, heroes[id], { [skill]: level }, bundle, 0).find(s => s.id === skill)!.damage;
      const children = rows.filter(d => d.block === key && !d.inactiveVariant);
      expect(children, `${key} Lv${level}`).toMatchObject([{ nativeSkillId: owner, nativeElementId: el, hits, hitEvidence: 'ratio' }]);
      expect(Math.abs(children[0].formula!.baseRatio * hits - rows.find(d => d.key === key)!.ratio)).toBeLessThanOrEqual(0.501);
    }
  }
});

it('倍率核对只比较基础值；定弦加成与额外轨道不制造缺口，确有差异的本体保留说明', () => {
  const skills = compileSkills('107001', heroes['107001'], {}, bundle, 0);
  const d = skills[0].damage.find(d => d.key === '10700101:seg:0')!;
  expect(actionEvidence(skills)(d)).not.toContain('基础倍率合计待核');
  const missing = { ...skills[0], damage: skills[0].damage.filter(p => p.nativeElementId !== 107001009) };
  expect(actionEvidence([missing])(d)).toContain('基础倍率合计待核');
  const ref = { ...d, key: d.block!, reference: true, ratio: d.formula!.baseRatio * d.hits };
  expect(referenceGap(ref, [{ ...d, ratio: d.ratio * 2 }, { ...d, inactiveVariant: true }])).toBeUndefined();
  expect(referenceGap(ref, [])).toBe(0);
  const ruby = compileSkills('103002', heroes['103002'], {}, bundle, 6);
  expect(actionEvidence(ruby)(ruby[0].damage.find(d => d.rubyStage === 12)!)).not.toContain('合计待核');
});
