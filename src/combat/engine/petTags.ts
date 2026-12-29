import type { TeamMemberState, TeamSolveInput } from '../contracts';
import { evaluatePetTechnique } from '../../logic/petOutput';
import type { TargetProfile } from '../../logic/damage';
import { combineTags, openingBonuses, readsTags, type TargetTags } from '../rules/petOpening';
import { contactDots, nebulaChance, randomAbove } from '../rules/petSecondary';
import type { TeamBonds } from './petBond';
import type { SupportPlan } from '../optimizer/supportPlan';

/** 轴首先手按同一目标、状态未到期估算。这里只看首次命中概率，不把支援伤害计入主控得分。 */
export function priorTags(input:Pick<TeamSolveInput,'petMap'|'petBuildData'|'soulData'|'preparation'|'mainIndex'>,
  team:TeamMemberState[],bonds:TeamBonds,targetFor:(element:string)=>TargetProfile,plan?:SupportPlan):TargetTags|undefined {
  const {mainIndex,petBuildData:data,petMap}=input,main=team[mainIndex].pet;
  if(!data||!main||!data.pets[main]?.traits.some(t=>readsTags(t.id))||plan?.petPrior?.id==='5101615')return;
  let tags={tagged:0,bleed:0};
  for(const [i,m] of team.entries()){
    if(i===mainIndex||!m.heroId||!m.pet)continue;
    const pet=petMap[m.pet],id=data.pets[m.pet]?.traits.find(t=>contactDots.has(t.id)||t.id==='5101604'||t.id==='5101102')?.id;
    if(plan?.petRequests?.some(r=>r.member===i&&r.payment?.control==='shock'))tags.tagged=1;
    if(!id||!pet)continue;
    if(id==='5101604'){
      // 四选一中麻痹、裂伤、中毒都有 312，只有裂伤有 100。
      tags=combineTags(tags,{tagged:3*nebulaChance/4,bleed:nebulaChance/4});
      continue;
    }
    const facts=input.preparation?.petFacts?.[m.pet];
    if(id==='5101102'&&!facts?.incomingHits)continue;
    const {parts}=evaluatePetTechnique(data,m.pet,pet,m.petBuild,targetFor,{
      ...openingBonuses(team,i,data,input.soulData),inherited:bonds[i]?.pet,facts,
    });
    const miss=parts.reduce((p,part)=>{
      if(part.component.secondary||id==='5101515'&&part.component.element!=='木')return p;
      const chance=id==='5101206'?part.outcomes.reduce((s,o)=>s+o.probability*o.result.critRate,0)
        :randomAbove(id==='5101515'?8500:id==='5101319'?7000:9000);
      return p*(1-chance)**part.component.hits;
    },1);
    const tagged=id==='5101102'?1-(1-randomAbove(9000))**facts!.incomingHits!:1-miss;
    tags=combineTags(tags,{tagged,bleed:id==='5101206'?tagged:0});
  }
  return tags.tagged?tags:undefined;
}
