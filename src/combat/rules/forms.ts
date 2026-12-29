import { endsAt } from '../engine/events';
import type { AxisEntry } from '../../logic/axis';
import type { FormRule, HeroAction } from '../engine/heroActions';
import { actionOf, castSequence } from '../engine/timeline';
import { seedActions } from './seeds';
import { chiyoForm } from './chiyo';
import { spiritActions } from './spirits';
import { heavyRules } from './derivedHeavy';
import { balance } from './balance';
import { skillShield } from './katalu';
import { copiedMark, lastReceipt } from './marks';

type Casts = ReturnType<typeof castSequence>;
/** 排轴每次施放都新建局部行号，只有可跨施放的资源写回分支。 */
export interface FormMemory {
  ruby?: {charges:number;unlimited:number;supplyAt:number;next:number;chain:boolean;reloadUntil:number;seventhUntil:number;started:boolean;unlimitedEnd:number};
  bond?: {charge:number;bonded:boolean;until:number;canFollow:boolean};
  fire?:number;
  fireRefill?:boolean;
  derivedJump?:boolean;
  seeds?:import('./seeds').SeedInventory;
}
type RuleFactory = (grade: number, casts: Casts, entries: readonly AxisEntry[], lastMark?: string, memory?:FormMemory) => FormRule;

function addMark(action: HeroAction, element: string, count: number) {
  const row = action.row;
  if (!row.produce[element]) action.row = { ...row, produce: { ...row.produce, [element]: count } };
}

/** 同一施放的派生段共用一次许可，重复获得只刷新。没有时序依据时不补轮转。 */
function permission(seconds: number) {
  let expires = -1, permitted = -1;
  return {
    gain(time = 0) { expires = endsAt(time,seconds); },
    spend({ start, cast }: Casts[number], time = 0) {
      if (start && time < expires) { expires = -1; permitted = cast; }
      return permitted === cast;
    },
  };
}

const ignite: RuleFactory = (grade, casts, entries) => {
  const license = permission(15);
  let source: 'fifth' | 'heavy' | undefined;
  let paidCast = -1,grantRow=-1,afterHit=0;
  return {
    before(action) {
      const d = action.row.component, kind = actionOf(d), step = casts[action.parent];
      if (d.mark?.skillId === '10800101' && (!source || paidCast === step.cast)) action.blocked = '需要普攻第五段或已执行的派生重击，每次限一次';
      if (d.mark || d.markParent || d.secondary || step.summon) return;
      const skill = d.key.split(':')[0];
      source = d.nativeSkillId === '10800105' ? 'fifth' : undefined;
      if (step.start && ((skill === '10800121' && ['星携技', '精准防御'].includes(kind)) || (skill === '10800112' && kind === '星鸣技')
        || (skill === '10800113' && kind === '星决技'))) {
        // 星鸣第54帧、入场第65帧。缺少后半段的旧轴在最后一组已录命中后授予。
        grantRow=action.parent;
        const early=kind==='星鸣技'?[108001062,108001026]:kind==='星携技'?[108001252]:[];
        afterHit=0;
        for(let i=action.parent;casts[i]?.cast===step.cast;i++){
          const part=entries[i].component;
          if(part.mark||part.markParent||part.secondary||casts[i].summon)continue;
          if(!early.includes(part.nativeElementId??0))break;
          grantRow=i;
          afterHit=part.hits;
        }
        if (grade >= 2 && kind === '星鸣技') addMark(action, '风', 1);
      }
      if(action.parent===grantRow){
        license.gain(action.time);
        action.signal={kind:'ignite',afterHit};
        action.note='获得炽腾，可触发一次派生重击。';
      }
      if ((d.block ?? d.key) === '10800101:2') {
        if (!license.spend(step, action.time)) action.blocked = '未获得炽腾或本次许可已用完';
        else {
          source = 'heavy';
          if (step.start) action.note = '消耗炽腾；本次派生重击各组共享一次许可。';
        }
      }
    },
    after(action, receipt) {
      if (action.row.component.mark?.skillId !== '10800101' || !receipt.paid['火']) return;
      paidCast = casts[action.parent].cast;
      if (source !== 'fifth') return;
      license.gain(action.time);
      action.signal = { kind: 'ignite' };
      action.note = '普攻第五段实付火印记，获得炽腾。';
    },
  };
};

export const bondPerHit=(grade:number,heavy:boolean)=>heavy?(grade>=1?8:5):4;
const bond: RuleFactory = (grade, casts,_entries,_last,memory) => {
  let {charge,bonded,until,canFollow}=memory?.bond??{charge:0,bonded:false,until:0,canFollow:false};
  let ordinaryCast=-1,special=-1,parry=-1;
  return {
    before(action) {
      if (bonded && (action.time ?? 0) >= until) { bonded = false; charge = 0; canFollow = false; }
      const d = action.row.component, kind = actionOf(d), { start, cast, summon } = casts[action.parent];
      if (d.mark?.skillId === '10101001') {
        if (special !== cast) action.blocked = '需要先施放特殊重击或强化特殊重击，每次限一次';
        return;
      }
      if (d.mark || d.markParent || d.secondary || summon) return;
      const key = d.block ?? d.key;
      const enhanced = key === '10101001:1' || key === '10101001:3' || key === '10101001:5';
      const normal = key === '10101001:0' || key === '10101001:2' || key === '10101001:4';
      const follow = key === '10101001:4' || key === '10101001:5';
      if (enhanced && !bonded) { action.blocked = '未获得与君结缘'; return; }
      if (normal && bonded && ordinaryCast !== cast) { action.blocked = '与君结缘期间应使用强化形态'; return; }
      if (follow && !canFollow) { action.blocked = '特殊重击需要紧接普攻末段、星鸣或结缘后的星决'; return; }
      if (follow) special = cast;
      if (start && normal) ordinaryCast = cast;
      canFollow = kind === '星鸣技' || kind === '星决技' || kind === '极限反击' || d.nativeElementId === 101010099 || d.nativeElementId === 101010128 || key === '10101001:1' && !d.block;
      if (d.nativeElementId === 101010099) addMark(action, '风', 1);
      if (start && kind === '星携技' && grade >= 2) addMark(action, '风', 1);
      if (start && kind === '星决技') {
        bonded = true;
        until = endsAt(action.time ?? 0,10);
        action.signal = { kind: 'bond', afterHit: 0 };
        action.note = '星决施放后获得或刷新与君结缘。';
        if (grade >= 4) addMark(action, '光', 1);
      }
      if (bonded) return;
      if(action.bondOnContact)return;
      const perHit = key === '10101001:2' || kind === '极限反击' ? bondPerHit(grade,key==='10101001:2') : 0;
      // “至多40点”缺少投射物命中与缘结值对应表。仅按完整动作全中估算，完美招架只认末击。
      if (d.nativeElementId === 101010176) parry = cast;
      const full = follow || (d.nativeElementId === 101010175 && parry === cast);
      if (!perHit && !full) return;
      const before = charge;
      charge = Math.min(100, charge + (full ? 40 : perHit * d.hits));
      if (charge === 100) {
        bonded = true;
        until = endsAt(action.time ?? 0,10);
        action.signal = { kind: 'bond', afterHit: full ? d.hits : Math.ceil((100 - before) / perHit) };
        addMark(action, '风', 2);
      }
      action.note = `缘结值 ${before} → ${charge}${full ? '（按全中上限估算）' : ''}${bonded ? '，达到阈值后获得与君结缘，按获得2枚风印记估算' : ''}。`;
    },
    after(action, receipt) {
      if (memory) memory.bond={charge,bonded,until,canFollow};
      if (action.row.component.mark?.skillId === '10101001' && receipt.paid['风']) special = -1;
    },
  };
};

const courage: RuleFactory = (_, casts, entries) => {
  const license = permission(8);
  // 勇毅允许投枪，但普六单独获得的勇毅不证明刚施放过星鸣或星决。
  let enhanced = false, held = false, skillUntil = -1, next = 1, valid = -1;
  const written = new Set<number>();
  const timedUltimate=new Set(entries.flatMap((e,i)=>e.component.nativeElementId===109002056&&e.component.hitFrames?.[1]===220?[casts[i].cast]:[]));
  for (const [i, e] of entries.entries()) if (e.component.basicStage === 6 && e.produce.水) written.add(casts[i].cast);
  return {
    before(action, inventory) {
      const d = action.row.component, kind = actionOf(d), step = casts[action.parent];
      if (d.mark || d.markParent || d.secondary || step.summon) return;
      if (d.basicStage) {
        const stage = d.basicStage;
        if (step.start && (stage === 1 || stage === next)) {
          valid = step.cast;
          next = stage === 6 ? 1 : stage + 1;
        }
        if (valid !== step.cast) {
          action.blocked = stage === 5 ? '需要紧接普攻第四段、入场或完成投枪' : `夏儿普攻缺少第${stage - 1}段前置`;
          return;
        }
        if (stage === 6 && step.start) {
          license.gain(action.time);
          action.signal = { kind: 'courage', afterHit: 0 };
          action.note = `第六段起手获得勇毅；${written.has(step.cast) ? '产水沿用手填值' : '第四击命中产水一次'}。`;
        }
        if (d.nativeElementId===109002344&&!written.has(step.cast))addMark(action,'水',1);
        return;
      }
      if (step.start && (kind === '星鸣技' || kind === '星决技')) {
        license.gain(action.time);
        skillUntil = endsAt(action.time ?? 0,8);
        if(!timedUltimate.has(step.cast))action.signal = { kind: 'courage', afterHit: 0 };
        action.note = '获得勇毅；可施放一次重击第二型。';
      }
      // 末组首击在208帧，第二击在220帧。按第二击前获得勇毅处理。
      if(d.nativeElementId===109002056&&timedUltimate.has(step.cast))action.signal={kind:'courage',afterHit:1};
      if (d.nativeSkillId === '10900241' && d.nativeElementId !== 109002096 && !d.block) {
        action.blocked = '旧投枪形态不能作为额外一击，按勇毅和定弦自动选择';
        return;
      }
      if ((d.block ?? d.key) === '10900201:3') {
        if (!license.spend(step, action.time)) { action.blocked = '未确认勇毅来源，或已用于此前的投枪'; return; }
        if (step.start) {
          next = 1;
          held = (inventory['水'] ?? 0) >= 2 || (inventory['光'] ?? 0) >= 2;
          enhanced = held && (action.time ?? 0) < skillUntil;
          action.note = `消耗勇毅，施放${enhanced ? '技能后强化' : held ? '持印强化' : '基础'}投枪。`;
        }
        if (d.nativeElementId === 109002377) next = 5;
        if (enhanced && d.chargedVariant) action.row = { ...action.row, component: d.chargedVariant };
        else if (held && d.heldVariant) action.row = { ...action.row, component: d.heldVariant };
      } else if (step.start) next = kind === '星携技' ? 5 : 1;
    },
  };
};

const radiance: RuleFactory = (_, casts) => {
  let activeUntil = -1, follow = '', payment = '', paidCast = -1;
  return {
    before(action) {
      const d = action.row.component, step = casts[action.parent], kind = actionOf(d);
      const active = (action.time ?? 0) < activeUntil;
      const skill = d.key.split(':')[0];
      if (d.mark) {
        if (skill !== '10900113' && (!active || payment !== skill || paidCast === step.cast)) {
          action.blocked = '需要璀璨及对应的追击、普攻第四段或完美招架命中，每次限一次';
        }
        return;
      }
      if (d.markParent || d.secondary || step.summon) return;
      if (step.start) payment = '';
      if (kind === '追击') {
        if (follow !== skill) { action.blocked = '未紧接对应的星鸣或星携入场动作'; return; }
        payment = skill;
      }
      follow = kind === '星鸣技' || kind === '星携技' ? skill : '';
      if (kind === '追击' || kind === '极限反击') {
        activeUntil = endsAt(action.time ?? 0,8);
        action.signal = { kind: 'radiance', afterHit: d.nativeSkillId==='10900125'?1:d.nativeSkillId==='10900143'?0:d.hits };
        action.note = '按动作内注入时点获得璀璨，持续8秒。';
      }
      if (kind === '完美招架' || d.nativeSkillId === '10900104') payment = skill;
      if (d.nativeElementId === 109001117 && active) addMark(action, '雷', 1);
    },
    after(action, receipt) {
      const d = action.row.component;
      if (d.mark && d.mark.skillId !== '10900113' && receipt.paid['雷']) paidCast = casts[action.parent].cast;
    },
  };
};

const shield: RuleFactory = (grade, casts, entries) => {
  // 老轴通常把星鸣的产地手填在首段。移到最后一击（若紧跟付款则在扣费后），不改存档。
  const later = new Set<number>();
  for (const [i, e] of entries.entries()) if (e.component.nativeElementId === 108005129) {
    later.add(entries[i + 1]?.component.mark?.skillId === '10800512' ? i + 1 : i);
  }
  let shieldUntil = -1, lastHit = -1;
  return {
    before(action) {
      const d = action.row.component, { cast } = casts[action.parent];
      if (!action.derived && entries[action.parent].beforeAction?.shieldLost) shieldUntil = -1;
      if ((d.nativeSkillId === '10800512' || d.mark?.skillId === '10800512') && action.row.produce['地']) {
        const produce = { ...action.row.produce };
        delete produce['地'];
        action.row = { ...action.row, produce };
      }
      if (later.has(action.parent)) action.afterCast = { 地: 1 };
      if (d.mark?.skillId === '10800512') {
        if ((action.time ?? 0) >= shieldUntil || lastHit !== cast || !later.has(action.parent)) action.blocked = '需要卡塔露技能护盾且紧跟星鸣最后一击，每次限一次';
        return;
      }
      if (d.nativeElementId === 108005129) lastHit = cast;
      const shield = skillShield(d, casts[action.parent].start);
      if (shield) {
        shieldUntil = grade >= 1 ? Infinity : endsAt(action.time ?? 0,24);
        action.shield = shield;
        action.note = shield === 'ultimate' ? '星决施放时获得独立护盾，可与反击盾并存。'
          : '反击开始时获得护盾，重击与精准防御共用一层，重复获得按刷新估算。';
      }
    },
  };
};

const charged: RuleFactory = (grade, casts) => {
  let paid = -1, last = -1;
  return {
    before(action) {
      const d = action.row.component, step = casts[action.parent];
      if (d.nativeElementId === 199003152 || d.nativeElementId === 199003424) {
        action.blocked = '并列引爆分支已由同倍率基础段覆盖，不能作为额外一击';
        return;
      }
      if (d.mark?.skillId === '19900301' && (last !== step.cast || paid === step.cast)) {
        action.blocked = '需要第三段蓄力重击命中，每次限一次';
      }
      if (step.start && !d.mark && d.block === '19900301:charge:3') action.signal = { kind: 'fullCharge', afterHit: 0 };
      if (d.nativeElementId === 199003151 || d.nativeElementId === 199003213) last = step.cast;
      if (step.start && grade >= 2 && actionOf(d) === '星携技') addMark(action, '地', 2);
    },
    after(action) {
      if (action.row.component.mark?.skillId === '19900301') paid = casts[action.parent].cast;
    },
  };
};

const healingOverload: RuleFactory = (grade, casts) => {
  let next: 'echo' | 'basic' | 'counter' | undefined;
  return {
    before(action) {
      if (!casts[action.parent].start) return;
      const d = action.row.component;
      const previous = next, kind = actionOf(d);
      next = d.nativeElementId === 112002008 ? 'basic' : kind === '精准防御' ? 'counter'
        : grade >= 2 && kind === '星鸣技' ? 'echo' : undefined;
      if ((d.block ?? d.key) !== '11200201:2') return;
      if (!previous) {
        action.blocked = '重击第二型需要紧接普攻第三段、精准防御或二定弦星鸣技';
        return;
      }
      if (previous === 'echo') {
        action.signal = { kind: 'derivedHeavy', afterHit: 1 };
        action.note = '星鸣后长按派生，按首击后施加光易伤、整段结束治疗一次估算。';
      }
    },
  };
};

const ruby: RuleFactory = (grade, casts,_entries,_last,memory) => {
  let {charges,unlimited,supplyAt,next,chain,reloadUntil,seventhUntil,started,unlimitedEnd}=memory?.ruby??{
    charges:0,unlimited:0,supplyAt:0,next:1,chain:false,reloadUntil:Infinity,seventhUntil:-1,started:false,unlimitedEnd:0};
  let ultimateCast = -1, ultimatePaid = 0;
  return {
    before(action) {
      const d = action.row.component, step = casts[action.parent];
      if (!step.start || step.summon) return;
      const now = action.time ?? 0;
      if (now >= unlimitedEnd) unlimited = 0;
      if (grade >= 1 && actionOf(d) === '星携技') seventhUntil = endsAt(now,15);
      const fromSeven = now < seventhUntil;
      const kind = actionOf(d);
      if (d.key === '10300201:reload') {
        charges++;
        chain = true;
        started = false;
        reloadUntil = endsAt(now,4);
        next = fromSeven ? 7 : 1;
        const ready = now >= supplyAt;
        if (ready) { addMark(action, '火', 1); supplyAt = endsAt(now,10); }
        action.note = `补充1发，现有${charges}发，获得1层红温。${ready ? '获得1枚火印记。' : '未满足10秒冷却，不再自动产火。'}`;
        return;
      }
      if (d.nativeElementId === 103002139 || d.nativeElementId === 103002140) {
        if (!started && now >= reloadUntil) { action.blocked = '重击补弹后4秒内未开始强化普攻'; return; }
        if (!chain || (!unlimited && charges <= 0)) { action.blocked = '强化普攻需要派生窗口与可用弹药，未知初始弹药按0估算'; return; }
        if (!started) next = fromSeven ? 7 : 1;
        if (next > 12) { action.blocked = '强化普攻本轮连段已达12段'; return; }
        if (d.rubyStage && d.rubyStage !== next) {
          action.blocked = `强化普攻下一段应为第${next}段，不能直接施放第${d.rubyStage}段`;
          return;
        }
        started = true;
        if (!unlimited) charges--;
        const finish = d.nativeElementId === 103002140;
        action.note = `强化普攻第${next}段${finish ? '（终结）' : ''}，${unlimited ? `按星决实付后的${unlimited}秒无限弹药窗口未过期估算` : `消耗1发，剩余${charges}发`}。`;
        next++;
        if (finish) chain = false;
        return;
      }
      if (kind === '极限反击' || kind === '精准防御') {
        charges++;
        action.note = `反击命中补充1发，现有${charges}发。`;
      }
      if (kind === '闪击') return;
      chain = d.nativeElementId === 103002002 || ['星携技', '星鸣技', '星决技'].includes(kind);
      started = false;
      reloadUntil = Infinity;
    },
    after(action, receipt) {
      const d = action.row.component;
      const skill = (d.mark ?? d.directCost)?.skillId;
      const paid = (receipt.paid.雷 ?? 0) + (receipt.paid.火 ?? 0);
      const now = action.time ?? 0;
      // 可选连按按当前时刻、实际弹药和本轮段序给出。时长不折算为可凭空追加的轮数。
      function offer() {
        if (memory) memory.ruby={charges,unlimited,supplyAt,next,chain,reloadUntil,seventhUntil,started,unlimitedEnd};
        if (!chain || (!started && now >= reloadUntil)) return;
        const first = started ? next : now < seventhUntil ? 7 : 1;
        const last = now < unlimitedEnd ? 12 : Math.min(12, first + charges - 1);
        if (first <= last) action.burst = { first, last };
      }
      if (!skill || !paid) return offer();
      action.signal = { kind: 'refill' };
      charges += 12 * paid;
      const fromSeven = grade >= 1;
      if (fromSeven) seventhUntil = endsAt(action.time ?? 0,15);
      const ultimate = skill === '10300213';
      if (ultimate) {
        const cast = casts[action.parent].cast;
        if (cast !== ultimateCast) { ultimatePaid = 0; ultimateCast = cast; }
        // 双属性同一次星决，二定弦按每枚额外2秒估算，不把上一次星决的时长带入本次。
        ultimatePaid = Math.min(2, ultimatePaid + paid);
        unlimited = ultimatePaid * (grade >= 2 ? 7 : 5);
        unlimitedEnd = endsAt(action.time ?? 0,unlimited);
      }
      action.note = (action.note ?? '') + `实际消费印记，补充${12 * paid}发。${fromSeven ? '按一定弦暴伤的15秒窗口估算，期间新连段从第七段起算。' : ''}`
        + (ultimate ? `本次星决累计实付${ultimatePaid}枚，按${unlimited}秒无限弹药估算。` : '');
      offer();
    },
  };
};

const boxing: RuleFactory = (grade, casts, entries) => {
  // 旧轴可能把普通版的1地手填在星鸣后段，按一次施放合并核对，不能在首段再补2枚。
  const written = new Map<number, number>();
  for (const [i, row] of entries.entries()) if (actionOf(row.component) === '星鸣技' && row.component.block === '10100712:0') {
    const { cast } = casts[i];
    written.set(cast, (written.get(cast) ?? 0) + (row.produce['地'] ?? 0));
  }
  let fourth = false, allowed = -1, enhanced = false;
  return {
    before(action) {
      const d = action.row.component, { start, cast, summon } = casts[action.parent];
      if (action.derived || d.mark || d.markParent || d.secondary || summon) return;
      if (start) {
        if (d.block === '10100701:2' && fourth) {
          allowed = cast;
          enhanced = true;
          action.note = '第四段后长按，派生重击强化下一次星鸣，全队恢复2点星决蓄能。';
        }
        fourth = d.nativeSkillId === '10100704';
        if(d.nativeSkillId==='10100721' && actionOf(d)==='星携技') enhanced=true;
        if (actionOf(d) === '星鸣技' && enhanced) {
          enhanced = false;
          action.signal = { kind: 'enhancedEcho', afterHit: 0 };
          // 编辑器默认普通版1地；强化后共2枚而不是再加2枚。手填更高数量不改写。
          const supplied = written.get(cast) ?? action.row.produce['地'] ?? 0;
          if (supplied < 2) action.row = { ...action.row, produce: { ...action.row.produce, 地: (action.row.produce['地'] ?? 0) + 2 - supplied } };
          action.note = '强化星鸣按共获得2枚地印记估算，两套九击轨道不叠加。';
        }
      }
      if (d.block === '10100701:2' && allowed !== cast) action.blocked = '派生重击需紧接普攻第四段，每次限一次';
      if (grade >= 6 && d.nativeElementId === 101007120) addMark(action, '地', 1);
    },
  };
};

// 111001500 只替换追击首段，首段起手清除。之后按 3→4→5 的连续输入窗口判断。
// 两页均按当前段起手计时，右端帧不含；没有时间戳的手填轴仍按连续输入估算。
export function wingFollowEnd(stage:number) {
  return Math.round((stage===1?69:109)*1000/60);
}

// 入场本身是一次追击，但不等于后续按键的第一段。星鸣/普攻/完美招架各开启一次三段窗口。
const wing: RuleFactory = (grade, casts) => {
  let next = 0, valid = -1, payable = -1, paid = -1, until = Infinity, remaining = 0;
  let echoChain = false;
  return {
    before(action) {
      const d = action.row.component, { start, cast, summon } = casts[action.parent];
      if (d.mark) {
        if (d.mark.skillId === '11100101' && (payable !== cast || paid === cast)) action.blocked = '追击第二段或第三段命中后才可支付，每段限一次';
        return;
      }
      if (d.markParent || d.secondary || summon) return;
      const kind = actionOf(d);
      if (kind === '追击') {
        if (start && (action.time ?? 0) >= until) next = 0;
        const key = d.block ?? d.key;
        const stage = key === '11100101:chase:1' ? 1 : key === '11100101:chase:2' ? 2 : key === '11100101:1' ? 3 : 0;
        if (start && stage && next === stage) {
          valid = cast;
          remaining--;
          next = remaining ? stage % 3 + 1 : 0;
          if (echoChain && next) until = endsAt(action.time ?? 0,wingFollowEnd(stage)/1000);
          if (stage >= 2) payable = cast;
          action.note = `按按键时机正确估算追击第${stage}段，本窗口剩余${remaining}次。`;
        }
        if (valid !== cast) action.blocked = stage === 1 ? '需要先发起攻击或开启追击窗口' : '缺少前一段追击或已超出连按上限';
        return;
      }
      // 星鸣每击刷新两秒入口；一定弦的六次保证从施放开始，不随末击延期。
      if (!grade && kind === '星鸣技') until = endsAt(action.time ?? 0,2);
      else if (start) until = Infinity;
      if (!start) return;
      const guaranteed = grade >= 1 && (kind === '星鸣技' || kind === '星决技');
      if (guaranteed) until = endsAt(action.time ?? 0,20);
      echoChain = !grade && kind === '星鸣技';
      remaining = guaranteed ? 6 : ['普攻', '星鸣技', '星携技', '完美招架'].includes(kind) ? 3 : 0;
      next = remaining ? 1 : 0;
    },
    after(action, receipt) {
      if (Object.values(receipt.paid).some(n => n > 0)) paid = casts[action.parent].cast;
    },
  };
};

const traveler: RuleFactory = (_, casts, _entries, lastMark) => {
  let heavyReady = false, heavyCast = -1, thrust = '';
  return {
    before(action, inventory) {
      const d = action.row.component, { start, cast } = casts[action.parent];
      if (d.mark || d.markParent || d.secondary) return;
      const block = d.block ?? d.key;
      const previous = thrust;
      if (start) {
        thrust = '';
        heavyCast = heavyReady && block === '19900101:2' ? cast : -1;
        heavyReady = false;
      }
      if (d.key === '19900101:3' || d.key === '19900112:1') {
        if (previous !== d.key) action.blocked = d.key === '19900101:3' ? '需要紧接派生重击命中' : '需要紧接星鸣本体命中';
        else action.note = '按本次命中后接一次突刺估算，沿用触发技能等级，不重复触发原技能施放。';
        return;
      }
      if (block === '19900101:2') {
        if (heavyCast !== cast) { action.blocked = '派生重击需要紧接普攻第四或第五段'; return; }
        if (start) action.signal = { kind: 'fullCharge', afterHit: 0 };
        thrust = '19900101:3';
      }
      if (d.nativeSkillId === '19900104' || d.nativeSkillId === '19900105') heavyReady = true;
      if (block === '19900112:0') thrust = '19900112:1';
      if (d.nativeElementId !== 199001013 && d.nativeElementId !== 199001130 && d.key !== '19900122:cast') return;
      if (Object.values(action.row.produce).some(n => n > 0)) { action.note = '使用手填的印记结果，不再额外复制。'; return; }
      const element = copiedMark(lastMark, inventory);
      if (element) {
        addMark(action, element, 1);
        action.note = `上次实际到账的是${element}印记，本次复制1枚。`;
      } else {
        action.note = lastMark ? '上次印记已满，随机结果未计入保证供给。' : '上次实际到账属性不明确，不预付复制。';
        lastMark = undefined;
      }
    },
    after(_, receipt) { lastMark = lastReceipt(lastMark, receipt.gained); },
    partyGain(receipt) { lastMark = lastReceipt(lastMark, receipt.gained); },
  };
};

const rules: Record<string, RuleFactory> = {
  '104001': (grade,casts,_entries,_last,memory)=>chiyoForm(grade,casts,memory),
  ...heavyRules, '101007': boxing, '111001': wing, '107002': (grade,casts,_entries,_last,memory)=>{
    if (memory) memory.seeds={灵木之种:memory.seeds?.灵木之种.map(l=>({...l}))??[],蝶生之种:memory.seeds?.蝶生之种.map(l=>({...l}))??[]};
    return seedActions(grade,casts,memory?.seeds);
  }, '108002': spiritActions,
  '108001': ignite, '101010': bond, '109002': courage, '109001': radiance, '108005': shield, '199003': charged,
  '112002': healingOverload, '101008': balance, '103002': ruby,
  '199001': traveler,
};
export function createFormRule(hero: string, grade: number, entries: readonly AxisEntry[], lastMark?: string,memory?:FormMemory): FormRule | undefined {
  return rules[hero]?.(grade, castSequence(entries.map(e => e.component)), entries, lastMark,memory);
}
