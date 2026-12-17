import type { DamageComponent } from '../../logic/skills';
import type { PetSkill } from '../../logic/team';
import { petSkillText } from '../../logic/petBuild';
import { petProgram, type PetCastFacts } from './petProgram';
import evidence from '../../data/hit-windows.json';
import { petCondition } from './petConditions';

const starTrait: Record<string, string> = { '50011701': '520180', '50011801': '520173', '50075301': '520181' };

interface TechniqueTrack {
  level: number;
  evidence: string;
  sequence: { stage: number; el: number; hits: number; ratio: number; element: string }[];
}
const tracks: Readonly<Record<string, TechniqueTrack>> = evidence.techniques;

/** 直伤、原生替换、条件攻击各走一次。正文只用作说明，不再在每个候选中正则识别伤害。 */
export function techniqueParts(skill?: PetSkill, facts?: PetCastFacts, traits?: readonly { id: string }[]): DamageComponent[] {
  const program = petProgram(skill);
  if (!skill || !program) return [];
  const lines = petSkillText(skill).split(/[。；\n]/);
  const track = tracks[skill.id];
  const make = (part: Pick<DamageComponent, 'element' | 'basis' | 'hits' | 'ratio'>, key: string, sourceText: string): DamageComponent => ({
    key: `${skill.id}:technique:${key}`, name: skill.title, label: skill.title, ...part,
    type: 'normal', category: '奇波特技', canCrit: true, sourceText,
  });
  const parts: DamageComponent[] = track ? track.sequence.map(({ stage, el, ratio, hits, element }, i) => {
    const origin = program.parts[stage];
    const text = `${lines[origin.line]} · ${track.evidence === 'windows' ? '命中' : '接触'}窗口按全中估算，元素 ${el}。`
      + (['50075503', '50021601', '50009801'].includes(skill.id) ? '同帧不同行为暂按依次结算，触发顺序待核。' : '');
    return { ...make({ basis: origin.basis, ratio, hits, element }, String(i), text), native: true,
      nativeSkillId: skill.id, nativeElementId: el, hitEvidence: track.evidence === 'windows' ? 'windows' : 'contacts' };
  }) : program.parts.map(({ line, ...part }, i) => make(part, String(i), lines[line] ?? ''));
  if (!facts) return parts;
  const star = starTrait[skill.id];
  const shots = star && (!traits || traits.some(t => t.id === star)) && petCondition(star, facts)?.extraShots;
  if (shots && parts[0]) parts[0] = { ...parts[0], hits: parts[0].hits + shots,
    sourceText: `${parts[0].sourceText} · 星光在施放前增加${shots}枚星光弹，不增加末发。` };
  const extra = (key: string, ratio: number, hits: number, note: string) => make({ basis: 'ATK', element: '火', hits, ratio }, key, note);
  if (program.hot && (facts.elapsed ?? 0) >= 40 && parts.length) {
    const last = parts.length - 1;
    parts[last] = { ...parts[last], element: '火', ratio: program.hot, sourceText: '高热：末段撞击替换为火伤。' };
  }
  const count = (n?: number) => n && Number.isSafeInteger(n) && n > 0 && n <= 10000 ? n : 0;
  if (program.rolling && count(facts.rollingContacts)) parts.unshift(extra('roll', program.rolling.ratio,
    count(facts.rollingContacts), `滚动冲锋，按每${program.rolling.interval}秒一次接触。`));
  if (program.counter && count(facts.shieldContacts)) parts.push(extra('counter', program.counter,
    count(facts.shieldContacts), '敌方接触护盾触发反击爆炸。'));
  if (program.fate && facts.fateReady) parts.push(extra('fate', program.fate.ratio, program.fate.hits, '已有缘聚，额外发射灵狐火焰。'));
  if (program.follow && facts.followReady) parts.push(extra('follow', program.follow, 1, '已有糖葫芦，追加一次同伴撞击。'));
  return parts;
}

/** 按已建模的伤害事件触发，不能给无伤害的特技套用命中类易伤。 */
export const petContactRules = new Set(['5101607', '5101609', '5101643', '520171', '520201', '531019', '533817', '50047001', '50081701',
  '50022001', '50075301', '50060201', '50075503', '50063901']);

/** 用结算本击之前的命中数，不能把不同阶段的投射物都算成同一状态的来源。 */
export function contactLayers(id: string, contacts: number, segments: readonly DamageComponent[]) {
  if (id === '50075301') return Math.min(contacts, segments[0]?.hits ?? 0);
  if (id === '50022001') return segments.length > 1 && contacts > segments[0].hits ? 1 : 0;
  return contacts;
}
export function techniqueHits(skill?: PetSkill, sourceId?: string, facts?: PetCastFacts, traits?: readonly { id: string }[]) {
  const parts = techniqueParts(skill, facts, traits);
  const contacts = parts.reduce((sum, part) => sum + part.hits, 0);
  if (sourceId === '5101607') return contacts + (facts?.normalHits ?? 0);
  return sourceId ? contactLayers(sourceId, contacts, parts) : contacts;
}
