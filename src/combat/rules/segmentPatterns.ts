import type { HeroSegmentBundle, Segment } from '../../logic/heroSegments';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { nativeAttack, type SegmentGroup } from '../formulas/segmentGroups';
import { compileSummons } from '../formulas/summons';
import { chiyoPatterns, handOptions } from './chiyo';
import { compileFireworks } from './fireworks';
import { compileRuby } from './ruby';

export interface AttackPattern {
  owner: string;
  name: string;
  stage?: number;
  /** 相对角色的元素尾号、命中次数、指定播放器帧、保留的旧轴尾号、播放器。 */
  parts: [element: number, hits: number, frames?: number[], old?: number, player?: number][];
  after?: NonNullable<DamageComponent['ghostHand']>;
  continueAt?: number;
}

const patterns: Record<string, AttackPattern[]> = { ...chiyoPatterns };

/** 明确动作可复用同一个元素或选择不同播放器，不能按元素编号去重。 */
function bindPatterns(skill: ParsedSkill, bundle: HeroSegmentBundle, grade: number, groups: Map<string, SegmentGroup>) {
  const prefix = Number(skill.id.slice(0, 6)) * 1000;
  const attached = new Map<DamageComponent, DamageComponent>();
  for (const text of skill.damage) {
    const stages = patterns[text.key];
    if (!stages) continue;
    const parts: DamageComponent[] = [];
    groups.set(text.key, { text: stages.length === 1 ? { ...text, name: stages[0].name } : text, parts });
    for (const { owner, name, stage, parts: entries, after, continueAt } of stages) {
      function make(source: DamageComponent, element: number, hits: number, key: string, label: string): DamageComponent {
        const attack = nativeAttack(skill, bundle, grade, source, owner, prefix + element, hits, key, label);
        if (!attack) throw Error(`原生动作归属或公式不符 ${owner}/${element}@${skill.level}`);
        const category = source.tag ?? source.category;
        return { ...source, ...attack, category, nativeAction: category, hitEvidence: 'ratio', sourceText: source.sourceText };
      }
      entries.forEach(([element, hits, frames, old = element, player = 0], i) => {
        const label = entries.length > 1 ? `${name} · 第${i + 1}组` : name;
        const d = make(text, element, hits, `${text.key}:hit:${old}`, label);
        d.block = text.key;
        d.castGroup = stage ? `${skill.id}:basic:${stage}` : text.key;
        d.basicStage = stage;
        d.chiyoThird = continueAt !== undefined && grade >= continueAt;
        if (frames) {
          if (frames.length !== hits) throw Error(`判定帧数不符 ${d.key}`);
          d.hitFrames = frames;
          d.hitPlayer = player;
        }
        parts.push(d);
      });
      if (!after) continue;
      const option = handOptions[after];
      const source = skill.damage.find(t => t.key === `${skill.id}:${option.row}`);
      if (!source?.sourceText.includes('鬼手')) throw Error(`鬼手协同正文缺失 ${owner}`);
      const hand = (el: number, suffix = '') => ({
        ...make(source, el, option.hits, `${skill.id}:hand:${after}`, `鬼手 · ${option.name}${suffix}`), secondary: true, ghostHand: after,
      });
      const normal = hand(option.normal), strong = hand(option.strong, '（强化）');
      if (Math.abs(normal.ratio * 1.5 - strong.ratio) > 0.001) throw Error(`鬼手强化倍率变化 Lv${skill.level}`);
      const optional = { ...normal, chargedVariant: strong };
      const group = groups.get(source.key) ?? { text: source, parts: [], alternatives: true };
      group.parts.push(optional);
      groups.set(source.key, group);
      attached.set(parts[parts.length - 1], optional);
    }
  }
  return attached;
}

/** 显式来源只占用对应的正文行。其余仍由通用匹配器处理。 */
export function segmentPlan(skill: ParsedSkill, candidates: Segment[], bundle: HeroSegmentBundle | undefined, grade: number) {
  const legacy = new Map<number, string>();
  const explicit = !!bundle?.formulas && skill.damage.some(t => patterns[t.key]);
  const segments = candidates.filter(s => {
    if (explicit && skill.damage.some(t => patterns[t.key]?.some(p => p.owner === s.owner))) return false;
    if (!['10101412', '10101413'].includes(skill.id) || !s.owner.startsWith('480141')) return true;
    if (skill.id === '10101412' && s.legacyIndex !== undefined) legacy.set(s.el, `${skill.id}:seg:${s.legacyIndex}`);
    return false;
  });
  const groups = compileSummons(skill, bundle, grade, legacy);
  const attached = explicit ? bindPatterns(skill, bundle!, grade, groups) : undefined;
  return { segments, groups, attached };
}

export function bindDerived(skill: ParsedSkill, children: DamageComponent[], used: Set<number>, bundle?: HeroSegmentBundle) {
  const derived = new Map<string, DamageComponent[]>();
  if (skill.id === '10100301') {
    const fire = compileFireworks(skill, children, bundle?.formulas);
    if (fire) {
      children.forEach((d, i) => { if (fire.heavy.includes(d)) used.add(i); });
      skill.legacyDamage = fire.legacy;
      // 第三条是条件引爆，保留在相应动作上，不额外施放。
      for (const [i, text] of skill.damage.filter(t => t.category === '重击').entries()) {
        derived.set(text.key, fire.actions[i] ? [fire.actions[i]] : []);
      }
    }
  }
  return derived;
}

export function expandStages(skill: ParsedSkill, text: DamageComponent, parts: DamageComponent[], bundle: HeroSegmentBundle | undefined, grade: number) {
  if (text.key === '10300201:1' && bundle?.formulas) return compileRuby(skill, text, parts, bundle.formulas, grade);
  return parts;
}
