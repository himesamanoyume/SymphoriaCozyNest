import type { DamageComponent } from './skills';
import { computePetPanel, defaultPetBuild, selectedFactors, type PetBuild, type PetBuildData } from './petBuild';
import { petTechniques, type PetSkillData } from './team';
import { petProgram } from '../combat/rules/petProgram';
import { petCondition, petStartPenalties } from '../combat/rules/petConditions';
import { computeDamage, mergeTeamMods, type TargetProfile, type TeamMods } from './damage';
import type { PetProgram } from '../combat/rules/petProgram';
import { directPetResult, directPetExpectation } from '../combat/rules/petSecondary';
import { bleedTiming, contactDots, openingPeriodic, secondaryParts, type PetPart } from '../combat/rules/petSecondary';
import { petMarkDamage } from '../combat/rules/petPayment';
import { personalResonance, waterResonance } from '../combat/rules/marks';
import { petStates } from '../combat/rules/petStates';
import { techniqueFactor } from '../combat/rules/petFactors';
import { resolvedAttributes, resolvedReduction, resolvedVulnerability, targetMods, type EffectContext, type EffectSource } from './effects';
import { fateTraits, fateWindow, petEffectAt, petEffectGroup, petExtraEffects, petStopEffects, petStopLayers, type PetWindow } from './petEffects';
import { addPetAttributes, insightLabel, luckyAttributes, luckyLabel, luckyProbability, openingBranches, petTimedAttributes, petTimedSources, type PetOpening } from '../combat/rules/petOpening';
import { ailmentContacts, contactLayers, petContactRules, petPaymentContacts, techniqueParts, windDanceCaps } from '../combat/rules/petHits';
import { openingClock } from '../combat/rules/petTiming';

export function petTechniqueDamage(pet: PetSkillData, facts?: PetOpening['facts']): DamageComponent[] {
  return techniqueParts(petTechniques(pet)[0], facts);
}

export function petOutputPanel(data: PetBuildData, id: string, input?: PetBuild, inherited?: PetOpening['inherited']) {
  const profile = data.pets[id];
  if (!profile) return null;
  const build = input ?? defaultPetBuild(profile);
  const factors = selectedFactors(data, profile, build);
  const panel = computePetPanel(data, profile, build, factors, inherited);
  const totals: Record<string, number> = { '8': 15000, ...panel.total };
  for (const f of factors) {
    // 满生命限定不等同于常驻；没有奇波当前生命值，不借用主控的高生命开关。
    if (!f.static || f.unresolved || f.id === '533801') continue;
    for (const [id, value] of Object.entries(f.attributes)) {
      if (['8', '21', '29', '107', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60'].includes(id)) {
        totals[id] = (totals[id] ?? 0) + value;
      }
    }
  }
  return { level: panel.level, totals, base: panel.base, factors };
}

export function executeComponent(skill: string, execute: NonNullable<PetProgram['execute']>, last: DamageComponent, lost: number, attack: number): DamageComponent | undefined {
  // 500815001 与 500816003 都直接用公式 50081601 的 B，镰刀是更早一次独立攻击。
  const cap = execute.cap;
  if (!(cap > 0 && attack > 0 && Number.isFinite(lost) && lost > 0)) return;
  const ratio = Math.min(cap, lost * execute.percent / attack);
  return { ...last, key: `${skill}:execute`, name: '收割 · 已损生命', label: '收割',
    nativeElementId:skill==='50081501'?500815001:500816003,hitFrames:undefined,nativeHits:undefined,
    hits: 1, ratio, secondary: true, sourceText: `已损生命 ${lost} × ${execute.percent}%，按攻击力 ${Number(cap.toFixed(3))}% 封顶。` };
}

/** 轴首的奇波特技用奇波自身的面板。攻击后叠加的特性、易伤只作用于后续命中。 */
export function evaluatePetTechnique(
  data: PetBuildData | undefined,
  id: string | null,
  pet: PetSkillData | undefined,
  build: PetBuild | undefined,
  targetFor: (element: string) => TargetProfile,
  opening: PetOpening = { attributes: {}, allElement: 0 },
) {
  const parts: PetPart[] = [];
  const panel = data && id ? petOutputPanel(data, id, build, opening.inherited) : null;
  const skill = pet && petTechniques(pet, panel?.level)[0];
  if (!panel || !skill || !pet || !id || !data) return { parts, total: 0 };
  const traits = data.pets[id].traits;
  const context: EffectContext = { targetKind: 'pet', targetElements: pet.element.split(/[、/]/), isSelf: true,
    sourceBase: panel.base, sourceTotal: { ...panel.totals } };
  const segments = techniqueParts(skill, opening.facts, traits);
  if (!segments.length) return { parts, total: 0 };
  const source = petEffectAt(skill.id, skill.descriptions[0].length);
  // 命中后才叠加的特技效果不能在施放时预付第一层。
  const own = source && !petContactRules.has(skill.id) ? resolvedAttributes(source, context) : {};
  const conditional = petCondition(skill.id, opening.facts);
  if (conditional?.attributes) Object.assign(own, conditional.attributes);
  const state = petStates[skill.id];
  const strength = state?.attribute === 'overloadStrength' ? state.percent * 100 : 0;
  const timing = opening.strengthTiming ?? state?.trigger;
  if (strength && timing === 'beforeTechnique') own['1229'] = (own['1229'] ?? 0) + strength;
  addPetAttributes(panel.totals, panel.base, own);
  const payment = opening.payment?.skill === skill.id ? opening.payment : undefined;
  if (payment?.criticalBonus) addPetAttributes(panel.totals, panel.base, { 8: payment.criticalBonus });
  const prior = traits.some(t => t.id === opening.prior?.id) ? opening.prior : undefined;
  if (prior) addPetAttributes(panel.totals, panel.base, prior.attributes);
  // 电锯螳第7帧自产雷，早于第29帧首击。先手与本次获得合计，快速充电最多三层。
  const earlyThunder=skill.id==='50007001' && petProgram(skill)?.gain?.雷;
  if(earlyThunder&&traits.some(t=>t.id==='5101620')){
    const before=prior?.id==='5101620'?prior.attributes[7]:0;
    addPetAttributes(panel.totals,panel.base,{7:Math.min(3*240-before,earlyThunder*240)});
  }
  const supply=earlyThunder?{mark:true,thunder:true,ailment:!!opening.supply?.ailment}:opening.supply;
  const factor = techniqueFactor(panel.factors, supply, opening.facts);
  const initialFactor=factor?.opening&&!factor.after&&!factor.startSeconds;
  if (initialFactor) addPetAttributes(panel.totals, panel.base, factor.opening!);
  const bleed=bleedTiming[skill.id];
  const claw=traits.some(t=>t.id==='5101204');
  const dotTimes=traits.some(t=>contactDots.has(t.id))?ailmentContacts(skill.id,segments):undefined;
  const dotEvents=new Map<string,{at:number;part:PetPart}[]>();
  const shadow=bleed&&prior?.id!=='5101615'&&traits.find(t=>t.id==='5101615');
  const ambush=bleed&&!supply?.ailment&&panel.factors.find(f=>f.id==='536019');
  const sources = [...traits, ...panel.factors];
  const labels = new Map(sources.map(s => [s.id, 'title' in s ? s.title : s.name]));
  const dynamic=sources.filter(s=>petTimedSources.has(s.id));
  const startMs=Math.round((opening.facts?.elapsed??0)*1000);
  const lucky=panel.factors.some(f=>f.id==='533824');
  const priorCasts=opening.facts?.priorTechniques??0;
  const priorLuck=priorCasts+(opening.facts?.normalCasts??0);
  const windows=[...opening.priorWindows??[]];
  // 灵狐在第一击之前即授三层；追加火焰仍只看起手前授权。其他施放效果要等技能停止。
  if(traits.some(t=>fateTraits.includes(t.id)))windows.push(fateWindow(context.sourceTotal,opening.facts));
  const stops=sources.flatMap(s=>petStopEffects(s.id)).filter(e=>!e.elements||e.elements.some(el=>context.targetElements.includes(el)));
  if(priorCasts)for(const trait of traits){
    const rule=petCondition(trait.id);
    if(rule?.post&&rule.postSeconds)for(const [attribute,amount] of Object.entries(rule.post))
      windows.push({group:`${trait.id}:${attribute}`,label:trait.title,attribute,amount,until:rule.postSeconds*1000});
  }
  const penalties=panel.factors.filter(f=>petStartPenalties[f.id]);
  if(labels.has('5101642'))labels.set('5101642',insightLabel);
  const { allElement, branches } = openingBranches(panel.totals, panel.base, sources.filter(s=>!petTimedSources.has(s.id)), opening, targetFor(segments[0].element));
  const prank = opening.facts?.randomDebuff && panel.factors.some(f => f.id === '533802')
    ? petCondition('533802', opening.facts)?.debuff : undefined;
  const targetAtCast = targetFor;
  // 先行队友的易伤与减防已经存在。主控奇波自身的同组效果之后只能补足差额，不能再加一份。
  const priorDebuffs = opening.debuffs ?? [];
  let initial: TeamMods = { allElement };
  if (prank === 'defense') initial.flatDefenseReduction = 480;
  if (prank === 'vulnerability' && !priorDebuffs.some(b => b.group === '533802:vulnerability')) initial.vulnerability = 10;
  for (const effect of priorDebuffs) initial = mergeTeamMods(initial, { ...effect.vulnerability && targetMods(effect.vulnerability),
    defenseReduction: effect.defenseReduction, flatDefenseReduction: effect.flatDefenseReduction });
  function onContact(effect: EffectSource, layers: number): TeamMods {
    const debuff = resolvedVulnerability(effect, { ...context, layers });
    const prior = priorDebuffs.find(b => b.group === petEffectGroup(effect.id))?.vulnerability;
    return { ...targetMods(debuff,prior),
      defenseReduction: resolvedReduction(effect, layers) };
  }
  const branchLabels = branches.map(b => [
    ...priorDebuffs.filter(b => b.vulnerability?.all || b.vulnerability?.mitigationReduction || b.defenseReduction || b.flatDefenseReduction || segments.some(s => b.vulnerability?.elements[s.element] || b.vulnerability?.resistanceReduction?.[s.element]))
      .map(b => `队友奇波 · ${b.source} · ${b.title}`),
    ...b.applied.map(id => labels.get(id) ?? id), ...(Object.keys(own).length ? [skill.title] : []),
    ...(prior ? [prior.label] : []), ...(initialFactor ? [factor.name] : []),
    ...(earlyThunder&&labels.has('5101620')?[`${labels.get('5101620')}（首击前获得雷印记）`]:[]),
    ...(payment?.criticalBonus ? [`消耗木印记，暴击伤害+${payment.criticalBonus / 100}%`] : []),
    ...(prank ? [`捣蛋鬼 · ${prank === 'defense' ? '目标防御降低480' : prank === 'attack' ? '目标攻击降低260' : '全属性易伤10%'}`] : []),
  ]);
  const triggers = [...traits, ...panel.factors, skill].map(s => s.id).filter(id => petContactRules.has(id))
    .map(id => id === skill.id ? source : petExtraEffects.get(id)).filter((e): e is EffectSource => !!e);
  const dance=windDanceCaps[skill.id]??0;
  const max = Math.max(dance,skill.id==='50024901'?7:skill.id==='50082001'?4:0,factor?.limit ?? 0, ...triggers.flatMap(s => s.effects.map(e => e.maxStacks ?? 1)));
  const times = 1; // 轴首仅施放一次；多枚、连段与周期已经在施放记录中展开。
  let contacts = 0;
  // 三种放电在第二次实际接触时付款；水共鸣在第 101 帧付款，剩三击。
  const thunder=payment?.element==='雷'?personalResonance('雷',payment.count):undefined;
  const paidAt=payment ? petPaymentContacts[skill.id] : undefined;
  // 事件 5 从起手算八秒；事件 6 只能作用于停止后的命中。未给出前序时刻时按起手仍有效估算。
  // 直接框同帧先命中再结束；离体周期单独使用发射和停止时钟。
  const needsClock=!!(dynamic.length||lucky||factor?.startSeconds||factor?.after||penalties.length||windows.length||stops.length);
  const clock=needsClock?openingClock(skill.id,segments):undefined;
  const windowAt=(part:DamageComponent,hit:number)=>{
    const time=clock?.(part,hit),at=time?.at??0,after=time?.after??-1;
    const attempts=lucky?(at<10000?priorLuck:0)+Number(after>=0&&after<10000):0;
    const count=factor?.after?Math.min(factor.after.limit,(at<factor.after.seconds*1000?priorCasts:0)+Number(after>=0&&after<factor.after.seconds*1000)):0;
    const active=new Map<string,PetWindow>();
    function keep(w:PetWindow){
      if((active.get(w.group)?.amount??-Infinity)<w.amount)active.set(w.group,w);
    }
    function include(id:string,label:string,values?:Record<string,number>){
      if(values)for(const [attribute,amount] of Object.entries(values))keep({group:`${id}:${attribute}`,label,attribute,amount});
    }
    for(const {id} of dynamic)include(id,labels.get(id)!,petTimedAttributes(id,startMs+at,0,opening.facts?.hpPercent));
    if(factor?.startSeconds&&startMs+at<factor.startSeconds*1000)include('entry',factor.name,factor.opening);
    for(const w of windows)if(w.until===undefined||at<w.until)keep(w);
    for(const e of stops){
      const duration=e.seconds?e.seconds*1000:Infinity;
      if((after<0?at:after)>=duration)continue;
      const layers=Math.min(e.limit,petStopLayers(e.id,priorCasts,opening.facts?.normalCasts)+Number(after>=0));
      if(layers)keep({group:e.group,attribute:e.attribute,label:e.label,amount:e.amount*layers});
    }
    return {attempts,count,penalty:!!penalties.length&&at<8000,active};
  };
  const timed=(part:DamageComponent,hit:number)=>{
    const {attempts,count,penalty,active}=windowAt(part,hit);
    const attributes:Record<string,number>[]=[],names:string[]=[];
    for(const w of active.values()){
      attributes.push({[w.attribute]:w.amount});
      if(!names.includes(w.label))names.push(w.label);
    }
    if(penalty)for(const f of penalties){attributes.push(petStartPenalties[f.id]);names.push(f.name);}
    if(count&&factor?.opening){for(let i=0;i<count;i++)attributes.push(factor.opening);names.push(factor.name);}
    const chance=luckyProbability(attempts);
    return branches.flatMap((branch,i)=>{
      const base=attributes.length?{...branch.panel}:branch.panel;
      for(const a of attributes)addPetAttributes(base,panel!.base,a);
      const labels=names.length?[...branchLabels[i],...names]:branchLabels[i];
      const plain={panel:base,labels,applied:branch.applied,probability:branch.probability*(1-chance)};
      if(!chance)return [plain];
      const boosted={...base};
      addPetAttributes(boosted,panel!.base,luckyAttributes);
      return [plain,{...plain,panel:boosted,labels:[...labels,luckyLabel],probability:branch.probability*chance}];
    });
  };
  for (const [index, segment] of segments.entries()) {
    const target = targetAtCast(segment.element);
    if ((skill.id === '50013001' && index===1 || skill.id==='50013101' && !index)) {
      for (const [i, branch] of branches.entries()) {
        addPetAttributes(branch.panel, panel.base, { 8: 450 });
        branchLabels[i] = [...branchLabels[i], '暴击伤害提高4.5%'];
      }
    }
    // 疾风圣羽先发射再引爆，只有第二段享受本次特技的暴击率。
    const nextStage = segment.petStage === 1 && segments[index-1]?.petStage === 0;
    if (skill.id === '50005601' && nextStage) for (const branch of branches) {
      addPetAttributes(branch.panel, panel.base, { 7: 500 });
    }
    for (let left = segment.hits; left > 0;) {
      const hit=segment.hits-left;
      let group = claw || dotTimes || contacts < max || (thunder && paidAt && contacts < paidAt) ? 1 : left;
      if(group>1&&clock){
        const current=windowAt(segment,hit);
        for(let n=1;n<group;n++){
          const next=windowAt(segment,hit+n);
          if(next.attempts!==current.attempts||next.penalty!==current.penalty||next.count!==current.count||next.active.size!==current.active.size||
            [...current.active].some(([key,w])=>next.active.get(key)?.amount!==w.amount||next.active.get(key)?.label!==w.label)){group=n;break;}
        }
      }
      const hits=bleed&&contacts<bleed.contacts?Math.min(group,bleed.contacts-contacts):group;
      const component = hits === segment.hits ? segment : { ...segment, key: `${segment.key}:${contacts}`, hits };
      let mods = initial;
      const contactAttributes: Record<string, number>[] = [];
      const afterBleed=bleed&&contacts>=bleed.contacts;
      if(thunder&&paidAt&&contacts>=paidAt)contactAttributes.push({[thunder.attr]:thunder.bp});
      if(paidAt&&strength&&timing!=='beforeTechnique'&&contacts>=paidAt)contactAttributes.push({1229:strength});
      if(payment?.element==='水'&&paidAt&&contacts>=paidAt)
        mods=mergeTeamMods(mods,{defenseReduction:waterResonance.reduction});
      const bonus = factor?.attack(contacts);
      if (bonus) contactAttributes.push({ 1001: bonus });
      if (contacts) for (const effect of triggers) {
        const layers = contactLayers(effect.id, contacts, segments);
        if (!layers) continue;
        const ctx = { ...context, layers };
        contactAttributes.push(resolvedAttributes(effect, ctx));
        mods = mergeTeamMods(mods, onContact(effect, layers));
      }
      const outcomes = timed(segment,hit).flatMap(branch => {
        const applyShadow=afterBleed&&shadow&&!branch.applied.includes('5101615');
        const applyAmbush=afterBleed&&ambush&&!branch.applied.includes('536019');
        const totals = contactAttributes.length||applyShadow||applyAmbush ? { ...branch.panel } : branch.panel;
        if(applyShadow)addPetAttributes(totals,panel.base,{8:2200});
        if(applyAmbush)addPetAttributes(totals,panel.base,{21:2000});
        for (const attrs of contactAttributes) addPetAttributes(totals, panel.base, attrs);
        const result = directPetResult(component, totals, panel.level, target, mods);
        const applied=applyShadow||applyAmbush?[...branch.labels,...applyShadow?[shadow.title]:[],...applyAmbush?[ambush.name]:[]]
          :branch.labels;
        return [{ result, labels: factor && bonus ? [...applied, `${factor.name} · 攻击力+${bonus / 100}%`] : applied,
          probability: branch.probability }];
      });
      const damage = directPetExpectation(outcomes,hits) * times;
      parts.push({ component, damage, outcomes });
      if (dance && segment.petStage===0 && contacts<dance) {
        for (const [i,branch] of branches.entries()) {
          addPetAttributes(branch.panel,panel.base,{1001:120});
          branchLabels[i]=[...branchLabels[i].filter(label=>!label.startsWith('风舞 · ')),`风舞 · ${contacts+1}层（按风暴逐击估算）`];
        }
      }
      contacts += hits;
      if(dotTimes){
        // 风舞在本击后生效，环影猴的暴伤同样从首击结束起计。烟雾只在末击后计入。
        const snap=afterContacts(contacts);
        if(skill.id==='50013001'&&contacts===1)for(const s of snap.states)addPetAttributes(s.panel,panel.base,{8:450});
        if(source&&contacts===dotTimes.length&&(skill.id==='50089601'||skill.id==='50089701'))
          snap.mods=mergeTeamMods(snap.mods,onContact(source,1));
        for(const extra of secondaryParts(skill.id,traits,[parts[parts.length-1]],snap.states,panel.level,targetAtCast,snap.mods,1,0,'contact',true)){
          const list=dotEvents.get(extra.component.name)??[];
          list.push({at:dotTimes[contacts-1],part:extra});
          dotEvents.set(extra.component.name,list);
        }
      }
      left -= hits;
    }
  }
  // 同一付款的超限和灼烧读取付款命中刚结束时的层数；收割、其他附伤读取末击后的层数。
  function afterContacts(count:number) {
    let mods=initial;
    let hit=Math.max(0,count-1);
    const part=segments.find(s=>{if(hit<s.hits)return true;hit-=s.hits;return false;})??segments[0];
    const states=timed(part,hit).map(({panel:basePanel,probability,labels})=>({panel:{...basePanel},probability,labels}));
    for (const effect of triggers) {
      const layers=contactLayers(effect.id,count,segments);
      if (!layers) continue;
      mods=mergeTeamMods(mods,onContact(effect,layers));
      if (effect.id==='50075503') continue; // 绒心光线在特技结束时移除
      const attributes=resolvedAttributes(effect,{...context,layers});
      for(const state of states)addPetAttributes(state.panel,context.sourceBase,attributes);
    }
    const attack=factor?.attack(count);
    if (attack && factor) for(const state of states){
      addPetAttributes(state.panel,context.sourceBase,{1001:attack});
      state.labels=[...state.labels,`${factor.name} · 攻击力+${attack / 100}%`];
    }
    return {states,mods};
  }
  // 雾气首次命中即挂中毒，后九轮不能改变这份快照。蒜绒、蒜鸟按末击后已接触烟雾估算。
  const {states:final,mods:finalMods}=afterContacts(skill.id==='50060201'?1:contacts);
  const after=source && (skill.id==='50089601'||skill.id==='50089701') ? mergeTeamMods(finalMods,onContact(source,1)) : finalMods;
  const secondary:PetPart[]=[];
  if(bleed){
    const snapshot=afterContacts(bleed.contacts);
    secondary.push(...secondaryParts(skill.id,traits,parts,snapshot.states,panel.level,targetAtCast,snapshot.mods,times,0,'application'));
  }
  if(dotTimes){
    for(const list of dotEvents.values())secondary.push(...openingPeriodic(list));
  }else if(claw){
    for(const [i,hit] of parts.entries()){
      const snap=afterContacts(i+1);
      const [extra]=secondaryParts(skill.id,traits,[hit],snap.states,panel.level,targetAtCast,snap.mods,times,0,'contact');
      if(extra)secondary.push({...extra,component:{...extra.component,key:`${extra.component.key}:${i}`},note:`第${i+1}击 · ${extra.note}`});
    }
  }else secondary.push(...secondaryParts(skill.id,traits,parts,final,panel.level,targetAtCast,after,times,opening.facts?.incomingHits,bleed?'traits':'all'));
  const execute = petProgram(skill)?.execute, lost = opening.facts?.targetLostHp ?? 0;
  if (execute && Number.isFinite(lost) && lost > 0) {
    // 收割只读取本次命中前已损生命，不把队友总伤、目标数量或事后伤害当成可用生命差。
    const last = segments[segments.length - 1];
    const outcomes = final.flatMap(branch => {
      const component = executeComponent(skill.id,execute,last,lost,branch.panel['1']);
      if (!component) return [];
      return [{ probability: branch.probability, labels: branch.labels, result: computeDamage(component, branch.panel, panel.level, targetAtCast(last.element), after) }];
    });
    if (outcomes.length) parts.push({ component: outcomes[0].result.component, outcomes,
      damage: directPetExpectation(outcomes,1), note: outcomes[0].result.component.sourceText });
  }
  parts.push(...secondary);
  const paid=paidAt && paidAt<contacts ? afterContacts(paidAt) : {states:final,mods:after};
  // 尾火羊、炎灼角羊正文把增幅列在超限之后。默认不倒灌超限与灼烧；提前生效仅用于对照。
  if (payment && strength && timing === 'beforePayment') for (const branch of paid.states) {
    addPetAttributes(branch.panel, panel.base, { 1229: strength });
    branch.labels = [...branch.labels, `${skill.title} · 按超限前获得增幅对照`];
  }
  if (payment) for (const component of petMarkDamage(payment)) {
    const target = targetAtCast(component.element);
    const overloadDamage = component.type === 'overload' && factor?.overload(target);
    const mods = overloadDamage ? mergeTeamMods(paid.mods, { overloadDamage }) : paid.mods;
    const outcomes = paid.states.map(branch => ({ probability: branch.probability,
      labels: overloadDamage && factor ? [...branch.labels, factor.name] : branch.labels,
        result: directPetResult(component, branch.panel, panel.level, target, mods) }));
    const damage = directPetExpectation(outcomes,component.hits);
    parts.push({ component, outcomes, damage });
  }
  return { parts, total: parts.reduce((sum, part) => sum + part.damage, 0) };
}
