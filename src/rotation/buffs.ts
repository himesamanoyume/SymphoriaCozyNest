import { compileAxisEffects, type EffectProgram } from '../combat/rules/axisEffects';
import { mainSkillProgram } from '../combat/rules/mainSkills';
import { willProgram } from '../combat/rules/will';
import { conditionScope } from '../logic/conditions';
import { parseBreakBonus, parseTeamMods, parseVulnerability } from '../combat/legacyPreview';
import { fateTraits, isWindField, windFieldWindows, petDuration, petEffectAt, petStopEffects } from '../logic/petEffects';
import { windFreedomMs } from '../combat/rules/petConditions';
import {supportBuffFrame} from './contacts';
import { petContactRules } from '../combat/rules/petHits';
import { forest, petEventFrames, vineElement } from '../data/combatRules';
import { petCombatTriggers, petDamageTrigger } from './petCombat';
import { hasTargetSet, targetSet } from '../combat/rules/equipment';
import type { HeroData, HeroSkillsMap, LoadoutData } from '../logic/loadout';
import { PROFESSION_NAMES, selectedSkillLevel } from '../logic/loadout';
import { soulProfessionMatches } from '../logic/soulessence';
import { valuesFor } from '../combat/rules/values';
import type { StatsResult } from '../logic/stats';
import type { ParsedSkill } from '../logic/skills';
import type { TeamMods } from '../logic/damage';
import { elementsFromTags, parseBuffText, parseSelfBuffText, petTeamBuffs, type PetSkillsMap, type TeamBuff } from '../logic/team';
import type { HeroSkillSelections, TeamMemberState } from '../combat/contracts';
import { defaultPetBuild, type PetBuild, type PetBuildData } from '../logic/petBuild';
import { petOutputPanel } from '../logic/petOutput';
import { bondBundle, teamBonds } from '../combat/engine/petBond';
import { favorabilityOf, type Favorability } from '../combat/rules/favorability';
import { heroDamageElements } from '../logic/team';
import type {
  RotationActorBuild, RotationBuffDef, RotationBuffSetup, RotationBuffTrigger, RotationTriggeredBuff,
} from './types';

const ACTION_WORDS: readonly [RegExp, string][] = [
  [/星结合击/g, '星结合击'], [/星鸣技/g, '星鸣技'], [/星决技/g, '星决技'], [/星携技/g, '星携技'],
  [/特殊重击/g, '重击'], [/强化重击/g, '重击'], [/派生重击/g, '重击'], [/强化普攻/g, '普攻'],
  [/重击/g, '重击'], [/普攻/g, '普攻'],
];
const ALLOWED_ACTIONS = new Set(['普攻', '重击', '闪击', '跃击', '星鸣技', '星决技', '星携技', '星结合击']);

function hashText(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function actionsInText(text: string): string[] {
  const out: string[] = [];
  for (const [pattern, action] of ACTION_WORDS) {
    if (pattern.test(text) && !out.includes(action)) out.push(action);
    pattern.lastIndex = 0;
  }
  return out.filter(action => ALLOWED_ACTIONS.has(action));
}

function durationMsFromText(text: string): number | undefined {
  const match = /持续\s*(\d+(?:\.\d+)?)\s*秒/.exec(text);
  if (!match) return undefined;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : undefined;
}

function maxStacksFromText(text: string): number | undefined {
  const match = /(?:至多|最多)?可?叠(?:加)?\s*(\d+)\s*层/.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]);
  return Number.isInteger(value) && value > 0 ? Math.min(20, value) : undefined;
}



function hasMods(mods: TeamMods): boolean {
  return Object.values(mods).some(value => typeof value === 'number' ? value !== 0 : !!value && Object.values(value).some(v => v !== 0));
}

function enemyModsFromText(text: string): TeamMods {
  const mods: TeamMods = {};
  const breakBonus = parseBreakBonus(text, 1);
  if (breakBonus.damage) mods.breakDamage = breakBonus.damage;
  if (breakBonus.nonOverload) mods.breakNonOverload = breakBonus.nonOverload;
  const defense = /降低(?:敌方|目标|敌人)防御力\s*([\d.]+)\s*%/.exec(text)?.[1]
    ?? /(?:使|令)(?:敌方|目标|敌人)[^。；\n]{0,18}防御力降低\s*([\d.]+)\s*%/.exec(text)?.[1];
  if (defense && Number(defense) > 0) mods.defenseReduction = Number(defense);
  if (/(?:敌方|目标|敌人)[^。；\n]{0,12}受到|使被命中的敌方/.test(text)) {
    const elements: Record<string, number> = {};
    for (const match of text.matchAll(/([火风地木冰水雷光暗])属性(?:与|和|、)?(?:([火风地木冰水雷光暗])属性)?伤害提高\s*([\d.]+)\s*%/g)) {
      const value = Number(match[3]);
      if (!Number.isFinite(value) || value <= 0) continue;
      for (const element of [match[1], match[2]].filter(Boolean) as string[]) {
        elements[element] = (elements[element] ?? 0) + value;
      }
    }
    if (Object.keys(elements).length) {
      mods.vulnerabilityElement = elements;
    } else {
      const vulnerability = parseVulnerability(text, 1);
      if (vulnerability) mods.vulnerability = vulnerability;
    }
  }
  return mods;
}

function triggerFromText(text: string, fallbackKind?: string): RotationBuffTrigger[] {
  const head = conditionScope(text) || text;
  const triggers: RotationBuffTrigger[] = [];
  const actions = actionsInText(head);
  const spend = /消耗[^。；\n]{0,18}印记/.test(head);
  const gain = /(?:获得|赋予|添加)[^。；\n]{0,12}印记/.test(head);
  const overload = /造成(?:一次)?(?:[火风地木冰水雷光暗]属性)?超限伤害|超限伤害时/.test(head);
  const kinds = actions.length ? actions : [fallbackKind];
  if (spend || gain) {
    const elements = [...new Set([...head.matchAll(/([火风地木冰水雷光暗])印记/g)].map(match => match[1]))];
    for (const action of kinds) for (const element of elements.length ? elements : [undefined]) {
      triggers.push({ on: spend ? 'spend' : 'gain', action, element });
    }
  } else if (overload || /命中|攻击敌方|造成伤害/.test(head)) {
    for (const action of kinds) triggers.push({ on: 'hit', action, ...(overload ? { damageType: 'overload' } : {}) });
  } else if (/入场时/.test(head)) triggers.push({ on: 'enter' });
  else if (/(?:施放|释放|使用|进行|触发|每次)/.test(head)) {
    for (const action of kinds) if (action) triggers.push({ on: 'cast', action });
  }
  if (!triggers.length && fallbackKind && ALLOWED_ACTIONS.has(fallbackKind)) {
    triggers.push({ on: /命中/.test(text) ? 'hit' : 'cast', action: fallbackKind });
  }
  const seen = new Set<string>();
  return triggers.filter(trigger => {
    const key = `${trigger.on}:${trigger.action ?? ''}:${trigger.skillId ?? ''}:${trigger.element ?? ''}:${trigger.damageType ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function triggerKey(triggers: RotationBuffTrigger[]): string {
  return triggers.map(trigger => `${trigger.on}:${trigger.action ?? ''}:${trigger.skillId ?? ''}:${trigger.element ?? ''}:${trigger.damageType ?? ''}`).sort().join('|');
}

function activeKind(kind: string | undefined): string | undefined {
  if (!kind) return undefined;
  if (kind === '闪击' || kind === '跃击' || kind === '星鸣技' || kind === '星决技' || kind === '星携技' || kind === '普攻' || kind === '重击' || kind === '星结合击') return kind;
  return undefined;
}

interface TextBuffOptions {
  owner: number;
  hero: HeroData;
  member: TeamMemberState;
  heroSkillsData: HeroSkillsMap[string] | undefined;
  levels: Readonly<Record<string, number>> | undefined;
  elements: string[];
  grade: number;
}

function extractTextSource(
  options: TextBuffOptions, sourceId: string, title: string, kind: string | undefined, text: string,
  statics: RotationBuffDef[], triggers: RotationTriggeredBuff[],
  sourceFallbackTriggers?: RotationBuffTrigger[],
): void {
  if (!text.trim()) return;
  const sentences = text.split(/[\n。；]/).map(part => part.trim()).filter(Boolean);
  const isActive = ALLOWED_ACTIONS.has(kind ?? '');
  const fallbackKind = isActive ? activeKind(kind) : undefined;
  const ownTriggers = sentences.flatMap(sentence => triggerFromText(sentence, fallbackKind));
  const unique = new Map(ownTriggers.map(trigger => [triggerKey([trigger]), trigger]));
  const sourceTriggers = sourceFallbackTriggers ?? (unique.size === 1 ? [...unique.values()] : []);
  const opts = { elements: options.elements, isPartner: true, isMain: true };
  for (const sentence of sentences) {
    if (sentence.includes('趁胜追击')) continue;
    if (/^【(?:星鸣技|星决技|星携技|星结合击|重击|普攻|闪击)】/.test(sentence) && sentence.length < 10) continue;
    const parsedTriggers = triggerFromText(sentence, fallbackKind);
    const triggersForSentence = parsedTriggers.length ? parsedTriggers : sourceTriggers;
    const selfParsed = /自身|携带者/.test(sentence) ? parseSelfBuffText(sentence, {}) : undefined;
    const inheritanceOnly = /切换主控|主控角色时/.test(sentence) && !/全队|友方全体|队伍|全体/.test(sentence);
    const explicitTeam = !inheritanceOnly && /全队|友方|队伍|全体|主控/.test(sentence);
    const teamParsed = explicitTeam ? parseBuffText(sentence, opts, {}) : { attributes: {} };
    const teamMods = explicitTeam ? parseTeamMods(sentence, opts, {}) : {};
    const enemyMods = enemyModsFromText(sentence);
    const selfAttrs = selfParsed?.attributes ?? {};
    const teamAttrs = teamParsed.attributes;
    const hasSelf = Object.keys(selfAttrs).length > 0 || (selfParsed?.mods && hasMods(selfParsed.mods));
    const hasTeam = Object.keys(teamAttrs).length > 0 || hasMods(teamMods);
    const hasEnemy = hasMods(enemyMods);
    if (!hasSelf && !hasTeam && !hasEnemy) continue;
    const durationMs = durationMsFromText(sentence);
    const maxStacks = maxStacksFromText(sentence);
    const stackMode = maxStacks && maxStacks > 1 ? 'add' as const : 'refresh' as const;
    const baseId = `${sourceId}:${hashText(sentence)}`;
    const pushDef = (suffix: string, scope: RotationBuffDef['scope'], attributes: Record<string, number> | undefined, mods: TeamMods | undefined) => {
      const attrs = attributes && Object.keys(attributes).length ? attributes : undefined;
      const cleanMods = mods && hasMods(mods) ? mods : undefined;
      if (!attrs && !cleanMods) return;
      const def: RotationBuffDef = {
        id: `${baseId}:${suffix}`, owner: options.owner, name: `${options.hero.name} · ${title}`,
        detail: sentence, scope, ...(attrs ? { attributes: attrs } : {}), ...(cleanMods ? { mods: cleanMods } : {}),
        ...(durationMs ? { durationMs } : {}), maxStacks: maxStacks ?? 1, stackMode,
      };
      if (/^进入战斗后/.test(conditionScope(sentence) || sentence)) statics.push(def);
      else for (const trigger of triggersForSentence) triggers.push({ trigger, buff: def });
    };
    const teamScope: RotationBuffDef['scope'] = /主控/.test(sentence) && !/全队|友方全体|队伍|全体/.test(sentence) ? 'leader' : 'party';
    if (hasTeam) pushDef('team', teamScope, teamAttrs, teamMods);
    if (hasSelf) pushDef('self', 'self', selfAttrs, selfParsed?.mods);
    if (hasEnemy) pushDef('enemy', 'enemy', undefined, enemyMods);
  }
}

/** 从角色技能与定弦正文提取排轴可用的自身/全队/敌方增益。 */
export function extractRotationTextBuffs(options: TextBuffOptions): Pick<RotationBuffSetup, 'static' | 'triggers'> {
  const statics: RotationBuffDef[] = [];
  const triggers: RotationTriggeredBuff[] = [];
  const heroData = options.heroSkillsData;
  if (!heroData) return { static: statics, triggers };
  const activeDescriptions = new Set(heroData.skills
    .filter(skill => !/^被动技能/.test(skill.title))
    .map(skill => selectedSkillLevel(skill, options.levels)?.description ?? ''));
  for (const skill of heroData.skills) {
    if (!skill.id) continue;
    if (options.hero.id === '107001' && skill.id === '10700161') continue;
    if (/^被动技能/.test(skill.title) && activeDescriptions.has(selectedSkillLevel(skill, options.levels)?.description ?? '')) continue;
    const rec = selectedSkillLevel(skill, options.levels);
    if (!rec?.description) continue;
    const kind = /^被动技能/.test(skill.title) ? undefined : activeKind(skill.kind);
    extractTextSource(options, `skill:${skill.id}`, skill.title, kind, rec.description, statics, triggers);
  }
  if (options.hero.id !== '107001') {
    for (const grade of options.hero.grades) {
      if (grade.grade > options.grade || !grade.description) continue;
      extractTextSource(options, `grade:${options.hero.id}:${grade.grade}`, `定弦 ${grade.grade} · ${grade.name}`, undefined, grade.description, statics, triggers);
    }
  }
  return { static: statics, triggers };
}

function petBuffDuration(buff: TeamBuff, attribute?: string): number | undefined {
  const direct = petDuration(buff.id, attribute);
  if (direct !== undefined) return direct > 0 ? direct * 1000 : undefined;
  return durationMsFromText(buff.text);
}

function petScope(buff: TeamBuff, enemy: boolean): RotationBuffDef['scope'] {
  if (enemy) return 'enemy';
  return /主控/.test(buff.text) && !/全队|友方全体|全体|队伍/.test(buff.text) ? 'leader' : 'party';
}

function teamBuffToDefs(owner: number, petName: string, petSkillId: string | undefined, buff: TeamBuff, technique: boolean, castOnly: boolean): { static: RotationBuffDef[]; triggers: RotationTriggeredBuff[] } {
  const statics: RotationBuffDef[] = [];
  const triggers: RotationTriggeredBuff[] = [];
  const baseName = `${petName} · ${buff.title}`;
  const onContact = petContactRules.has(buff.id);
  const onCast = petStopEffects(buff.id).length>0 || ['5101312','5101322','5101405','5101601'].includes(buff.id) || fateTraits.includes(buff.id);
  const baseTrigger: RotationBuffTrigger | undefined = buff.id === '5101307' ? { on: 'gain', element: '木', partyEvent: true }
    : technique && ['50093201','50093301'].includes(buff.id) ? {on:'petStart',skillId:petSkillId}
    : onContact && petSkillId ? petDamageTrigger(buff.id,petSkillId)
    : !technique && onCast && petSkillId ? { on:'petEnd',skillId:petSkillId }
    : technique && petSkillId ? { on: castOnly&&supportBuffFrame[buff.id]?'petEffect':castOnly||buff.id==='50076601' ? 'petCast' : petEventFrames[buff.id]?.buff ? 'petEffect' : 'hit', skillId: petSkillId } : undefined;
  const push = (suffix: string, scope: RotationBuffDef['scope'], def: Omit<RotationBuffDef, 'id' | 'owner' | 'name' | 'scope'> & { durationMs?: number }) => {
    // 同一招的队伍加攻来自自身轨道，目标减抗仍由接触派发。
    const trigger:RotationBuffTrigger|undefined=technique && suffix!=='mods' && petEventFrames[buff.id]?.buff
      ? {on:'petEffect',skillId:petSkillId} : baseTrigger;
    const id = `pet:${owner}:${buff.id}:${buff.group}:${suffix}`;
    const full: RotationBuffDef = { id, owner, name: baseName, scope, ...def };
    if(buff.id==='536017')full.beginsMs=windFreedomMs;
    if (technique && vineElement(buff.id) && full.durationMs) {
      // 静止区域按生成即接触，攻击力提升由随后独立的自身注入启动。
      full.beginsMs=Math.round((forest.buff-forest.spawn)*1000/forest.fps);
      full.durationMs+=full.beginsMs;
    }
    const rules = petEffectAt(buff.id,1)?.effects ?? [];
    const rule = rules.find(r => r.target.scope !== 'self' && (suffix === 'mods' ? r.kind !== 'attribute' : r.kind === 'attribute' && r.attribute === suffix));
    if ((onContact || !technique && onCast) && rule?.maxStacks && rule.maxStacks > 1) {
      full.maxStacks = rule.maxStacks;
      full.stackMode = buff.id==='5101313'?'independent':'add';
    }
    if (isWindField(buff.id) && suffix==='53') {
      for (const {begins,seconds,count} of windFieldWindows) triggers.push({trigger:{on:'petCast',skillId:petSkillId},
        buff:{...full,id:`${id}:${begins}`,beginsMs:begins*1000,durationMs:seconds*1000,windowStacks:count,stackMode:'refresh'}});
      return;
    }
    if (fateTraits.includes(buff.id)) {
      full.fullAttributes = {52:500};
      // 事件 5 仅接受普通技能或合击。特技本身在独立注入帧授予三层。
      triggers.push({trigger:{on:'petJointStart'},buff:full});
      triggers.push({trigger:{on:'petEffect',skillId:petSkillId},buff:{...full,perEvent:3}});
      return;
    }
    const stage = buff.id === '50075301' || buff.id==='50060201' ? 0 : buff.id === '50022001' && suffix === 'mods' ? 1 : undefined;
    // 同段后续攻击可能只有伤害。放电前冲三个重叠框按一次接触估算，155帧对应第七击。
    const contacts=({50018001:[1,2,3,4,5,6],50018101:[1,2,3,4,5,6,7],50016801:[1,2,3,4],50063901:[1,2,3,6],50024701:[1],50024901:[7],
      50021301:[1],50081701:[1]} as Record<string,number[]>)[buff.id];
    if (trigger) triggers.push({ trigger: { ...trigger, directOnly:trigger.on==='hit',
      ...(contacts && suffix==='mods'?{contacts}:{}),
      ...(buff.id==='50024901'?{petStage:0}:{}),
      ...(buff.id==='50018101'&&suffix!=='mods'?{firstContact:true}:{}),
      firstRound:['50060201','50081901','50082001'].includes(buff.id),
      lastDirect: technique && trigger.on==='hit' && (!onContact || (buff.id==='50022001' && suffix!=='mods')),
      ...(stage !== undefined ? { petStage:stage, stageEnd:buff.id === '50022001' } : {}) }, buff: full });
    else statics.push(full);
  };
  for (const [attribute, value] of Object.entries(buff.attributes)) {
    if (!value) continue;
    const durationMs = petBuffDuration(buff, attribute);
    push(attribute, petScope(buff, false), { attributes: { [attribute]: value }, detail: buff.text, ...(durationMs ? { durationMs } : {}), maxStacks: 1, stackMode: 'strongest', group: `${buff.group}:${attribute}` });
  }
  const mods:TeamMods={};
  if(buff.vulnerability) {
    const {all,elements,mitigationReduction,resistanceReduction}=buff.vulnerability;
    if(all)mods.vulnerability=all;
    if(Object.keys(elements).length)mods.vulnerabilityElement=elements;
    if(mitigationReduction)mods.mitigationReduction=mitigationReduction;
    if(resistanceReduction)mods.resistanceReduction=resistanceReduction;
  }
  if (buff.defenseReduction) mods.defenseReduction = buff.defenseReduction;
  if (buff.flatDefenseReduction) mods.flatDefenseReduction = buff.flatDefenseReduction;
  if (buff.overloadElement && Object.keys(buff.overloadElement).length) mods.overloadElement = { ...buff.overloadElement };
  if (hasMods(mods)) {
    const durationMs = petBuffDuration(buff);
    const enemy = !!(buff.vulnerability || buff.defenseReduction || buff.flatDefenseReduction);
    push('mods', petScope(buff, enemy), { mods, detail: buff.text, ...(durationMs ? { durationMs } : {}), maxStacks: 1, stackMode: 'strongest', group: buff.group });
  }
  return { static: statics, triggers };
}

export function buildRotationPetBuffs(
  owner: number, member: TeamMemberState, petMap: PetSkillsMap, petBuildData: PetBuildData | null,
  teamElements: string[], inherited?: Readonly<Record<string, number>>, parsed?: ParsedSkill, recipient = owner,
): { static: RotationBuffDef[]; triggers: RotationTriggeredBuff[] } {
  if (!member.pet || !petBuildData || !petMap[member.pet]) return { static: [], triggers: [] };
  const pet = petMap[member.pet];
  const profile = petBuildData.pets[member.pet];
  if (!profile) return { static: [], triggers: [] };
  const build = member.petBuild ?? defaultPetBuild(profile);
  const technique = pet.skills.find(skill => String(skill.category) === '特技');
  const buffs = petTeamBuffs(pet, { elements: teamElements, isPartner: owner === recipient, isMain: true },
    { data: petBuildData, profile, build, inherited, technique: parsed, eventAxis: true }, { broken: false });
  const statics: RotationBuffDef[] = [];
  const triggers: RotationTriggeredBuff[] = [];
  for (const buff of buffs) {
    const isTechnique = !!technique && (buff.id === technique.id || buff.title === technique.title);
    const converted = teamBuffToDefs(owner, pet.name, technique?.id, buff, isTechnique, !!parsed?.damage[0]?.castOnly);
    // 缘聚的两套独立注入在首击前完成。奇波列表只生成一份，不能按队伍人数重复加层。
    if(recipient===owner&&fateTraits.includes(buff.id))for(const {trigger,buff:def} of converted.triggers){
      triggers.push({trigger,buff:{...def,id:`${def.id}:pets`,scope:'pets'}});
    }
    const restrict = (def: RotationBuffDef) => {
      if (def.scope === 'enemy') return recipient === owner;
      def.recipient = recipient;
      def.id += `:to:${recipient}`;
      return true;
    };
    statics.push(...converted.static.filter(restrict));
    triggers.push(...converted.triggers.filter(item => restrict(item.buff)));
  }
  return { static: statics, triggers };
}

export interface RotationBuffBuildInput {
  owner: number;
  hero: HeroData;
  member: TeamMemberState;
  heroSkills: HeroSkillsMap;
  levels: HeroSkillSelections[string] | undefined;
  grade: number;
  stats: StatsResult;
  team: TeamMemberState[];
  data: LoadoutData;
  petMap: PetSkillsMap;
  petBuildData: PetBuildData | null;
  soulData: Parameters<typeof teamBonds>[0]['soulData'];
  favorability?: Favorability;
  bonds: ReturnType<typeof teamBonds>;
  petInherited?: Readonly<Record<string, number>>;
  technique?: ParsedSkill;
}

export function buildRotationActorBuffs(input: RotationBuffBuildInput): RotationBuffSetup {
  const { owner, hero, member, stats, heroSkills, levels, grade, team, petMap, petBuildData } = input;
  const heroData = heroSkills[hero.id];
  const elements = [...new Set(team.flatMap(item => item.heroId ? [...heroDamageElements(heroSkills[item.heroId])] : []))];
  if (!elements.length) elements.push(...heroDamageElements(heroData));
  // 已编译的技能完全交给事件规则，不能再从正文重复发放。
  const misha = hero.id === '107002';
  const coffin = hero.id === '101014';
  const legacyText = hero.id==='107001' || hero.id==='199002';
  const text = legacyText ? extractRotationTextBuffs({owner, hero, member, heroSkillsData:heroData, levels, elements, grade}) : {};
  const staticBuffs: RotationBuffDef[] = text.static ?? [];
  const triggers = text.triggers ?? [];
  const stagger = (id:string,name:string,percent:number,seconds:number,trigger:RotationBuffTrigger,maxStacks=1) => {
    triggers.push({trigger:{...trigger,on:'hit',directOnly:true,source:'hero'},buff:{id:`stagger:${id}`,owner,name,scope:'enemy',
      stagger:{percent},durationMs:seconds*1000,maxStacks}});
  };
  if (hasTargetSet(input.data,member)) for (const action of ['星鸣技','重击']) {
    stagger(targetSet,'隙间锐影',valuesFor(targetSet,4)[0]/100,30,{on:'hit',action,damageType:'normal'});
  }
  if (hero.id==='107003') stagger('10700361','阿比 · 重击',30,24,{on:'hit',action:'重击',damageType:'normal'});
  if (hero.id==='112001' && grade>=4) stagger('112001:4','姬瑟贝露 · 四定弦',6,24,{on:'hit',damageType:'overload'},3);

  if (member.pet && petMap[member.pet] && petBuildData) {
    const profile = petBuildData.pets[member.pet];
    if (profile) {
      const build = member.petBuild ?? defaultPetBuild(profile);
      const petInherited = input.petInherited ?? input.bonds[owner]?.pet;
      const petPanel = safePetPanel(petBuildData, member.pet, build, petInherited);
      if (petPanel) {
        const technique = petMap[member.pet].skills.find(s=>s.category==='特技');
        if (technique) triggers.push(...petCombatTriggers(owner,technique.id,profile.traits,petPanel.factors));
        team.forEach((target, recipient) => {
          if (!target.heroId) return;
          const targetElements = elementsFromTags(heroSkills[target.heroId]?.tags);
          const petBuffs = buildRotationPetBuffs(owner, member, petMap, petBuildData, targetElements, petInherited, input.technique, recipient);
          staticBuffs.push(...petBuffs.static);
          triggers.push(...petBuffs.triggers);
        });
      }
    }
  }

  // 同组不同来源必须保留各自的有效期，在每击结算时再择强。
  const dedupStatic = [...new Map(staticBuffs.map(def => [def.id, def])).values()];
  const program = safeProgram(stats);
  if (!legacyText) {
    const skills = mainSkillProgram(hero, member.level, grade, heroData?.skills ?? [], levels,stats.formulaBase);
    if (hero.id==='102001') {
      const will=willProgram({grade});
      skills.triggers.push(...will.triggers);
      skills.bonuses.push(...will.bonuses);
    }
    // 法阵的强度按每次检测的主控保存，不能沿用单人计时轴的整段窗口。
    program.triggers.push(...skills.triggers.filter(t=>t.on.kind!=='mapleField'));
    for (const bonus of skills.bonuses) {
      if (bonus.breakNonOverload) continue; // 趁胜追击由目标统一累计，不按角色分别加算。
      const key=bonus.source.id, attrs=bonus.attributes;
      if (key==='19900813' && attrs?.['1229']) continue;
      // 连击的固定攻击由实际持有者和枫糖常驻面板决定，星鸣不续期。
      if (key==='19900861' && attrs?.['2001']) continue;
      if (key==='19900112' && bonus.allElement) {
        // 星鸣只给本人；六定弦星决另开队友窗口。本人共用原状态以免重叠时重复加算。
        program.bonuses.push(bonus);
        if (grade>=6) team.forEach((member,recipient)=>{
          if (!member.heroId || recipient===owner) return;
          triggers.push({trigger:{on:'cast',action:'星决技',skillId:'19900113'},buff:{
            id:`traveler:${owner}:${recipient}`,owner,recipient,scope:'party',name:'星临者 · 星临时刻',
            durationMs:24000,mods:{allElement:bonus.allElement},
          }});
        });
        continue;
      }
      const shared=misha || coffin || ['108002','112002','199001','102001'].includes(hero.id) && !bonus.only
        || key==='10100313' || key==='10100361' || key==='10100761' || key==='10100712' || key==='10100713' && !attrs?.['1001']
        || key==='10700313' && attrs?.['21:301'] || key==='10800361' || key==='10800313'
        || key==='108005:protected' || key==='11100161' && attrs?.['8'] || key==='11200101' || key==='11200113'
        || key==='19900361' && attrs?.['1001'] || hero.id==='199008';
      const source={ ...bonus.source, label: bonus.source.label.replace(/^主控 · /, '') };
      if (attrs && bonus.defenseReduction) {
        // 佩佩星鸣命中后，自身加攻随人，减防留在原目标。
        program.bonuses.push({source,status:bonus.status,attributes:attrs},{source,status:bonus.status,defenseReduction:bonus.defenseReduction});
        continue;
      }
      program.bonuses.push({ ...bonus, source,
        recipient:bonus.recipient??(shared?'party':undefined) });
    }
  }
  const soul = member.soul && input.soulData?.items[member.soul.id];
  const id = soul && soulProfessionMatches(soul, PROFESSION_NAMES[hero.profession]) ? soul.skill?.id : undefined;
  if (id==='1900760' && member.soul && soul) {
    const buff:RotationBuffDef={id:`petSoul:${owner}:${id}`,owner,scope:'pet',name:soul.name,
      attributes:{52:valuesFor(id,member.soul.star)[0]},durationMs:8000,stackMode:'refresh'};
    triggers.push({trigger:{on:'cast',action:'星鸣技'},buff},{trigger:{on:'petCast'},buff});
  }
  const energySoul: RotationBuffSetup['energySoul'] = member.soul && (id === '1901020' || id === '1901150')
    ? { id, amount: valuesFor(id, member.soul.star)[0] } : undefined;
  const signature = JSON.stringify([
    owner, hero.id, member.level, member.grade, member.equipment, member.soul,
    stats.totals, stats.selfMods, stats.axisSources, program?.bonuses ?? [], program?.triggers?.length ?? 0,
    dedupStatic.map(def => [def.id, def.attributes, def.mods, def.durationMs]),
    triggers.map(item => [item.trigger, item.buff.id, item.buff.attributes, item.buff.mods, item.buff.durationMs]),
  ]);
  return { stats, energySoul, ...(program ? { program } : {}), static: dedupStatic, triggers, signature };
}

function safeProgram(stats: StatsResult): EffectProgram {
  return compileAxisEffects(stats.axisSources);
}

function safePetPanel(data: PetBuildData, id: string, build: PetBuild, inherited?: Readonly<Record<string, number>>) {
  try { return petOutputPanel(data, id, build, inherited); } catch { return null; }
}

/** 页面构建完整队伍面板：补上装备/灵子/定弦静态属性、好感、奇波牵绊与队友增益。 */
export function buildRotationTeamBuilds(args: {
  owner: number; hero: HeroData; member: TeamMemberState; heroSkills: HeroSkillsMap; levels: HeroSkillSelections[string] | undefined;
  grade: number; stats: StatsResult; team: TeamMemberState[]; data: LoadoutData; petMap: PetSkillsMap;
  petBuildData: PetBuildData | null; soulData: Parameters<typeof teamBonds>[0]['soulData'];
  favorability?: Favorability; bonds: ReturnType<typeof teamBonds>; petInherited?: Readonly<Record<string, number>>;
}): RotationActorBuild['buffs'] {
  return buildRotationActorBuffs(args);
}

export interface RotationTeamBondsInput {
  data: LoadoutData;
  heroSkills: HeroSkillsMap;
  petMap: PetSkillsMap;
  petBuildData: PetBuildData | null;
  soulData: Parameters<typeof teamBonds>[0]['soulData'];
  favorability?: Favorability;
}

export function rotationTeamBonds(input: RotationTeamBondsInput, team: TeamMemberState[]) {
  return teamBonds({
    data: input.data, heroSkills: input.heroSkills, petMap: input.petMap,
    petBuildData: input.petBuildData ?? undefined, soulData: input.soulData,
    favorability: input.favorability, preparation: {},
  }, team);
}

export function rotationBondBundle(bond: NonNullable<ReturnType<typeof rotationTeamBonds>[number]>) {
  return bondBundle(bond);
}

export function rotationFavorability(hero: HeroData, favorability?: Favorability) {
  return favorabilityOf(hero, favorability);
}
