import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import type { HeroSegmentBundle } from '../../logic/heroSegments';
import { baseTotal, matchesTotal, nativeAttack, type SegmentGroup } from './segmentGroups';

export function isSummonHit(d: DamageComponent): boolean {
  return d.summon ?? (!!d.nativeSkillId?.startsWith('48') || d.nativeAction === '露米' || d.name === '露米');
}

interface Attack {
  name: string;
  owner: string;
  parts: [number, number][];
  cast?: boolean;
  evidence?: 'description' | 'label';
}

// 每一条都对应一次实际攻击。木棺的形态互斥，不把18秒内所有可能的技能一并加到星鸣上。
const attacks: Record<string, Attack> = {
  '10101412:0': { name: '木棺 · 砸地', owner: '48014101', parts: [[480141008, 1], [480141009, 3]], cast: true },
  '10101412:1': { name: '木棺初始型 · 魄影', owner: '48014103', parts: [[480141023, 3]], evidence: 'description' },
  '10101412:2': { name: '木棺第二型 · 魄影', owner: '48014104', parts: [[480141010, 6]], evidence: 'description' },
  '10101412:3': { name: '木棺第三型 · 魂影', owner: '48014105', parts: [[480141015, 3], [480141016, 9]], evidence: 'description' },
  '10101412:4': { name: '木棺第三型 · 冲击', owner: '48014105', parts: [[480141014, 2]] },
  '10101413:1': { name: '木棺 · 星决召唤', owner: '48014102', parts: [[480141018, 1], [480141019, 3]] },
  '10800213:1': { name: '勇气之灵 · 降临', owner: '31096304', parts: [[310963005, 1]] },
  '10800213:2': { name: '勇气之灵 · 啃咬', owner: '31096301', parts: [[310963001, 4]] },
  '10800213:3': { name: '勇气之灵 · 撕裂', owner: '31096302', parts: [[310963003, 1]] },
  '10800213:4': { name: '勇气之灵 · 冰锥', owner: '31096303', parts: [[310963013, 5]] },
};

// 两套播放器的图腾与直接判定是平行路径。只取播放器 0，第三轮第一束比等间隔早一帧。
function wisdom(skill: ParsedSkill, data: HeroSegmentBundle, grade: number, text: DamageComponent): SegmentGroup | undefined {
  const owner = grade >= 1 ? '48006101' : '48006801';
  const name = '智慧之灵 · 撞击';
  const hits = grade >= 1 ? 80 : 40;
  const groups = [[42,108002122],[83,108002125],[162,108002139],[203,108002143],[281,108002147],[323,108002151]];
  const streams = groups.map(([,el]) => nativeAttack(skill,data,grade,text,owner,el,hits,text.key,name));
  const head = streams[0];
  if (!head || streams.some(s => !s || s.ratio !== head.ratio || s.formula.baseRatio !== head.formula.baseRatio)
      || !matchesTotal(head.formula.baseRatio * 40, text.ratio)) return;
  const nativeHits = Array.from({length:hits}, (_,i) => {
    const [frame,el] = groups[Math.floor(i/4)%6];
    return [360*Math.floor(i/24)+frame+2*(i%4),el,head.ratio] as const;
  });
  const sourceText = `${text.sourceText} · 基础合计为前40击，一定弦延长至80击。按生成后立即启动、继承角色面板且全中估算。`;
  return { text:{...text,name,sourceText}, parts:[{...text,...head,sourceText,nativeHits,baseTotal:head.formula.baseRatio*40,
    hitFrames:nativeHits.map(h=>h[0]),summon:true,summonCast:true,hitEvidence:'windows',nativeAction:name}] };
}

/** 保留旧轴的原生元素键。跨页的星决召唤仍按星决所选等级编译，而不是沿用星鸣等级。 */
export function compileSummons(skill: ParsedSkill, data: HeroSegmentBundle | undefined, grade: number, legacy: Map<number, string>) {
  const rows = new Map<string, SegmentGroup>();
  for (const text of skill.damage) {
    if (text.key==='10800212:0' && data?.formulas) {
      const group=wisdom(skill,data,grade,text);
      if (group) rows.set(text.key,group);
      continue;
    }
    const rule = attacks[text.key];
    if (!rule) continue;
    const { owner, parts, name } = rule;
    const fallback = { ...text, name, summon: true, summonCast: !!rule.cast,
      sourceText: `${text.sourceText} · 按角色面板估算。${owner.startsWith('480141') ? '计时轴未手填木棺周期时按每3秒自动攻击。' : '勇气之灵在毕业搭配按录入攻击结算，排轴模拟按40秒内轮换攻击估算。'}` };
    rows.set(text.key, { text: fallback, parts: [] });
    const parent = skill.id;
    if (data?.tree.skills[owner]?.[1] !== parent || !data.formulas) continue;
    const children: DamageComponent[] = [];
    for (const [elementId, hits] of parts) {
      const partName = parts.length > 1 ? `${name} · 第${children.length + 1}组` : name;
      const oldKey = legacy.get(elementId);
      const moved = owner === '48014102' ? `10101412:seg:${elementId === 480141018 ? 2 : 3}` : undefined;
      const key = parts.length === 1 ? text.key : oldKey ?? `${skill.id}:summon:${elementId}`;
      const attack = nativeAttack(skill, data, grade, text, owner, elementId, hits, key, partName);
      if (!attack) break;
      children.push({ ...fallback, ...attack, nativeAction: name, nativeLabel: data.names.elements[elementId]?.[0],
        legacyKey: moved ?? (oldKey && key !== oldKey ? oldKey : undefined), block: parts.length > 1 ? text.key : undefined,
        hitEvidence: rule.evidence ?? 'label' });
    }
    if (children.length !== parts.length || !matchesTotal(baseTotal(children), text.ratio)) continue;
    rows.set(text.key, { text: fallback, parts: children });
  }
  return rows;
}
