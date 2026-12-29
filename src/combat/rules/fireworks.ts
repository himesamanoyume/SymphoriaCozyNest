import { endsAt } from '../engine/events';
import type { AxisEntry } from '../../logic/axis';
import type { DamageComponent, ParsedSkill } from '../../logic/skills';
import { resolveHeroFormula, type HeroFormulas } from '../formulas/hero';
import type { HeroAction } from '../engine/heroActions';

// 五个元素同倍率，旧版数字键实际绑定了引爆或散段。新动作单独命名，不把旧存档的五击改成四击。
const stages = [
  { owner: '48012401', normal: 101003104, burst: 101003110, ordinal: '一', hits: 4,
    launcher:'10100310', ball:101003066, launch:28, ground:[2,12,23], detonate:[2,26,29,33,36] },
  { owner: '48012501', normal: 101003105, burst: 101003111, ordinal: '二', hits: 6,
    launcher:'10100341', ball:101003017, launch:24, ground:[3,11,19,29,42], detonate:[4,28,31,35,38] },
] as const;
const oldKeys: Record<number, string> = {
  101003110: '1', 101003111: '2', 101003104: '3', 101003066: 'seg:10', 101003105: 'seg:11',
};

/** 球体和地爆共享旧编辑键，原生元素各自计算回能间隔。碰撞与地爆启动按近身估算。 */
export function compileFireworks(skill: ParsedSkill, children: DamageComponent[], formulas?: HeroFormulas) {
  const heavy = children.filter(d => d.nativeElementId && oldKeys[d.nativeElementId]);
  const legacy = heavy.map(d => ({ ...d, key: `${skill.id}:${oldKeys[d.nativeElementId!]}`,
    summon: false, secondary: d.nativeElementId === 101003110 || d.nativeElementId === 101003111 }));
  const actions: DamageComponent[] = [];
  const explosion = skill.damage.find(d => d.sourceText.includes('引爆造成') && d.hits === 5);
  if (!explosion) return;
  for (const [i, stage] of stages.entries()) {
    const text = skill.damage.find(d => d.sourceText.includes(`第${stage.ordinal}段重击造成`) && d.hits === stage.hits);
    const find = (el: number) => heavy.find(d => d.nativeElementId === el && d.nativeSkillId === stage.owner && d.element === '火');
    const normal = find(stage.normal), burst = find(stage.burst);
    if (!text || !normal || !burst || Math.abs(normal.ratio - text.ratio) > 0.501 || Math.abs(burst.ratio - explosion.ratio) > 0.501) return;
    // TDElementFormulaTable 101100: IF(target.ELEMENT_LAYERS[M]>I,T,F)，M=101003079，I=0。
    const gate = formulas?.elements[stage.burst];
    if (formulas && (gate?.formulas[0] !== 101100 || gate.params[12] !== 101003079 || gate.params[8] !== 0)) {
      throw Error(`焰火前置条件变化 ${stage.owner}/${skill.level}/${stage.burst}`);
    }
    const name = `重击第${stage.ordinal}段`, detonation = `焰火引爆 · 第${stage.ordinal}段`;
    const firework: DamageComponent = { ...burst, key: `${skill.id}:firework:${i + 1}`, name: detonation,
      label: `${detonation} · ${burst.ratio}% ×5`, hits: 5, hitEvidence: 'description', summon: false, secondary: true,
      sourceText: `${explosion.sourceText} · 仅在焰火存在时由对应重击派生，次数来自技能正文。` };
    const action:DamageComponent={ ...normal, key: `${skill.id}:heavy:${i + 1}`, name, label: `${name} · ${normal.ratio}% ×${text.hits}`,
      hits: text.hits, hitEvidence: 'description', summon: false, firework,
      sourceText: `${text.sourceText} · 按球体近身命中后立即生成地爆估算；命中带焰火目标时另计引爆。` };
    if(formulas) {
      const ball=resolveHeroFormula(formulas,{skillId:stage.launcher,elementId:stage.ball,level:skill.level},0);
      const config=formulas.elements[stage.ball];
      if(ball?.kind!=='damage'||ball.basis!=='ATK'||ball.ratio!==normal.ratio||config.element!==1||!config.recovery||!normal.recovery)
        throw Error(`重击球体与地爆不符 ${stage.launcher}/${skill.level}`);
      action.hitRecovery={[stage.ball]:config.recovery,[stage.normal]:normal.recovery};
      action.hitFrames=[stage.launch,...stage.ground.map(f=>stage.launch+f)];
      action.nativeHits=action.hitFrames.map((f,i)=>[f,i?stage.normal:stage.ball,i?normal.ratio:ball.ratio]);
      action.hitEvidence='contacts';
      action.launchHit={skill:stage.launcher,formula:{id:ball.evidence.formula,rows:ball.evidence.rows,ratio:ball.ratio,baseRatio:ball.baseRatio,gradeBonusBp:0}};
      firework.hitFrames=stage.detonate.map(f=>stage.launch+f);
    }
    actions.push(action);
  }
  return { actions, legacy, heavy };
}

/** 只在已观察到本体命中后挂焰火。没有时间戳时按尚未到期、两段均可引爆估算。
 * 旧轴手填的引爆必须保留，不重复派生；没有前置条件也不能倒借后续星鸣。 */
export function fireworkActions(entries: AxisEntry[], _grade = 0, clock?: readonly number[]): HeroAction[] {
  const result: HeroAction[] = [];
  let nextSecond = false;
  // 同一批优先命中相同目标；少数目标被再次命中不延长其他目标的焰火。
  const expires: number[] = [];
  for (const [parent, input] of entries.entries()) {
    const now = clock?.[parent] ?? 0;
    const d = input.component;
    let row = input;
    if (d.nativeSkillId === '10100312' && d.category === '星鸣技' && !d.reference && !d.inactiveVariant) {
      for (let target = 0; target < Math.min(20, input.hits ?? 1); target++) expires[target] = endsAt(now,10);
      nextSecond = true;
    }
    const markedTargets = expires.filter(end => end > now).length;
    if (nextSecond && d.nativeElementId === 101003105) {
      nextSecond = false;
      if (!input.produce['火']) row = { ...input, produce: { ...input.produce, 火: 1 } };
    }
    const explicit = d.nativeElementId === 101003110 || d.nativeElementId === 101003111;
    const prior = entries[parent - 1];
    const matching = prior?.component.nativeElementId === (d.nativeElementId === 101003110 ? 101003104 : 101003105);
    const hits = Math.min(markedTargets, row.hits ?? 1, explicit ? prior?.hits ?? 1 : Infinity);
    const blocked = !explicit ? undefined : !markedTargets ? '目标尚未被赋予焰火' : !matching ? '未紧跟对应段重击' : undefined;
    if (explicit && !blocked) row = { ...row, hits, consume: {}, produce: {} };
    result.push({ row, parent, blocked });
    if (!markedTargets || !d.firework || entries[parent + 1]?.component.nativeElementId === d.firework.nativeElementId) continue;
    result.push({ parent, derived: '焰火引爆', row: { component: d.firework, hits, consume: {}, produce: {} } });
  }
  return result;
}
