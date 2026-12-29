import type { DamageComponent } from '../../logic/skills';
import type { AttackPattern } from './segmentPatterns';
import type { ActionSignal, FormRule } from '../engine/heroActions';
import { actionOf } from '../engine/casts';

// 4.2.1 组零对敌判定，帧号相对各播放器。普三按四次连按，普五、星决按播放器 0。
// 各段沿用既有编辑键；一段蓄力使用播放器 1，满蓄使用播放器 0，二者不能混计。
export const chiyoPatterns: Record<string, AttackPattern[]> = {
  '10400101:0': [
    { owner: '10400101', name: '普攻第一段', stage: 1, parts: [[101, 1]] },
    { owner: '10400102', name: '普攻第二段', stage: 2, parts: [[330, 1], [331, 1], [102, 1, [33]]] },
    { owner: '10400103', name: '普攻第三段', stage: 3, parts: [[106, 1], [584, 1], [585, 1], [98, 1], [308, 1],
      [105, 1], [319, 1], [325, 1], [111, 1], [290, 1], [374, 3]], after: 'third' },
    { owner: '10400104', name: '普攻第四段', stage: 4, parts: [[71, 8]], after: 'fourth' },
    { owner: '10400105', name: '普攻第五段', stage: 5, parts: [[470, 1, [13]], [123, 1, [18]], [3, 4, [55, 62, 68, 74]]], after: 'fifth' },
  ],
  '10400101:2': [{ owner: '10400110', name: '一段蓄力重击', parts: [[116, 3, [8, 14, 23], 115, 1]] }],
  // 旧满蓄最后两行各保留三击及行前操作。原来的 116 属于一段蓄力，后半段同样由 113 命中。
  '10400101:3': [{ owner: '10400110', name: '满蓄力重击', continueAt: 2, parts: [[115, 1, [120]], [317, 2, [126, 132]],
    [113, 3, [180, 187, 194]], [113, 3, [201, 208, 215], 116]] }],
  '10400101:4': [{ owner: '10400115', name: '闪击', parts: [[174, 1]] }],
  '10400101:5': [{ owner: '10400111', name: '跃击', parts: [[141, 1, [33]]], after: 'jump' }],
  '10400112:0': [{ owner: '10400112', name: '星鸣技', continueAt: 1, parts: [[168, 1, [20]], [117, 6]] }],
  '10400112:1': [{ owner: '10400126', name: '星结合击', parts: [[172, 1]] }],
  '10400113:0': [{ owner: '10400113', name: '星决技', continueAt: 6, parts: [[95, 4, [100, 110, 121, 132]],
    [14, 1, [144]], [572, 1, [212]], [11, 1, [280]]] }],
  '10400121:0': [{ owner: '10400121', name: '星携技', parts: [[446, 1], [452, 8]] }],
  '10400121:1': [{ owner: '10400125', name: '极限反击', parts: [[75, 2]] }],
  '10400121:2': [{ owner: '10400149', name: '完美招架', continueAt: 0, parts: [[351, 3]] }],
};

// 每次只取对应窗口的一套倍率，附加攻击不占本体的合计。
export const handOptions = {
  third:  { row: 1, name: '普攻第三段（每次连按）', stages:[
    [[35,608,586]],[[36,587,609]],[[25,588,610]],[[37,611,589],[40,590,622],[43,590,622]]] },
  fourth: { row: 1, name: '普攻第四段', stages:[[[43,612,591],[46,613,561],[49,613,561]]] },
  fifth:  { row: 1, name: '普攻第五段', stages:[[[84,592,614],[93,559,615],[101,559,615]]] },
  jump:   { row: 6, name: '跃击', stages:[[[36,576,624],[61,577,625],[66,577,625],[71,577,625],[76,577,625],[82,577,625]]] },
} as const;

export const handSpendFrame={third:[17,12,10,12],fourth:[7],fifth:[24],jump:[7]} as const;
type FireState={fire?:number;fireRefill?:boolean;derivedJump?:boolean};

/** 预检使用私有副本，排轴只在实际到达支出、获得和监听节点时写回。 */
export function settleFire(state:FireState,phase:'spend'|'gain'|'arm',signal:ActionSignal){
  const before=state.fire??0;
  if(phase==='arm'){
    if(signal.armRefill)state.fireRefill=true;
  }else if(phase==='spend'&&signal.spent&&before){
    state.fire=before-1;
    if(!state.fire&&state.fireRefill){state.fire=6;state.fireRefill=false;return 6;}
  }else if(phase==='gain'&&signal.gained){
    state.fire=Math.min(6,before+signal.gained);
    return state.fire-before;
  }
  return 0;
}

/** 业火是主控个人资源，和全队共享的暗印记分别记账。协同为可选操作，未录入不代按。 */
export function chiyoForm(grade: number, casts: { start: boolean; cast: number }[],memory?:FireState): FormRule {
  const preview:FireState={fire:memory?.fire??0,fireRefill:memory?.fireRefill};
  let remaining=0, counter=!!memory?.derivedJump;
  let window: DamageComponent['ghostHand'];
  return { useContactFrames: true, before(action, inventory) {
    const d = action.row.component, kind = actionOf(d), hand = d.ghostHand;
    const step = casts[action.parent];
    const before = preview.fire!;
    let spend = 0, gain = 0;
    if (hand) {
      if (hand !== window || !remaining) { action.blocked = '鬼手需紧接对应普攻或跃击，且不能超过连按次数'; return; }
      if (!before) { action.blocked = '业火不足，鬼手未触发'; return; }
      const stage=d.handStages?.[handOptions[hand].stages.length-remaining]??d;
      remaining--;
      spend = 1;
      action.row={...action.row,component:(inventory.暗??0)>=2&&stage.chargedVariant?stage.chargedVariant:stage};
      if (hand === 'fifth' && grade >= 2) gain = 2;
    } else {
      if (!step.start) return;
      window = kind === '跃击' && counter ? 'jump' : d.basicStage === 3 ? 'third' : d.basicStage === 4 ? 'fourth' : d.basicStage === 5 ? 'fifth' : undefined;
      counter=kind==='极限反击';
      remaining = window ? handOptions[window].stages.length : 0;
      if (d.nativeElementId===104001446) gain = grade >= 1 ? 3 : 2;
      if (d.nativeElementId===104001351) gain = 2;
      if (d.nativeElementId===104001168) gain = 3;
      if (d.nativeElementId===104001095) gain = 4;
      if (d.nativeElementId===104001115) {
        gain = grade >= 2 ? 4 : 3;
        if (grade >= 2 && !action.row.produce.暗) action.row = { ...action.row, produce: { ...action.row.produce, 暗: 1 } };
      }
    }
    if (!spend && !gain) return;
    const signal:ActionSignal={kind:'hellfire',spent:spend,gained:gain,armRefill:kind==='星决技'&&grade>=6,beforeContact:kind==='完美招架'};
    signal.refill=settleFire(preview,'spend',signal);
    signal.gained=settleFire(preview,'gain',signal);
    settleFire(preview,'arm',signal);
    action.signal=signal;
    action.note = `业火 ${before} → ${preview.fire} 层。${signal.refill?'业火耗尽，六定弦回满一次。':''}${hand && (inventory.暗 ?? 0) >= 2 ? '持有至少两枚暗印记，鬼手伤害提高50%，不消耗暗印记。' : ''}`;
  } };
}
