import { endsAt } from '../engine/events';
import type { AxisEntry } from '../../logic/axis';
import type { DamageComponent } from '../../logic/skills';
import { castSequence } from '../engine/timeline';
import { isSummonHit } from '../formulas/summons';
import type { HeroAction } from '../engine/heroActions';

export const SYMPHORIA = '107001';

/** v1 轴保留玩家手填行为，仅推导正文明确规定的联动。每次模拟使用自己的资源状态。 */
export function symphoriaActions(entries: AxisEntry[], grade: number, clock?: readonly number[]): HeroAction[] {
  let whispers = 0, wind = false, bloom = 0, windEnd = 0;
  let manualBloom = -1, payable = false;
  // v1 未单独标记施放 ID，沿用事件时间线的边界；每次星鸣按首次本体命中产一次风。
  const casts = castSequence(entries.map(e => e.component));
  const markedEchoes = new Set<number>();
  const responses = new Map<number, { component: DamageComponent; last: number; manual?: number }>();
  for (const [index, entry] of entries.entries()) {
    const d = entry.component, { cast } = casts[index];
    if (d.reference || d.inactiveVariant) continue;
    if (entry.produce['风'] && d.nativeSkillId === '10700142') markedEchoes.add(cast);
    const prior = responses.get(cast);
    if (d.lumiResponse && d.hits) {
      if (prior) prior.last = index;
      else responses.set(cast, { component: d.lumiResponse, last: index });
    } else if (prior && prior.component.key === d.key) prior.manual ??= index;
  }
  const result: HeroAction[] = [];
  for (const [parent, original] of entries.entries()) {
    const d = original.component;
    const now = clock?.[parent] ?? 0;
    if (wind && now >= windEnd) {
      wind = payable = false;
      whispers = bloom = 0;
      manualBloom = -1;
    }
    if (d.reference) { result.push({ row: original, parent }); continue; }
    const id = d.nativeElementId;
    const response = responses.get(casts[parent].cast);
    if (d.nativeSkillId === '48005602' || d.nativeSkillId === '48005603') {
      const valid = response?.manual === parent;
      result.push({ parent, row: { ...original, consume: {}, produce: {} },
        blocked: valid ? undefined : '需要本次对应的重击或星鸣本体，每次施放只响应一次',
        note: valid ? '露米按本次手填响应结算，不重复触发施放或印记收支。' : undefined });
      continue;
    }
    if (id === 107001285 || d.key === '10700101:4') {
      const valid = parent === manualBloom;
      result.push({ row: original, parent, blocked: valid ? undefined : '需要风息期间累计四次有效命中，不能重复录入绽放' });
      if (valid) payable = true;
      continue;
    }
    if (d.mark?.skillId === '10700101') {
      result.push({ row: original, parent, blocked: payable ? undefined : '本次绽放尚未触发或已经选择过印记' });
      payable = false;
      continue;
    }
    if (!isSummonHit(d) && !d.secondary && !d.markParent) payable = false;
    const basic = id === 107001001 || id === 107001010 || id === 107001009;
    const arrow = id === 107001187 || id === 107001147 || basic || (id === 107001186 && grade >= 2);
    const heavy = id === 107001081;
    const echoHit = d.key.startsWith('10700112:') && d.category === '星鸣技' && !d.mark && !isSummonHit(d);
    let gain = 0;
    const hadWind = wind;
    if (!wind && arrow) {
      whispers += d.hits;
      if (whispers >= 10) { wind = true; windEnd = endsAt(now,15); gain++; }
    }
    if (echoHit && grade >= 1 && !markedEchoes.has(casts[parent].cast)) {
      markedEchoes.add(casts[parent].cast);
      gain++;
    }
    const row = gain && !original.produce['风'] ? { ...original, produce: { ...original.produce, 风: gain } } : original;
    result.push({ row, parent, windGained: !hadWind && wind });
    if (wind && (heavy || id === 107001000)) {
      bloom += d.hits;
      if (bloom >= 4) {
        bloom -= 4;
        // 阈值按达到第4击触发估算。允许中间夹露米响应，已手填绽放则不再补一份。
        let next = parent + 1;
        while (entries[next]?.component.nativeSkillId?.startsWith('48') || entries[next]?.component.name === '露米') next++;
        const follow = entries[next];
        const explicit = follow?.component.nativeElementId === 107001285 || follow?.component.key === '10700101:4';
        if (explicit) manualBloom = next;
        else if (d.bloom) {
          payable = true;
          const hits = follow?.component.mark?.skillId === '10700101' ? follow.hits : original.hits;
          result.push({ row: { component: d.bloom, hits, consume: {}, produce: {} }, parent, derived: '绽放' });
        }
      }
    }
    if (response?.last === parent && response.manual === undefined) {
      result.push({ parent, derived: '露米响应', row: { component: response.component, hits: original.hits, consume: {}, produce: {} },
        note: `本次${heavy ? '重击' : '星鸣'}未手填露米响应，按末组后响应一次、沿用其目标数估算。` });
    }
  }
  return result;
}

export function extraWood(d: DamageComponent): DamageComponent {
  return {
    ...d, key: '10700104:mark:木', name: '光隙透影 · 木印记超限', element: '木', ratio: 40, hits: 1,
    label: '光隙透影 · 40%', requiredMarks: { 木: 1 }, sourceText: '定弦4：星决技消耗风印记后获得1枚木印记，并消耗1枚木印记触发超限。',
    mark: { skillId: '10700104', options: { 木: 1 }, partial: false, perMark: false, choice: false },
  };
}
