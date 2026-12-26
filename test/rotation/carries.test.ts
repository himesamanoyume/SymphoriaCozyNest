import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileSkills } from '../../src/combat/axisCompiler';
import { buildCastPlans, type RotationCastPlan } from '../../src/rotation/casts';
import { buildRotationCarries } from '../../src/rotation/carries';
import type { RotationActorBuild, RotationData } from '../../src/rotation/types';
import type { HeroSkillsMap } from '../../src/logic/loadout';
import type { HeroSegmentBundle } from '../../src/logic/heroSegments';

const read = <T,>(name: string): T => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const heroSkills = read<HeroSkillsMap>('hero-skills');
const rotationData = read<RotationData>('rotation');
const bundle: HeroSegmentBundle = {
  localOnly: true,
  local: read('hero-damage-local'),
  names: read('hero-element-names'),
  tree: read('hero-skill-tree'),
  attrs: read('hero-element-attrs'),
  formulas: read('hero-formulas'),
};

function setup(heroId: string) {
  const hero = heroSkills[heroId];
  const parsed = compileSkills(heroId, hero, undefined, bundle, 6);
  const actor: RotationActorBuild = {
    index: 0, heroId, grade: 6, name: hero.name, level: 100,
    panel: { '1': 1000 }, selfMods: {},
  };
  const plans: RotationCastPlan[] = buildCastPlans(0, parsed, key => {
    const skillId = key.split(':')[0];
    const durationMs = Math.max(150, (rotationData.skills[skillId]?.seconds ?? 0.8) * 1000);
    return {
      actor: 0, ownerName: hero.name, source: 'hero',
      skillId, skillTitle: key, panel: actor.panel, heroLevel: 100,
      selfMods: {}, durationMs, chainMs: durationMs, cooldownMs: 24000, energyCost: 0, energyPool: 'hero',
    };
  }, skill => ({
    description: skill.description,
    cooldownSeconds: skill.kind === '星携技' ? 24 : 0,
    energyCost: 0,
    heals: skill.heal.length > 0,
  }));
  const carries = buildRotationCarries(actor, parsed, plans, rotationData, () => ({
    cooldownMs: 24000, energyCost: 0,
  }));
  return { parsed, plans, carries };
}

describe('排轴切换星携技', () => {
  it('入场星携技使用编译后的伤害组，但不作为自动搜索独立动作', () => {
    const { parsed, plans, carries } = setup('107001');
    const skill = parsed.find(item => item.kind === '星携技')!;
    const plan = plans.find(item => item.skillId === skill.id && item.kind === '星携技')!;
    expect(plan.auto).toBe(false);
    expect(carries).toHaveLength(1);
    expect(carries[0].phase).toBe('enter');
    expect(carries[0].segment.kind).toBe('星携技');
    expect(carries[0].segment.component.carryPhase).toBe('enter');
    expect(carries[0].segment.durationMs).toBeCloseTo(4167, 0);
    expect(carries[0].segment.cooldownMs).toBe(24000);
    expect(carries[0].segment.parts?.length ?? 0).toBeGreaterThan(0);
  });

  it('无伤害的离场星携技仍生成仅施放动作以触发治疗/增益事件', () => {
    const { parsed, carries } = setup('107002');
    const skill = parsed.find(item => item.kind === '星携技')!;
    expect(carries).toHaveLength(1);
    expect(carries[0].phase).toBe('leave');
    expect(carries[0].segment.skillId).toBe(skill.id);
    expect(carries[0].segment.component.castOnly).toBe(true);
    expect(carries[0].segment.component.carryPhase).toBe('leave');
    expect(carries[0].segment.heals).toBe(true);
    expect(carries[0].segment.durationMs).toBeCloseTo(2500, 0);
  });

  it('正文有离场声明但伤害组件全部为引用的角色也会生成星携动作', () => {
    const { carries } = setup('199002');
    expect(carries).toHaveLength(1);
    expect(carries[0].phase).toBe('leave');
    expect(carries[0].segment.component.castOnly).toBe(true);
    expect(carries[0].segment.component.carryPhase).toBe('leave');
  });
});
