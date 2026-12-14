import type { DamageComponent } from '../../logic/skills';
import type { PetSkill } from '../../logic/team';
import { petSkillText } from '../../logic/petBuild';
import evidence from '../../data/hit-windows.json';

interface TechniqueTrack {
  level: number;
  evidence: string;
  sequence: { stage: number; el: number; hits: number; ratio: number; element: string }[];
}
const tracks: Readonly<Record<string, TechniqueTrack>> = evidence.techniques;

/** 一次特技内的多次命中只放大该段伤害，不能增加施放类增益层数。 */
function periodicHits(line: string): number {
  const interval = /每(?:隔)?([\d.]+)?秒/.exec(line);
  if (!interval) return 1;
  const limit = /最多(\d+)次/.exec(line);
  if (limit) return Number(limit[1]);
  const duration = /持续([\d.]+)秒/.exec(line);
  if (!duration || Number(interval[1]) === 0) return 0;
  const projectiles = /放出(\d+)枚[^，]+，攻击同一敌方，每枚/.exec(line);
  return Math.floor(Number(duration[1]) / Number(interval[1] ?? 1)) * Number(projectiles?.[1] ?? 1);
}

// 按正文逐枚、逐轮的理论全中上限。未明示次数的「至多造成」只保留一个合计伤害事件。
const projectiles: Record<string, number[]> = {
  '50005401': [6], '50005504': [6], '50005601': [9, 9], '50005801': [7],
  '50006701': [6, 1], '50006801': [8, 1], '50011701': [3, 1], '50011801': [6, 1],
  '50007903': [4], '50008003': [4], '50008102': [7], '50009101': [3], '50016801': [3, 1],
  '50013801': [3], '50013901': [6], '50014001': [12], '50022001': [10, 1, 1],
  '50024901': [1, 5], '50051601': [8], '50051701': [8, 1], '50051801': [15, 1],
  '50035401': [3], '50035601': [27, 1, 1], '50081601': [1, 2, 1],
  '50054401': [6], '50060901': [1], '50061001': [3], '50061101': [9], '50075301': [6, 1],
  '50087101': [1, 13, 1], '50089701': [2, 1],
};

export function techniqueParts(skill?: PetSkill): DamageComponent[] {
  if (!skill) return [];
  const parts: DamageComponent[] = [];
  for (const line of petSkillText(skill).split(/[。；\n]/)) {
    if (/^\s*「[^」]+」[：:]/.test(line) || /若已获得「缘聚」/.test(line)) continue;
    // 只结算轴首的一次特技，未经过 40 秒，不能把高热替换段额外加到水属性撞击上。
    if (/当自身处于「高热」状态时.*替换为/.test(line)) continue;
    // 火岩灵、火岩卫的第二个倍率属于另一个护盾反击动作，不是第一次砸地。
    const direct = line.split('且敌方接触护盾时')[0];
    const ticks = periodicHits(direct);
    if (!ticks) continue;
    for (const m of direct.matchAll(/(?:(\d+)次\s*)?(\d+(?:\.\d+)?)\s*%\s*(?:自身)?(攻击力|防御力|生命值上限)的?(?:大范围|范围|直线)?([火风地木冰水雷光暗无])属性伤害/g)) {
      parts.push({
        key: `${skill.id}:technique:${parts.length}`, name: skill.title, label: skill.title,
        basis: m[3] === '攻击力' ? 'ATK' : m[3] === '防御力' ? 'DEF' : 'MAXHP',
        ratio: Number(m[2]), hits: Number(m[1] ?? 1) * ticks * (projectiles[skill.id]?.[parts.length] ?? 1), element: m[4],
        type: 'normal', category: '奇波特技', canCrit: true, sourceText: line,
      });
    }
  }
  const track = tracks[skill.id];
  if (!track || skill.descriptions[0]?.length !== track.level) return parts;
  // 原生段替换合计，不能再乘正文的次数。按相邻元素分组保留命中先后，跨段触发不重新计数。
  return track.sequence.map(({ stage, el, ratio, hits, element }, i) => {
    const text = parts[stage];
    if (!text || text.element !== element || text.basis !== 'ATK') throw Error(`奇波特技正文轨道错位 ${skill.id}/${stage}`);
    return { ...text, key: `${skill.id}:technique:${i}`, ratio, hits, native: true, nativeSkillId: skill.id, nativeElementId: el,
      hitEvidence: track.evidence === 'windows' ? 'windows' : 'contacts',
      sourceText: `${text.sourceText} · ${track.evidence === 'windows' ? '命中' : '接触'}窗口按全中估算，元素 ${el}。`
        + (['50075503', '50021601', '50009801'].includes(skill.id) ? '同帧不同行为暂按依次结算，触发顺序待核。' : '') };
  });
}

/** 按已建模的伤害事件触发，不能给无伤害的特技套用命中类易伤。 */
export const petContactRules = new Set(['5101607', '5101609', '5101643', '520171', '520201', '531019', '533817', '50047001', '50081701',
  '50022001', '50075301', '50060201', '50075503']);

/** 用结算本击之前的命中数，不能把不同阶段的投射物都算成同一状态的来源。 */
export function contactLayers(id: string, contacts: number, segments: readonly DamageComponent[]) {
  if (id === '50075301') return Math.min(contacts, segments[0]?.hits ?? 0); // 璀璨光弹不是星光弹
  if (id === '50022001') return segments[1]?.sourceText.includes('赋予敌方「黑暗星云」') && contacts > segments[0].hits ? 1 : 0;
  return contacts;
}
export function techniqueHits(skill?: PetSkill, sourceId?: string) {
  const parts = techniqueParts(skill);
  const contacts = parts.reduce((sum, part) => sum + part.hits, 0);
  return sourceId ? contactLayers(sourceId, contacts, parts) : contacts;
}
