import type { FormRule } from '../engine/heroActions';
import { actionOf, type castSequence } from '../engine/casts';
import type { DamageComponent } from '../../logic/skills';
import type { SupportAction, SupportStep } from '../optimizer/supportPlan';
import { paymentClauses } from './marks';
import { supportChoice } from './paymentWindow';
import {resolveHeroFormula,type HeroFormulas} from '../formulas/hero';

// v1 的合计行继续保存等待和目标数。实付只替换对应攻击，不能再额外计一次本体。
export function bindHeavyHits(d:DamageComponent,formulas:HeroFormulas,level:number,grade:number) {
  const abby=d.castGroup==='10700301:3';
  if(!abby&&d.key!=='11200101:4')return;
  const hits:[number,number,number][]=[],recovery:Record<number,[number,number,number]>={};
  let base=0;
  function group(skillId:string,elementId:number,frames:number[]) {
    const row=resolveHeroFormula(formulas,{skillId,elementId,level},grade);
    if(row?.kind!=='damage'||row.basis!=='ATK')throw Error(`缺少蓄力等级值 ${elementId}/${level}`);
    base+=row.baseRatio*frames.length;
    for(const frame of frames)hits.push([frame,elementId,row.ratio]);
    const sp=formulas.elements[elementId].recovery;
    if(sp)recovery[elementId]=sp;
  }
  if(abby) {
    // 前两段按正文上限10/6次，从首次接触起按162/205ms重复。第三段的第一击在消费包内。
    if(d.key.endsWith(':charge:1'))group('10700310',107003042,Array.from({length:10},(_,i)=>26+i*162*0.06));
    else if(d.key.endsWith(':charge:2'))group('10700310',107003154,Array.from({length:6},(_,i)=>128+i*205*0.06));
    else group('10700310',107003125,[207,209,211,213]);
  } else {
    // 11200110 播放器3/4完全同帧。满蓄桥从67帧开放，按打完第92帧再释放估算。
    group('11200110',112001180,[17]);
    group('11200110',112001169,[31,39,48,57,66,75,83,92]);
    group('11200141',112001190,[92+19]);
    group('11200141',112001264,[92+32]);
    group('11200141',112001196,[92+39,92+46]);
  }
  if(Math.abs(base-d.ratio)>0.001)throw Error(`蓄力合计变化 ${d.key}/${level} ${base}/${d.ratio}`);
  d.nativeSkillId=abby?'10700310':'11200141';
  d.nativeElementId=hits[0][1];
  d.hitRecovery=recovery;
  d.nativeHits=hits;
  d.hitFrames=hits.map(h=>h[0]);
  d.hitEvidence='ratio';
  d.hits=hits.length;
  const total=Number(hits.reduce((n,t)=>n+t[2],0).toFixed(6));
  d.ratio=total/d.hits;
  d.baseTotal = base;
  d.label=`${d.name} · 合计${total}%（${d.hits}击）`;
  d.sourceText+=abby?' · 按持续接触至本段上限估算，末段首击判定付款。':' · 蓄力九击后接释放四击，按第92帧松键估算。';
  return true;
}

type Form = 2 | 3;
type Casts = ReturnType<typeof castSequence>;
interface Chain {
  hero: string;
  next: (kind: string, grade: number, owner?: string) => readonly Form[];
  stage: (d: DamageComponent) => Form | undefined;
  payment: (d: DamageComponent) => Form;
  payable: (d: DamageComponent) => boolean;
}

const abby: Chain = {
  hero: '107003',
  next(kind, _, owner) {
    if (kind === '星鸣技' || owner === '10700302') return [2];
    if (kind === '星携技' || kind === '完美招架' || ['10700303', '10700304'].includes(owner ?? '')) return [3];
    return [];
  },
  stage(d) {
    if ((d.block ?? d.key) === '10700301:2') return 2;
    if (d.castGroup === '10700301:3') return 3;
  },
  payment: () => 3,
  payable: d => d.key === '10700301:3',
};
/** 可付款的满蓄行；授予怪力与减秒另按各自的攻击框判定。 */
export function jessieFullHit(d: DamageComponent) {
  return d.hits > 0 && (d.nativeElementId === 112001263 || d.key === '11200101:2' || d.key === '11200101:4');
}

/** 第三型合计行内，释放首击减秒，下一击授予怪力，最后两击分别检查印记。 */
export function jessieReleaseIndex(d:DamageComponent,element:number) {
  return d.key==='11200101:4'&&d.nativeHits ? d.nativeHits.findIndex(h=>h[1]===element) : undefined;
}
const jessie: Chain = {
  hero: '112001',
  next(kind, grade, owner) {
    if (kind === '星鸣技') return grade >= 1 ? [2, 3] : [2];
    if (kind === '星携技' || kind === '极限反击' || ['11200102', '11200103'].includes(owner ?? '')) return [2];
    if (kind === '星决技' || kind === '完美招架' || ['11200104', '11200105'].includes(owner ?? '')) return [3];
    return [];
  },
  stage(d) {
    const key = d.block ?? d.key;
    if (key === '11200101:2' || key === '11200101:3') return 2;
    if (key === '11200101:4' || key === '11200101:5') return 3;
  },
  payment: d => d.key.includes(':cost:2:') ? 3 : 2,
  payable: jessieFullHit,
};

export function heavyChain(hero: string) {
  return hero === abby.hero ? abby : hero === jessie.hero ? jessie : undefined;
}

export function isDerivedHeavy(step: SupportStep) {
  return step.extension === 'heavyII' || step.extension === 'heavyIII';
}

/** 一次准备限入场、星鸣、星决各一个窗口。先保留不接的选择，不能把后续产印借给入场。 */
export function heavyRoutes(base: SupportAction[], hero: string, grade: number, basic: string) {
  const chain = heavyChain(hero);
  if (!chain || !basic) return [base];
  const skill = `${hero}01`, clauses = paymentClauses(skill, basic);
  if (clauses.length !== (chain === abby ? 1 : 2)) throw Error(`派生重击费用变化 ${skill}`);
  let routes: SupportAction[][] = [[]];
  for (const action of base) {
    const origin = action.cast;
    const kind = origin?.skill === `${hero}21` ? '星携技' : origin?.skill === `${hero}12` ? '星鸣技'
      : origin?.skill === `${hero}13` ? '星决技' : undefined;
    routes = routes.map(route => [...route, action]);
    if (!origin || !kind) continue;
    const without = routes.slice();
    for (const stage of chain.next(kind, grade)) {
      const mark = chain === abby ? (stage === 3 ? clauses[0].mark : undefined) : clauses[stage - 2].mark;
      const heavy: SupportAction = { cast: { member: origin.member, skill, extension: stage === 2 ? 'heavyII' : 'heavyIII' },
        gains: {}, choice: mark && supportChoice(origin.member, mark) };
      for (const route of without) routes.push([...route, heavy]);
    }
  }
  return routes;
}

/** v1 可以单独记录某一命中组。只要求对应的前置动作，不把没填的连段补成伤害。 */
function derivedHeavy(chain: Chain) {
  return (grade: number, casts: Casts): FormRule => {
    let next: readonly Form[] = [], allowed = -1, payable: Form | undefined;
    let paid = -1;
    return {
      before(action) {
        const d = action.row.component, { cast, start, summon } = casts[action.parent];
        if (d.mark) {
          if (d.mark.skillId === `${chain.hero}01` && (paid === cast || allowed !== cast || payable !== chain.payment(d))) {
            action.blocked = '需要对应派生重击满蓄力终结命中，每次限一次';
          }
          return;
        }
        if (d.markParent || d.secondary || summon) return;
        const stage = chain.stage(d);
        if (start) {
          allowed = stage && next.includes(stage) ? cast : -1;
          next = [];
          payable = undefined;
        }
        if (!stage) {
          next = chain.next(actionOf(d), grade, d.nativeSkillId);
          return;
        }
        if (allowed !== cast) {
          action.blocked = `缺少重击第${stage === 2 ? '二' : '三'}型的前置动作或已用完派生机会`;
          return;
        }
        if (chain.payable(d)) payable = stage;
        if (start) {
          action.signal = { kind: 'derivedHeavy', afterHit: 1 };
          action.note = '按紧接前置动作、派生窗口未过期估算。';
        }
      },
      after(action, receipt) {
        if (Object.values(receipt.paid).some(n => n > 0)) paid = casts[action.parent].cast;
      },
    };
  };
}
export const heavyRules = { [abby.hero]: derivedHeavy(abby), [jessie.hero]: derivedHeavy(jessie) };
