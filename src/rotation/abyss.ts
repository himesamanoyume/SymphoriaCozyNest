import type { RotationBuffDef, RotationBuffTrigger, RotationCustomEffect, RotationTriggeredBuff } from './types';

/** 复用逐击事件与限时层数。预设与可编辑数值互斥，避免旧存档把条件增益重复算成常驻。 */
export function abyssLimit(id: string) {
  switch (id) {
    case '1010005': return '模拟采用暴击期望，无法判定单次暴击，未计入。';
    case '1020007': return '只减少队伍受到的伤害，当前不模拟敌方攻击。';
    case '2030003': return '印记属性伤害的适用范围待确认，未计入。';
    case '1101001': case '1101101': return '双属性目标按净克制层数估算，每层正克制加成按 15% 计算。';
    default: return '';
  }
}

export function abyssSetup(effects: RotationCustomEffect[], owner: number, first: boolean) {
  const statics: RotationBuffDef[] = [], triggers: RotationTriggeredBuff[] = [];
  for (const effect of effects) {
    const id = effect.presetId;
    if (!id || effect.kind !== 'abyss') continue;
    const add = (attributes: Record<string, number>, on: RotationBuffTrigger[] = [], seconds = 0,
      maxStacks = 1, scope: RotationBuffDef['scope'] = 'self', mods?: RotationBuffDef['mods']) => {
      const shared = scope !== 'self';
      if (!on.length && shared && !first) return;
      const buff: RotationBuffDef = {
        id: `abyss:${id}:${shared ? 'team' : owner}:${on.length ? 'event' : 'base'}`, owner,
        name: `深渊 · ${effect.name}`, detail: effect.description, scope, attributes, mods,
        maxStacks, stackMode: maxStacks > 1 ? 'add' : 'refresh', durationMs: seconds * 1000,
      };
      if (on.length) for (const trigger of on) triggers.push({ trigger, buff });
      else statics.push(buff);
    };
    switch (id) {
      case '1010001': add({ 53: 2000 }, [], 0, 1, 'party'); break;
      case '1010002': add({ 52: 2000 }, [], 0, 1, 'party'); break;
      case '1010003': add({ 222: 3000 }, [], 0, 1, 'party'); break;
      case '1010004': add({ 7: 1500, 8: 3000 }, [], 0, 1, 'party'); break;
      case '1010006': add({ 21: 800 }, [{ on: 'gain' }], 24, 3, 'party'); break;
      case '1020001': add({ 52: 2500, 53: 2500 }, [], 0, 1, 'party'); break;
      case '1020002': add({}, [], 0, 1, 'enemy', { breakDamage: 120 }); break;
      case '1020003': add({ 2229: 200 }, [], 0, 1, 'party'); break;
      case '1020005': add({ 2229: 50 }, [{ on: 'gain' }], 24, 5); break;
      case '1020006': add({ 222: 3000 }, [{ on: 'petCast' }], 15); break;
      case '1030001':
        add({ 1229: 1000 }, [], 0, 1, 'party');
        add({ 127: 2000 }, [{ on: 'cast', action: '星决技' }], 15); break;
      case '1101001': case '1101101': add({}, [], 0, 1, 'enemy', { vulnerabilityElement: { 风: 20, 暗: 20 } }); break;
      case '2030001': case '2101001': case '2101101': {
        const windLight = id === '2030001';
        add({ 2229: windLight ? 50 : 75 }, (windLight ? ['风', '光'] : ['风', '光', '火'])
          .map(element => ({ on: 'hit', element, damageType: 'overload' })), windLight ? 18 : 15, 5); break;
      }
      case '2030002': add({ 8: 5000 }, [{ on: 'hit', element: '光' }, { on: 'hit', element: '地' }], 10); break;
      case '2101002': add({ 7: 200, 8: 400 }, [{ on: 'cast', action: '普攻' }, { on: 'cast', action: '重击' }], 12, 6); break;
      case '2101003': add({ 21: 1200 }, [{ on: 'petCast' }], 24); break;
      case '2101102': add({}, [{ on: 'petCast' }], 24, 1, 'self', { allElement: 30 }); break;
      case '2101103': add({ 125: 2000 }, [{ on: 'cast', action: '星鸣技' }, { on: 'cast', action: '星决技' }], 30, 2); break;
    }
  }
  return { statics, triggers };
}
