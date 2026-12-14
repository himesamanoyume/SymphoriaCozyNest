import type { AxisEntry } from '../../logic/axis';
import type { DamageComponent } from '../../logic/skills';

export const SYMPHORIA = '107001';
export interface HeroAction {
  row: AxisEntry;
  parent: number;
  derived?: '绽放' | '光隙透影';
  windGained?: boolean;
}

/** v1 轴保留玩家手填行为，仅推导正文明确规定的联动。每次模拟使用自己的资源状态。 */
export function symphoriaActions(entries: AxisEntry[], grade: number): HeroAction[] {
  let whispers = 0, wind = false, bloom = 0;
  let echo = false;
  const result: HeroAction[] = [];
  for (const [parent, original] of entries.entries()) {
    const d = original.component;
    const id = d.nativeElementId;
    const basic = id === 107001001 || id === 107001010 || id === 107001009;
    const arrow = id === 107001187 || id === 107001147 || basic || (id === 107001186 && grade >= 2);
    const heavy = id === 107001081;
    const echoHit = d.key.startsWith('10700112:') && d.category === '星鸣技' && !d.mark && !d.nativeSkillId?.startsWith('48');
    if (!echoHit) echo = false;
    let gain = 0;
    const hadWind = wind;
    if (!wind && arrow) {
      whispers += d.hits;
      if (whispers >= 10) { wind = true; gain++; }
    }
    if (echoHit && !echo && grade >= 1) { echo = true; gain++; }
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
        if (!explicit && d.bloom) {
          const hits = follow?.component.mark?.skillId === '10700101' ? follow.hits : original.hits;
          result.push({ row: { component: d.bloom, hits, consume: {}, produce: {} }, parent, derived: '绽放' });
        }
      }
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
