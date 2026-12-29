import { selectedSkillLevel, type HeroData } from '../../logic/loadout';
import type { EffectProgram, Bonus } from './axisEffects';
import type { Query, Trigger } from '../engine/events';
import { coffinBonus, scaleSupport, thornReduction, travelerResistance } from './support';
import { shieldBenefits } from './katalu';
import { mapleArea, mapleAreaSeconds, mapleAttackBonus } from './maple';
import { pursuitActions } from './pursuit';
import { addBrand,addBreakReward } from './transferWindows';
import { misaResistance,propertyBp } from '../../data/combatRules';

interface Skill {
  id?: string;
  title: string;
  levels: { level: number; description: string }[];
}

interface MainRuleInput {
  panel?:Record<string,number>;
  id: string;
  hero: HeroData;
  level: number;
  grade: number;
  row: Skill['levels'][number];
  source: Bonus['source'];
  program: EffectProgram;
  pct: (pattern: RegExp) => number;
  cast: Query;
  hit: Query;
  spend: Query;
  grant: (on: Query | Query[], bonus: Omit<Bonus, 'source' | 'status'>, seconds?: number, max?: number,
    amount?: number | 'event', when?: Trigger['when'], limit?: Trigger['limit']) => string;
}

type MainRule = (input: MainRuleInput) => void;
/** 角色技能只注册自身条款；通用的付款、追击或受益者规则另行组合。 */
const rules: Readonly<Record<string, MainRule>> = {
  '10400161': ({ hero, grade, program }) => {
    for (const [rank, target, attributes] of [[1, 'gained', { 7: 500 }], [4, 'spent', { 60: 800 }]] as const) {
      if (grade < rank) continue;
      const def = hero.grades.find(g => g.grade === rank)!;
      const status = `grade:${hero.id}:${rank}`;
      program.bonuses.push({ source: { id: status, level: rank, label: `主控 · ${hero.name} · ${def.name}`, text: def.description }, status, attributes });
      program.triggers.push({ id: status, on: { kind: 'hellfire', actor: 'main', target },
        actions: [{ grant: { id: status, mode: 'add', seconds: 15, max: 6 }, amount: 'event' }] });
    }
  },
  '10100313': ({ grade, program, cast, hit, grant }) => {
    grant(cast, { attributes: { 1229: 2400 } }, 15);
    const status = grant(cast, { attributes: { 1229: 800 } }, 24, 2, 2);
    const gains: Query[] = [{ kind: 'detonate' }, { kind: 'cast', skill: '10100322', action: '精准防御' }];
    if (grade >= 4) gains.push({ kind: 'cast', skill: '10100312', action: '星鸣技' });
    for (const [i, event] of gains.entries()) program.triggers.push({ id: `101003:glow:${i}`, on: { actor: 'main', ...event },
      actions: [{ grant: { id: status, max: 2, seconds: 24, mode: 'add' }, amount: 1 }] });
    if (grade >= 6) {
      const firework = grant({ kind: 'hit', skill: '10100312', action: '星鸣技', damageType: 'normal' }, {}, 10);
      grant(hit, { attributes: { 52: 1600 } }, 24, 1, 1, { status: firework, atLeast: 1 });
    }
  },
  '10100361': ({ grade, grant }) => {
    grant({ kind: 'detonate' }, { attributes: { 52: 1000 } }, 24);
    if (grade >= 1) grant({ kind: 'detonate' }, { resistanceReduction: { 火: 12 } }, 24);
  },
  '10100761': ({ grade, grant }) => {
    // 连珠拳按进入第四段计算，四定弦地火减抗才是逐击。
    grant({ kind: 'fourthBasic' }, { attributes: { '21:301': 600 } }, 24, 3, grade >= 1 ? 2 : 1, undefined, { oncePer: 'cast' });
    if (grade >= 4) grant({ kind: 'fourthBasic' }, { resistanceReduction: { 地: 2, 火: 2 } }, 24, 8);
  },
  '10100712': ({ grade, grant }) => {
    if(grade>=2)grant({kind:'enhancedEcho'}, {attributes:{52:800,54:800}},24);
    grant({kind:'skillEffect',skill:'10100712'}, {attributes:{52:1000,54:1000}},24);
  },
  '10100713': ({ id, grade, hit, grant }) => {
    grant(hit, { attributes: { 52: 2000, 54: 2000 } }, 24);
    if (grade >= 6) grant({ kind: 'finishHit', skill: id }, { attributes: { 1001: 1500 } }, 24);
  },
  '10100812': ({ grade, hit, grant }) => {
    if (grade >= 1) grant({ ...hit, action: '星鸣技' }, { attributes: { 1001: 2000 }, defenseReduction: 20 }, 10);
  },
  '10100821': ({ grade, cast, grant }) => {
    if (grade >= 2) grant({ ...cast, action: '星携技' }, { attributes: { 7: 2000 } }, 10);
  },
  '10100861': ({ grade, grant }) => {
    grant({ kind: 'enhancedHeavy' }, { attributes: { 29: 800 } }, 15, 3);
    if (grade >= 4) grant([{ kind: 'cast', skill: '10100812', action: '星鸣技' }, { kind: 'cast', skill: '10100813', action: '星决技' },
      { kind: 'cast', skill: '10100821', action: '星携技' }], { attributes: { 1003: 3000, 8: 5000 } }, 15);
  },
  '10101061': ({ id, grade, program, grant }) => {
    const limit = 4;
    const attack = grade >= 2 ? 1200 : 400;
    const status = grant(['重击', '星携技', '星决技', '完美招架'].map(action => ({ kind: 'cast', action })), { attributes: { 1001: attack } }, 8, limit);
    if (grade >= 2) program.triggers.push({ id: `${id}:full`, on: { kind: 'cast', actor: 'main', action: '星携技' },
      actions: [{ grant: { id: status, max: limit, seconds: 8, mode: 'replace' }, amount: limit }] });
    if (grade >= 6) grant({ kind: 'hit', damageType: 'overload' }, { attributes: { 231: 1500 } }, 15);
    grant({ kind: 'bond' }, { attributes: { 1229: 2500, ...(grade >= 1 ? { 21: 2000 } : {}) },
      overloadDamage: grade >= 6 ? 30 : 0 }, 10);
  },
  '10101413': ({ row, cast, grant }) => {
    grant(cast, { attributes: { 21: propertyBp(101014142,row.level) } }, 24);
  },
  '10101461': ({ hero, level, grade, grant,panel }) => {
    // 每次召唤或升级算一次；星决提升两级不是两次独立升级。无时间戳不追加周期事件。
    const summon: Query = { kind: 'coffinSummon' };
    grant([summon, { kind: 'coffinUpgrade' }], { allElement: coffinBonus(hero, level, grade,panel) }, 24, 3);
    if (grade >= 2) grant(summon, { attributes: { 231: 1500 } }, 24);
    if (grade >= 6) grant({ kind: 'soulShadow', actor: 'summon' }, { defenseReduction: 4 }, 24, 3);
  },
  '10200112': ({ hit, grant }) => {
    grant({ ...hit, action: '星鸣技' }, { attributes: { 53: 2000 } }, 24);
  },
  '10200122': ({ grade, pct, cast, grant }) => {
    const leave = { ...cast, action: '星携技' };
    grant({ ...leave,kind:'skillEffect' }, { attributes: { 22: pct(/接下来受到的伤害将降低([\d.]+)%/) * 100 } }, 6);
    if (grade >= 2) grant(leave, { attributes: { 53: 1500 } }, 15);
  },
  '10300261': ({ id, grade, program, grant }) => {
    const max = grade >= 4 ? 9 : 6;
    const bonus = { attributes: { 7: 400, '21:300': 400, ...(grade >= 4 ? { 21: 200 } : {}) } };
    const status = grant({ kind: 'cast', skill: '10300213' }, bonus, 22, max, max);
    const stacks: Query[] = [{ kind: 'enhancedBasic' }, { kind: 'cast', skill: '10300201', action: '重击' }];
    for (const [i, on] of stacks.entries()) program.triggers.push({ id: `${id}:basic:${i}`, on: { ...on, actor: 'main' },
      actions: [{ grant: { id: status, max, seconds: 22, mode: 'add' }, amount: 1 }] });
    if (grade >= 1) grant([{ kind: 'refill' }, { kind: 'cast', skill: '10300221', action: '星携技' }], { attributes: { 8: 2000 } }, 15);
    if (grade >= 2) grant({ kind: 'finishHit', skill: '10300213' }, { attributes: { 1001: 1000 } }, 30);
    if (grade >= 6) grant({ kind: 'finishHit', skill: '10300201', action: '强化普攻' }, { attributes: { 29: 60 } }, undefined, 50);
  },
  '10700201': ({ id, grade, row, grant }) => {
    // 减防与风木抗性包同属一个攻击框，按伤害元素在前、状态随后注入估算。
    const hit: Query = { kind: 'thorns', skill: id };
    grant(hit, { defenseReduction: thornReduction(row.description) }, 24, grade >= 1 ? 2 : 1);
    if (grade >= 2) grant([hit, { kind: 'thorns', skill: '10700222' }],{resistanceReduction:misaResistance},24);
  },
  '10700261': ({ id, hero, level, grade, grant }) => {
    grant({ kind: 'pickup' }, { attributes: scaleSupport(id, hero, level, grade) }, 24, 4);
  },
  '10700213': ({ id, hero, level, grade, spend, grant,panel }) => {
    const attributes = scaleSupport(id, hero, level, grade,1,panel);
    grant(['风', '木'].map(element => ({ ...spend, element })), { attributes }, 24);
    if (grade >= 6) grant([id, '10700222'].map(skill => ({ kind: 'heal', skill })),
      { attributes: { 53: 400, 55: 400 } }, 24, 6);
  },
  '10700321': ({ grade, cast, grant }) => {
    if (grade >= 1) {
      grant({ kind: 'enter' }, { attributes: { 222: 2000 } });
      grant([{ ...cast, action: '星携技' },{...cast,kind:'skillEffect',action:'星携技'}], { attributes: { 22: 8000 } }, 8);
    }
  },
  '10700313': ({ grade, row, cast, grant }) => {
    if (grade >= 2) grant({ kind: 'hit', damageType: 'overload' }, { attributes: { 21: 1200 } }, 10);
    grant({kind:'finishHit',skill:'10700313'}, { mitigationReduction: -propertyBp(107003263,row.level)/100 }, 20);
    if (grade >= 6) grant([{...cast,kind:'skillEffect'}, { kind: 'cast', action: '重击' }], { attributes: { '21:301': 1800 } }, 24);
  },
  '10800101': ({ grade, program, hero }) => {
    if (grade < 1) return;
    const status = `grade:${hero.id}:1`, passive = hero.grades.find(g => g.grade === 1)!;
    program.bonuses.push({ status, attributes: { 1001: 1200 }, source: { id: status, level: 1,
      label: `主控 · ${hero.name} · 定弦 1 ${passive.name}`, text: passive.description } });
    program.triggers.push({ id: status, on: { kind: 'highHp', actor: 'main' },
      actions: [{ grant: { id: status, max: 1, mode: 'replace' }, amount: 1 }] },
    { id: `${status}:lost`, on: { kind: 'notHighHp', actor: 'main' }, actions: [{ remove: status }] });
  },
  '10800113': ({ cast, grant }) => {
    grant(cast, { attributes: { 1229: 2000 } }, 15);
  },
  '10800161': ({ grade, grant }) => {
    grant({ kind: 'ignite' }, { attributes: { 1003: 3000, ...(grade >= 2 ? { 1001: 800 } : {}) } }, 15);
    if (grade >= 4) grant({ kind: 'finishHit', skill: '10800101', action: '重击' }, { attributes: { 29: 2000 } }, 24);
    if (grade >= 6) grant({ kind: 'ignite' }, { attributes: { 1229: 400 } }, 24, 3);
  },
  '10900161': ({ id, grade, program, grant }) => {
    // 「最终」是否独立乘区尚待实测，保留既有通用超限加算估计，不重复走静态正文。
    grant({ kind: 'enter' }, { overloadDamage: 20 });
    if (grade >= 1) grant({ kind: 'enter' }, { attributes: { 58: 2500 } });
    if (grade >= 2) grant({ kind: 'hit', damageType: 'overload' }, { attributes: { 1229: 2000 } }, 15);
    if (grade >= 4) {
      grant({ kind: 'spend', element: '雷' }, { attributes: { 58: 2000 } }, 10);
      grant({ kind: 'spend', element: '风' }, { attributes: { 53: 2000 } }, 10);
    }
    if (grade >= 6) {
      grant({ kind: 'spend', element: '雷' }, { attributes: { 231: 2000 } }, 12);
      const status = grant({ kind: 'radiance' }, { attributes: { 1229: 1000 } }, 8, 3);
      program.triggers.push({ id: `${id}:reset`, on: { kind: 'cast', actor: 'main', skill: '10900113', action: '星决技' },
        actions: [{ remove: status }] });
    }
  },
  '10900261': ({ grade, program, grant }) => {
    // 正文写最后一击，实际 181→182 由第70帧槽23注入。第90帧仍独立派发终结事件。
    grant({ kind: 'spearImpact', skill: '10900212', action: '星鸣技' }, { attributes: { 1001: 2000 } }, 16);
    if (grade >= 1) grant({ kind: 'enter' }, { attributes: { 7: 1000 }, only: '重击' });
    if (grade >= 2) grant({ kind: 'courage' }, { attributes: { 59: 1000 } }, 15);
    if (grade >= 4) grant({ kind: 'enter' }, { attributes: { '21:301': 1000 },only:'重击' });
    if (grade >= 6) {
      grant({ kind: 'enter' }, { attributes: { 21: 2000 } });
      const status = grant({ kind: 'broken' }, { attributes: { 21: 2000 }, brokenTarget:true });
      program.triggers.push({ id: `${status}:end`, on: { kind: 'restored' }, actions: [{ remove: status }] });
    }
  },
  '10800201': ({ grade, pct, grant }) => {
    if (grade >= 2) grant({ kind: 'enter' }, { attributes: { 22: 7000 }, only: '重击' });
    grant({ kind: 'waterSpirit' }, { defenseReduction: pct(/降低敌方防御力([\d.]+)%/) }, 24);
  },
  '10800212': ({ id, hero, level, grade, cast, grant,panel }) => {
    const attributes = scaleSupport(id, hero, level, grade,1,panel);
    grant({ ...cast, action: '星鸣技' }, { attributes }, 24);
    if (grade >= 1) grant({ ...cast, action: '星鸣技' }, { attributes: { 8: 2000 } }, 24);
  },
  '10800213': ({ id, grade, row, spend, grant }) => {
    grant(['水', '冰'].map(element => ({ ...spend, element })), { attributes: { 7: propertyBp(108002012,row.level) } }, 24);
    if (grade >= 6) grant({ kind: 'hit', actor: 'summon', skill: id, damageType: 'normal' }, { defenseReduction: 20 }, 6);
  },
  '10800261': ({ id, hero, level, grade, grant,panel }) => {
    grant({ kind: 'heal', skill: '10800222' }, { attributes: scaleSupport(id, hero, level, grade,1,panel) }, 24);
  },
  '10800301': ({ id, grade, program, grant }) => {
    const hunt = grant({ kind: 'arrow' }, { resistanceReduction: { 雷: 6 } }, 24, 3);
    program.triggers.push({ id: `${id}:three`, on: { actor: 'main', kind: 'chargedArrow' },
      actions: [{ grant: { id: hunt, max: 3, mode: 'add', seconds: 24 }, amount: 3 }] });
    if (grade >= 6) {
      const charge = grant([{ kind: 'skillEffect', action: '星鸣技', skill: '10800312' }, { kind: 'skillEffect', action: '星决技', skill: '10800313' }],
        { attributes: { 58: 2000 } }, 24);
      program.triggers.push({ id: `${id}:consume`, on: { actor: 'main', kind: 'skillEffect',skill:id,action:'重击' }, actions: [{ remove: charge }] });
    }
  },
  '10800313': ({ id, grade, program, cast, grant }) => {
    grant({...cast,kind:'skillEffect'}, { attributes: { 58: 2000 },recipient:'leader' }, 24);
    if (grade >= 4) {
      const pending = grant(cast, {});
      grant({ kind: 'chargeRelease', target:'满蓄' }, { attributes: { 1229: 1500 } }, 24, 1, 1, { status: pending, atLeast: 1 });
      program.triggers.push({ id: `${id}:consume`, on: { actor: 'main', kind: 'skillEffect',skill:'10800301',target:'许可' }, actions: [{ remove: pending }] });
    }
  },
  '10800322': ({ grade, hit, grant }) => {
    if (grade >= 2) grant({ ...hit, action: '星携技' }, { resistanceReduction: { 雷: 15 } }, 24);
  },
  '10800361': ({ grant }) => {
    grant({ kind: 'cast', skill: '10800312', action: '星鸣技' }, { attributes: { 1001: 1000 },recipient:'leader' }, 24);
  },
  '10800512': ({ grade, spend, grant }) => {
    grant(spend, { mitigationReduction: grade >= 6 ? 20 : 10 }, 24, 1, 1, { previous: { kind: 'shield', actor: 'main', action: '卡塔露护盾' } });
  },
  '10800561': ({ hero, grade, program }) => {
    if (grade < 1) return;
    const grades = hero.grades.filter(g => g.grade <= grade && [1, 2, 4].includes(g.grade));
    const status = '108005:protected';
    program.triggers.push({ id: status, on: { kind: 'shield', actor: 'main', action: '卡塔露护盾', target: 'main' },
      actions: [{ grant: { id: status, mode: 'replace', max: 1 }, amount: 1 }] });
    program.triggers.push({ id: `${status}:end`, on: { kind: 'shieldLost', actor: 'main' }, actions: [{ remove: status }] });
    program.bonuses.push({ status, attributes: shieldBenefits(grade), source: { id: status, level: grade,
      label: `主控 · ${hero.name} · 持盾定弦`, text: grades.map(g => g.description).join('\n') } });
  },
  '11100112': ({ hit, program,source }) => {
    addBrand(program,source,{...hit,actor:'main',action:'星鸣技'});
  },
  '11100113': ({ id, grade, source, program, row, hit, spend, grant }) => {
    grant(spend, { attributes: { 222: propertyBp(111001577,row.level) } }, 15);
    if (grade >= 4) grant(hit, { mitigationReduction: 15 }, 24);
    if (grade >= 6) for (const element of ['风', '雷']) {
      const status = `hero:${id}:overload:${element}`;
      program.bonuses.push({ source, status, resistanceReduction: { [element]: 4 } });
      program.triggers.push({ id: status, on: { actor: 'main', kind: 'hit', damageType: 'overload', element },
        actions: [{ grant: { id: status, max: 5, seconds: 20, mode: 'add', independent: true }, amount: 1 }] });
    }
  },
  '11100161': ({ hero, grade, program, grant }) => {
    grant({ kind: 'chase' }, { attributes: { 8: 800 } }, 24, 6);
    if (grade < 2) return;
    // 入场追击与按键追击共用冷却。没有时间戳时只确认第一次，护盾未被打破按仍有效估算。
    const shield = '11100132';
    program.triggers.push({ id: shield, on: { kind: 'hit', actor: 'main', damageType: 'normal' },
      when: { any: [{ event: { skill: '11100121', action: '星携技' } }, { event: { skill: '11100101', action: '追击' } }] },
      limit: { oncePer: 'cast', cooldown: 10 }, actions: [{ emit: { kind: 'shield', skill: shield, target: 'main' } }] });
    program.triggers.push({ id: `${shield}:break`, on: { kind: 'shield', actor: 'main', skill: shield },
      actions: [{ grant: { id: shield, mode: 'replace', max: 1 }, amount: 1 }] });
    program.triggers.push({ id: `${shield}:end`, on: { kind: 'shieldLost', actor: 'main' }, actions: [{ remove: shield }] });
    const second = hero.grades.find(g => g.grade === 2)!;
    program.bonuses.push({ status: shield, attributes: { 222: 2000 }, source: { id: shield, level: 2,
      label: `主控 · ${hero.name} · ${second.name}`, text: `${second.description} 按护盾尚未被打破估算。` } });
  },
  '11200101': ({ id, pct, grant }) => {
    // 「怪力」来自满蓄命中，不要求超限实付。两种重击共享同一状态，不能提高伤害或替代破架势。
    grant({ kind: 'fullCharge', skill: id }, { attributes: { 222: pct(/使全队架势破坏效率提高([\d.]+)%/) * 100 } }, 12);
  },
  '11200121': ({ grade, cast, hit, grant }) => {
    if (grade >= 1) grant({ ...cast, action: '星携技' }, { attributes: { 222: 2000 } }, 15);
    // 二定弦要求命中；入场、招架和星鸣与派生一样，首次命中后才给本次施放的一层。
    if (grade >= 2) grant([{ ...hit, action: '星携技' }, { ...hit, action: '完美招架' },
      { kind: 'hit', action: '星鸣技', skill: '11200112', damageType: 'normal' }, { kind: 'derivedHeavy', skill: '11200101' }],
      { attributes: { 58: 900, 22: 2500 } }, 15, 3, 1, undefined, { oncePer: 'cast' });
  },
  '11200113': ({ grade, program, source, hit, spend, grant }) => {
    addBreakReward(program, source, { ...hit, actor: 'main' });
    if (grade >= 6) grant(spend, { attributes: { 7: 800, 8: 1600 } }, 24);
  },
  '11200201': ({ id, grade, grant }) => {
    if (grade >= 2) grant({ kind: 'derivedHeavy', skill: id }, { resistanceReduction: { 光: 8 } }, 24);
  },
  '11200222': ({ cast, grant }) => {
    grant({ ...cast, action: '星携技' }, { attributes: { 1001: 800 },recipient:'others' }, 24);
  },
  '11200212': ({ id, grade, cast, grant }) => {
    // 四定弦只查到治疗触发的正文；按同角色星决的重击标签估算，单独计时。
    grant({ ...cast, action: '星鸣技' }, { attributes: { 1001: grade >= 1 ? 1600 : 800 } }, 24);
    if (grade >= 4) grant(['11200201', id, '11200213'].map(skill => ({ kind: 'heal', skill })),
      { attributes: { '21:301': 1000 } }, 24);
  },
  '11200213': ({ grade, spend, grant }) => {
    grant(['光', '地'].map(element => ({ ...spend, element })), { attributes: { '21:301': grade >= 6 ? 3000 : 1500 } }, 24);
  },
  '19900112': ({ grade, cast, grant }) => {
    grant([{ ...cast, action: '星鸣技' }, { kind: 'cast', skill: '19900122', action: '完美招架' }, { kind: 'fullCharge', skill: '19900101' }],
      { attributes: { 29: grade >= 4 ? 1500 : 1000 } }, 24);
    const triggers: Query[] = [{ ...cast, action: '星鸣技' }];
    if (grade >= 6) triggers.push({ kind: 'cast', skill: '19900113', action: '星决技' });
    if (grade >= 2) grant(triggers, { allElement: 15 }, 24);
  },
  '19900122': ({ row, cast, grant }) => {
    grant({ ...cast, action: '星携技' }, { attributes: { 1001: propertyBp(199001049,row.level) },recipient:'others' }, 24);
  },
  '19900161': ({ grade, grant }) => {
    grant({ kind: 'hit', skill: '19900112', action: '星鸣技', damageType: 'normal' }, travelerResistance(grade), 24);
  },
  '19900301': ({ grade, grant }) => {
    if (grade >= 1) grant({ kind: 'enter' }, { attributes: { 22: 2000 }, only: '重击' });
  },
  '19900321': ({ grade, cast, grant }) => {
    if (grade >= 2) grant({ ...cast, kind:'skillEffect', action: '星携技' }, { attributes: { 222: 2000 } }, 15);
  },
  '19900361': ({ grade, grant }) => {
    grant((['skillEffect','finishHit'] as const).map(kind=>({ kind, skill: '19900301', action: '重击' })), { attributes: { 1001: 1500 } }, 24);
    if (grade >= 4) grant({ kind: 'fullCharge' }, { attributes: { '21:301': 1500 } }, 15);
    if (grade >= 6) grant({ kind: 'hit', damageType: 'overload' }, { attributes: { 1001: 500 } }, 24, 3);
  },
  '19900812': ({ grade, cast, grant }) => {
    grant({ kind: 'mapleAttack' }, { attributes: { 1001: 500 } }, 24);
    grant({ kind: 'mapleDamage' }, { attributes: { 21: 500 } }, 24);
    if (grade >= 6) grant({ ...cast, action: '星鸣技' }, { attributes: { 1229: 600 } }, 20, 2);
  },
  '19900813': ({ grant }) => {
    grant({kind:'mapleField'}, { attributes: mapleArea.attributes }, mapleAreaSeconds);
  },
  '19900822': ({ grade, hit, grant }) => {
    if (grade >= 4) grant({ ...hit, action: '星携技' }, { resistanceReduction: { 光: 8 } }, 24);
  },
  '19900861': ({ grade, grant, panel, hero, level }) => {
    grant([{ kind: 'comboCast' }, { kind: 'comboFollow' }], { attributes: { 59: 600, 55: 600 } }, 24, 3);
    if (grade >= 2) {
      const attack=panel?.[1]??hero.grades.reduce((n,g)=>n+(g.grade<=grade?g.attributes[1]??0:0),hero.base[level-1]?.[1]??0);
      grant({kind:'combo'}, {attributes:{2001:mapleAttackBonus(attack)}}, 24);
    }
  },
};
export const mainSkillIds = new Set(Object.keys(rules));
const mainSkillOwners = new Set([...mainSkillIds].map(id=>id.slice(0,6)));

/** 仅接受完整、无附加前提的常见施放句。未知条件保留在导入审阅，不按关键词套常驻。 */
export function simpleCastBonus(sentence:string) {
  const match=/^(?:【(?:星鸣技|星决技|星携技)】)?施放(星鸣技|星决技|星携技)后，(自身|全队)(攻击力|防御力|暴击率|暴击伤害|强度)提高(\d+(?:\.\d+)?)%，持续(\d+(?:\.\d+)?)秒$/.exec(sentence.trim());
  if(!match)return;
  const [,action,scope,stat,gain,duration]=match;
  const attr=({攻击力:'1001',防御力:'1003',暴击率:'7',暴击伤害:'8',强度:'1229'} as Record<string,string>)[stat];
  if(!(+duration>0&&+gain>0))return;
  return {action,party:scope==='全队',attributes:{[attr]:Math.round(+gain*100)},seconds:+duration};
}

// 同一技能有多条描述时只读与该触发对应的数值。与队友相同，攻击/强度等面板用基点，易伤用百分数。
export function mainSkillProgram(hero: HeroData, level: number, grade: number, skills: readonly Skill[], selections?: Readonly<Record<string, number>>,panel?:Record<string,number>) {
  const program: EffectProgram = { triggers: [], bonuses: [] };
  const seen = new Set<string>();
  for (const skill of skills) {
    const id = skill.id;
    if (!id || !id.startsWith(hero.id) || seen.has(id) || /^被动技能\d+$/.test(skill.title)) continue;
    const row = selectedSkillLevel(skill, selections);
    if (!row) continue;
    seen.add(id);
    const source = { id, level: row.level, label: `主控 · ${hero.name} · ${skill.title}`, text: row.description };
    const pct = (pattern: RegExp) => Number(pattern.exec(row.description)?.[1]);
    const cast: Query = { kind: 'cast', skill: id, action: id.endsWith('13') ? '星决技' : undefined };
    const hit: Query = { ...cast, kind: 'hit', damageType: 'normal' };
    const spend: Query = { kind: 'spend', skill: id };
    let ordinal = 0;
    function grant(on: Query | Query[], bonus: Omit<Bonus, 'source' | 'status'>, seconds?: number,
      max = 1, amount: number | 'event' = 1, when?: Trigger['when'], limit?: Trigger['limit']) {
      const status = `hero:${id}:${ordinal++}`;
      if (![...Object.values(bonus.attributes ?? {}), bonus.vulnerability ?? 0].every(Number.isFinite)) {
        throw Error(`主控技能参数缺失 ${id} Lv${row!.level}`);
      }
      program.bonuses.push({ ...bonus, source, status });
      for (const [i, event] of (Array.isArray(on) ? on : [on]).entries()) {
        program.triggers.push({ id: `${status}:${i}`, on: { actor: 'main', ...event }, when, limit,
          actions: [{ grant: { id: status, max, seconds, mode: 'add' }, amount }] });
      }
      return status;
    }
    rules[id]?.({ id, hero, level, grade, row, source, program, pct, cast, hit, spend, grant,panel });
    if(!mainSkillOwners.has(hero.id)&&hero.id!=='107001'&&hero.id!=='199002'&&
      !/若|仅|持有|条件|概率|触发|叠加|层|期间|召唤|每隔|替换/.test(row.description)) {
      for(const sentence of new Set(row.description.split(/[。；\n]/))) {
        const bonus=simpleCastBonus(sentence);
        if(bonus)grant({kind:'cast',action:bonus.action},{attributes:bonus.attributes,...bonus.party&&{recipient:'party' as const}},bonus.seconds);
      }
    }
    const pursuit = id.endsWith('13') && pursuitActions(hero.id);
    if (pursuit) {
      const status = grant(pursuit.map(skill => ({ kind: 'spend', skill })), { breakNonOverload: 10 }, undefined, 6, 'event');
      program.triggers.push({ id: `${status}:end`, on: { kind: 'restored' }, actions: [{ remove: status }] });
    }
  }
  return program;
}
