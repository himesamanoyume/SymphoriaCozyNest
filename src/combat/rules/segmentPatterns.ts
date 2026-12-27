import type { HeroSegmentBundle, Segment } from '../../logic/heroSegments';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { matchesTotal, nativeAttack, type SegmentGroup } from '../formulas/segmentGroups';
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

// 同一弹道的普通命中与末击有相同伤害、削韧及回复量。缺少碰撞时间，不以发射帧充当命中帧。
const repeated: Record<string, { owner: string; elements: [number, number]; hits: number; player: number; name: string }> = {
  '10101001:4': { owner: '10101042', elements: [101010130, 101010157], hits: 8, player: 0, name: '特殊重击' },
  '10101001:5': { owner: '10101042', elements: [101010155, 101010156], hits: 12, player: 1, name: '强化特殊重击' },
};

function bindRepeated(skill: ParsedSkill, bundle: HeroSegmentBundle, grade: number, text: DamageComponent): SegmentGroup {
  const { owner, elements, name, hits, player } = repeated[text.key];
  const [first, last] = elements.map(el => nativeAttack(skill, bundle, grade, text, owner, el, hits, text.key, name));
  if (!first || !last || first.formula.baseRatio !== last.formula.baseRatio || first.ratio !== last.ratio ||
      bundle.formulas!.elements[elements[0]].weakBreak !== bundle.formulas!.elements[elements[1]].weakBreak) {
    throw Error(`同倍率投射物的末击发生变化 ${text.key}@${skill.level}`);
  }
  const part: DamageComponent = { ...text, ...first, nativeAction: text.category, hitEvidence: 'ratio', hitPlayer: player,
    finalElement: { id: elements[1], recovery: last.recovery, formula: last.formula },
    sourceText: `${text.sourceText} · 按同级倍率与整招合计估算全中${hits}击，末击单独取值，实际接触间隔未知。` };
  return { text: { ...text, name }, parts: [part] };
}

// 星鸣和派生重击都能跳转到普攻播放器 1。保留触发技能自己的等级、条件及编辑键。
const thrusts: Record<string, number> = { '19900101:3': 199001075, '19900112:1': 199001075,
  '19900201:3': 199002006, '19900212:1': 199002006 };

function bindThrust(skill: ParsedSkill, bundle: HeroSegmentBundle, grade: number, text: DamageComponent): SegmentGroup {
  const owner = `${skill.id.slice(0, 6)}01`;
  const name = `${skill.kind === '星鸣技' ? '星鸣' : '派生重击'}后突刺`;
  const attack = nativeAttack(skill, bundle, grade, text, owner, thrusts[text.key], 1, text.key, name, owner);
  if (!attack || !text.sourceText.includes('可派生突刺') || !matchesTotal(attack.formula.baseRatio, text.ratio)) {
    throw Error(`突刺分支与同级正文不符 ${text.key}@${skill.level}`);
  }
  return { text, parts: [{ ...text, ...attack, tag: '突刺', nativeAction: '突刺' }] };
}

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
      const handStages=option.stages.map((hits,player)=>{
        const hand=(slot:1|2):DamageComponent=>{
          const label=`鬼手 · ${option.name}${slot===2?'（强化）':''}`;
          const rows=hits.map(hit=>make(source,hit[slot],hits.length,`${skill.id}:hand:${after}`,label));
          const first=rows[0];
          if(rows.some(p=>p.ratio!==first.ratio || String(p.recovery)!==String(first.recovery)))throw Error(`鬼手组内倍率或回能变化 ${owner}`);
          return {...first,secondary:true,ghostHand:after,hitPlayer:after==='jump'?1:player,
            nativeHits:rows.map((p,i)=>[hits[i][0],p.nativeElementId!,p.ratio]),hitFrames:hits.map(h=>h[0]),
            sourceText:source.sourceText+(after==='third'?' · 按连按顺序取第一至第四组，第四次分三击结算。':'')};
        };
        const normal=hand(1),strong=hand(2);
        if(!matchesTotal(normal.ratio*normal.hits,source.ratio)||Math.abs(normal.ratio*1.5-strong.ratio)>0.001)throw Error(`鬼手强化倍率变化 Lv${skill.level}`);
        return {...normal,chargedVariant:strong};
      });
      const optional = { ...handStages[0], handStages };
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
  if (bundle?.formulas) for (const text of skill.damage) {
    if (repeated[text.key]) groups.set(text.key, bindRepeated(skill, bundle, grade, text));
    if (thrusts[text.key]) groups.set(text.key, bindThrust(skill, bundle, grade, text));
  }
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
