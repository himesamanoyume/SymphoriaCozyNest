import { describe, expect, it } from 'vitest';
import { buildCastPlans, paymentVariants, type CastActionMeta } from '../../src/rotation/casts';
import type { DamageComponent, ParsedSkill } from '../../src/logic/skills';

const comp = (key: string, name: string, category: string, extra: Partial<DamageComponent> = {}): DamageComponent => ({
  key, name, label: name, basis: 'ATK', ratio: 100, hits: 1, element: '风', type: 'normal', category,
  canCrit: false, sourceText: name, ...extra,
});

const meta = (actor: number, key: string, extra: Partial<CastActionMeta> = {}): CastActionMeta => ({
  actor, ownerName: '测试角色', source: 'hero', skillId: key.split(':')[0], skillTitle: '测试技能',
  panel: { '1': 1000 }, heroLevel: 100, selfMods: {}, durationMs: 4000, chainMs: 4000,
  cooldownMs: 3000, energyCost: 0, energyPool: 'hero', ...extra,
});

describe('排轴施放动作分组', () => {
  it('二选一分别生成两种付款方案，独立属性可合付，至多两枚允许保留一枚', () => {
    for (const choice of [true, false]) {
      const mark = { skillId: 's', options: { 风: 2, 木: 1 }, partial: true, perMark: false, choice };
      const skill: ParsedSkill = { id: 's', title: '测试', kind: '星决技', description: '', level: 1, heal: [], damage: [
        comp('s:0', '星决', '星决技', { directCost: mark }),
        ...['风', '木'].map(element => comp(`s:mark:${element}`, '超限', '星决技', { element, mark })),
      ] };
      const [plan] = buildCastPlans(0, [skill], key => meta(0, key), () => ({}));
      const variants = paymentVariants(plan);
      expect(new Set(variants.map(v => v.id)).size).toBe(choice ? 4 : 6);
      expect(variants.map(v => v.parts!.slice(1).map(p => p.consume))).toEqual([
        [], [{ 风: 1 }], [{ 风: 2 }], [{ 木: 1 }], ...(choice ? [] : [[{ 风: 1 }, { 木: 1 }], [{ 风: 2 }, { 木: 1 }]]),
      ]);
    }
  });
  it('星鸣技的第一击、后续段与露米响应按顺序组成一次施放，并应用条件冷却 18 秒', () => {
    const skill: ParsedSkill = {
      id: '10700112', kind: '星鸣技', title: '穿流之舞', level: 1,
      description: '触发后续攻击后，该技能冷却时间增加到18秒。',
      damage: [
        comp('10700112:0', '星鸣技 第一击', '星鸣技', { nativeSkillId: '10700142', block: '10700112:0' }),
        comp('10700112:1', '星鸣技 第二击', '星鸣技', { nativeSkillId: '10700142', block: '10700112:0' }),
        comp('10700112:2', '露米 第一击~第五击', '星鸣技', { nativeSkillId: '48005603', hits: 5, block: '10700112:2' }),
        comp('10700112:3', '星结合击', '星结合击', { nativeSkillId: '10700126' }),
      ],
      heal: [],
    };
    const metas = new Map(skill.damage.map(component => [component.key, meta(0, component.key)]));
    const plans = buildCastPlans(0, [skill], key => metas.get(key), () => ({
      description: skill.description, cooldownSeconds: 3, energyCost: 0,
    }));
    expect(plans).toHaveLength(2);
    expect(plans[0].kind).toBe('星鸣技');
    expect(plans[0].auto).toBe(true);
    expect(plans[0].parts.map(part => part.componentKey)).toEqual(['10700112:0', '10700112:1', '10700112:2']);
    // 星鸣技未命中时用基础 3 秒冷却；命中目标触发后续攻击后变为 18 秒。
    expect(plans[0].cooldownMs).toBe(3000);
    expect(plans[0].hitCooldownMs).toBe(18000);
    expect(plans[0].parts[2].component.hits).toBe(5);
    expect(plans[1].kind).toBe('星结合击');
    expect(plans[1].auto).toBe(false);
    expect(plans[1].skillId).toBe('10700126');
    expect(plans[1].parts[0].skillId).toBe('10700126');
    expect(plans[1].cooldownMs).toBe(0);
    expect(plans[1].hitCooldownMs).toBe(0);
  });

  it('重击施放不把绽放当无条件伤害段，绽放由风息期间四层命中自动派生', () => {
    const bloom = comp('10700101:4', '绽放', '散段', { nativeElementId: 107001285, ratio: 168, element: '木' });
    const heavy = comp('10700110:0', '重击 第一击~第二击', '重击', {
      nativeElementId: 107001081, hits: 2, ratio: 50.4, bloom,
    });
    const skill: ParsedSkill = {
      id: '10700110', kind: '重击', title: '重击', level: 12, description: '',
      damage: [heavy, bloom, comp('10700110:lumi', '露米 第一击~第五击', '重击', {
        nativeSkillId: '48005602', hits: 5, ratio: 10.5,
      })],
      heal: [],
    };
    const metas = new Map(skill.damage.map(component => [component.key, meta(0, component.key)]));
    const plans = buildCastPlans(0, [skill], key => metas.get(key), () => ({
      description: '', cooldownSeconds: 0, energyCost: 0,
    }));
    expect(plans).toHaveLength(1);
    expect(plans[0].parts.map(part => part.componentKey)).toEqual(['10700110:0', '10700110:lumi']);
  });

  it('普攻三段合并成一次连段施放，单独的派生攻击不会被自动搜索反复复读', () => {
    const skill: ParsedSkill = {
      id: 's', kind: '普攻', title: '测试普攻', level: 1, description: '',
      damage: [
        comp('s:a', '普攻 第一段', '普攻', { block: 's:0' }),
        comp('s:b', '普攻 第二段', '普攻', { block: 's:0' }),
        comp('s:d', '派生攻击', '普攻', { nativeSkillId: '10700102' }),
        comp('s:e', '露米 第一击~第三击', '普攻', { nativeSkillId: '48005601', hits: 3, block: 's:2' }),
      ],
      heal: [],
    };
    const metas = new Map(skill.damage.map(component => [component.key, meta(0, component.key)]));
    const plans = buildCastPlans(0, [skill], key => metas.get(key), () => ({
      description: '', cooldownSeconds: 0, energyCost: 0,
    }));
    expect(plans).toHaveLength(2);
    expect(plans[0].parts.map(part => part.componentKey)).toEqual(['s:a', 's:b']);
    expect(plans[0].auto).toBe(true);
    expect(plans[1].parts.map(part => part.componentKey)).toEqual(['s:d', 's:e']);
    expect(plans[1].auto).toBe(false);
  });
});
