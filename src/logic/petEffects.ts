import type { EffectSource, Recipient } from './effects';
import { petStates } from '../combat/rules/petStates';
import { petPrograms } from '../combat/rules/petProgram';

const petSource = 'pet-skills:';
const party: Recipient = { scope: 'party', kind: 'hero' };
const partner: Recipient = { scope: 'partner', kind: 'hero' };
const enemy: Recipient = { scope: 'enemy' };
const petSelf: Recipient = { scope: 'self', kind: 'pet' };

function scaling(id: string, label: string, attribute: string, target: Recipient, base: number, stat: string, per: number, gain: number, cap: number, duration: number, maxStacks = 1): EffectSource {
  return { id, label, text: '', reference: petSource + id.slice(0, 6), effects: [{
    kind: 'attribute', attribute, target, duration, maxStacks,
    // 技能写「基础超限强度」时，实际吃的是奇波面板（含潜能/源脉/因子）的永久总值，
    // 不是等级表裸值；用 sourceTotal 才能对上森彩灵蝶 1500 点≈26.7% 的常见毕业线。
    amount: { base, scale: { basis: 'sourceTotal', attribute: stat, per, gain }, cap },
  }] };
}

// 静态定义负责作用域和触发条件，随等级变化的参数由 petEffectAt 读取。
function group(rows: readonly (readonly [string, string])[], ...effect: Parameters<typeof scaling> extends [string, string, ...infer Rest] ? Rest : never) {
  return rows.map(([id, label]) => scaling(id, label, ...effect));
}

// 2085/2081 的负值 F_MAX 等价于正减抗量取上限。正文只保留一位小数，不能反推 A。
function reductionScale(stat:string,level:number) {
  const a=(stat==='1'?[2308,2885,3769,4615,5192]:[4000,5000,6533,8000,9000])[level-1];
  return {base:1.5,scale:{basis:'sourceTotal' as const,attribute:stat,per:100,gain:a/10000},cap:[7.5,9,11.3,13.5,15][level-1]};
}
function scaledResistance(id:string,label:string,element:string,stat:string,duration=16): EffectSource {
  return {
    id, label, text: '', reference: petSource + id.slice(0, 6),
    effects: [{
      kind:'resistanceReduction',target:enemy,element,duration,amount:reductionScale(stat,5),
    }],
  };
}

/** 刺激性烟雾：敌方全属性易伤 + 友方架势破坏效率 + 自身按破韧值缩放。 */
function smoke(id: string, label: string): EffectSource {
  return {
    id, label, text: '', reference: petSource + id.slice(0, 6),
    effects: [
      { kind: 'mitigationReduction', target: enemy, amount: 2, duration: 5 },
      { kind: 'attribute', target: party, attribute: '222', amount: 750, duration: 5 },
      {
        kind: 'attribute', target: petSelf, attribute: '222',
        amount: { base: 560, scale: { basis: 'sourceTotal', attribute: '230', per: 100, gain: 560 }, cap: 7500 },
      },
    ],
  };
}

/** 彩虹之雨：领域内友方防御力（按奇波基础防御缩放）+ 受治疗效果。 */
const gaia: EffectSource = {
  id: '50075201', label: '彩虹之雨', text: '', reference: petSource + '500752',
  effects: [
    {
      kind: 'attribute', target: party, attribute: '1003', duration: 10,
      amount: { base: 360, scale: { basis: 'sourceTotal', attribute: '3', per: 100, gain: 410 }, cap: 3600 },
    },
    { kind: 'attribute', target: party, attribute: '24', amount: 400, duration: 10 },
  ],
};

const nebula = scaling('50022001', '星云连射', '1001', { ...party, elements: ['暗'] }, 150, '1', 100, 50, 1500, 16);
nebula.effects = [...nebula.effects, { kind: 'resistanceReduction', target: enemy, element: '暗', amount: 1.6, duration: 12, maxStacks: 10 }];
const starlight: EffectSource = {
  id: '50075301', label: '流光烬灭', text: '', reference: petSource + '500753',
  effects: [{ kind: 'defenseReduction', target: enemy, amount: 1.6, maxStacks: 10, duration: 16 }],
};
const mixed = scaling('50053701', '丰收领域', '1001', party, 150, '5', 1000, 40, 1500, 7.5);
mixed.effects = [...mixed.effects, ...scaling('50053701', '丰收领域', '1003', party, 360, '5', 1000, 90, 3600, 7.5).effects];
const aqua = scaling('50036401', '辉光甘泉', '57', party, 270, '5', 1000, 70, 2700, 16);
aqua.effects = [...aqua.effects, ...scaling('50036401', '辉光甘泉', '59', party, 270, '5', 1000, 70, 2700, 16).effects];

function fixedVulnerability(id: string, label: string, amount: number, element?: string): EffectSource {
  return { id, label, reference: petSource + id.slice(0, 6), text: '', effects: [
    element ? {kind:'resistanceReduction',target:enemy,amount,element,duration:16}
      : {kind:id==='50016701'?'vulnerability':'mitigationReduction',target:enemy,amount,duration:16},
  ] };
}
function partnerBonus(id: string, label: string, attributes: Record<string, number>, before = false): EffectSource {
  return { id, label, reference: petSource + id.slice(0, 6), text: '', effects: Object.entries(attributes).flatMap(([attribute, amount]) =>
    (before ? [partner, petSelf] : [partner]).map(target => ({ kind: 'attribute' as const, target, attribute, amount, duration: 16 }))) };
}

/** 先获得自身增益，随后才造成伤害。搭档的元素限制不影响奇波自身。 */
function selfAndPartner(id: string, label: string, attribute: string, element: string) {
  const source = scaling(id, label, attribute, { ...partner, elements: [element] }, 150, '1', 100, 50, 1500, 16);
  return { ...source, effects: [...source.effects, { ...source.effects[0], target: petSelf }] };
}
function openingEffect(id: string, label: string, attribute: string, amount: number, target = petSelf): EffectSource {
  return { id, label, reference: petSource + id.slice(0, 6), text: '', effects: [
    { kind: 'attribute', target, attribute, amount, duration: 16 },
  ] };
}

// 降低目标攻击力只影响敌方输出，不是减防，也不是对主控的增益。蓝结晶的无名参数只佐证基础值与上限。
const attackDown: EffectSource[] = [
  ...['50071401', '50071501'].map((id): EffectSource => ({ id, label: '蓝结晶', reference: petSource + id.slice(0, 6), text: '',
    effects: [{ kind: 'attackReduction', target: enemy, trigger: 'iceSpike', duration: 16,
      amount: { base: 1.5, scale: { basis: 'sourceBase', attribute: '1', per: 100, gain: 0.5 }, cap: 15 } }] })),
  { id: '50075001', label: '攻击力下降·小', reference: petSource + '500750', text: '',
    effects: [{ kind: 'attackReduction', target: enemy, trigger: 'hit', amount: 2.5, duration: 16 }] },
];

export const petSkillEffects = new Map([
  fixedVulnerability('50063901', '狱火连斩', 4),
  ...attackDown,
  ...[['50000202', '水灵涟漪'], ['50000302', '灵偶涟漪'], ['50000404', '潮汐涟漪']].map(([id, title]) =>
    openingEffect(id, title, '24', 400, { ...party, elements: ['水'] })),
  openingEffect('50007201', '极寒冲刺', '29', 400),
  openingEffect('50035701', '迅愈之风', '35', 500, party),
  openingEffect('50035801', '风绒守护', '35', 1000, party),
  openingEffect('50054401', '羽翼攻击', '35', 500, party),
  // 火龙卷自身直接注入 540004/540005，属性 1、模式 2、公式 3，非搭档加攻。
  openingEffect('50015702','火龙卷 · 攻击增益','1001',250),openingEffect('50015802','火龙卷 · 攻击增益','1001',500),
  openingEffect('50025401', '冰牙连刺', '7', 250), openingEffect('50025501', '冰牙爆袭', '7', 250),
  openingEffect('50025601', '冰牙横扫', '7', 250),
  ...Object.entries(petStates).flatMap(([id, rule]) => rule.trigger === 'start'
    ? [openingEffect(id, '自身架势破坏效率', '222', rule.percent * 100)] : []),
  openingEffect('50007903', '雪言', '222', 1250, { ...party, elements: ['冰'] }),
  openingEffect('50008003', '雪咒', '222', 1250, { ...party, elements: ['冰'] }),
  openingEffect('50008102', '雪律', '222', 2500, { ...party, elements: ['冰'] }),
  ...group([['50004401', '浮蝶磷粉'], ['50004501', '幻蝶磷粉']], '1229', { ...partner, elements: ['风'] }, 210, '229', 100, 130, 2100, 16),
  partnerBonus('50005504', '暴风翎羽', { 7: 250 }), partnerBonus('50005601', '疾风圣羽', { 7: 500 }),
  partnerBonus('50035601', '冰锥风暴', { 56: 450 }, true),
  partnerBonus('50093201', '耶罗冲刺', { 59: 1500, 8: 1500 }), partnerBonus('50093301', '睿智勾拳', { 59: 1500, 8: 1500 }),
  fixedVulnerability('50011502', '冰灵寒气', 4.5, '冰'), fixedVulnerability('50011602', '霜灵寒域', 4.5, '冰'),
  fixedVulnerability('50016701', '引雷', 2), fixedVulnerability('50016801', '雷霆闪击', 4),
  fixedVulnerability('50047001', '镰舞风暴', 4.5, '地'), fixedVulnerability('50074801', '呼朋引伴', 4.5, '火'),
  scaledResistance('50035501', '暗影下压', '暗','229'),
  scaledResistance('50081701', '太燃了', '火','229'),
  ...group([['50000602','灵偶火环'], ['50000702','灼焰火环']], '52', party, 150, '229', 100, 90, 1500, 16),
  ...group([['50002504','拉加冲锋'], ['50005701','猪突猛进'], ['50009101','猪突猛进'], ['50023101','霸主奔袭']], '58', party, 210, '229', 100, 130, 2100, 16),
  selfAndPartner('50004202', '角斗重锤', '1001', '地'),
  ...group([['50005102','岩甲突击'], ['50005202','穿甲突击'], ['50005302','钻山猛击']], '1003', party, 360, '5', 1000, 90, 3600, 16),
  ...group([['50006901','稚气回旋'], ['50007001','雷暴旋风']], '231', {...partner,elements:['雷']}, 150, '229', 100, 110, 1800, 16),
  ...group([['50008303','火热跃击'], ['50008403','炎火跃击'], ['50008503','炽火陨星']], '1003', party, 360, '3', 100, 410, 3600, 16),
  ...group([['50009701','水波冲击'], ['50009801','水波奔涌']], '1003', {...party,elements:['水']}, 360, '3', 100, 410, 3600, 16),
  ...group([['50013302','援护之助'], ['50013402','援护之域']], '1003', party, 360, '3', 100, 410, 3600, 15),
  ...group([['50013801','宝石飞射'], ['50013901','赤晶飞射'], ['50014001','炎晶爆袭']], '1229', {...party,elements:['火']}, 150, '5', 1000, 40, 1500, 16),
  ...group([['50016402','雷灵旋律'], ['50016502','雷鸣协奏'], ['50016602','雷音乐章']], '58', party, 150, '229', 100, 90, 1500, 16),
  ...group([['50017901','音波'], ['50018001','喧哗音波'], ['50018101','汹涌音波']], '1001', {...party,elements:['暗']}, 90, '1', 100, 30, 900, 16),
  scaling('50020601','震地回响','1001',party,90,'5',1000,20,900,8),
  nebula, starlight,
  { id: '50075503', label: '绒心光线', text: '', reference: petSource + '500755', effects: [
    { kind: 'attribute', target: petSelf, attribute: '1001', amount: 180, maxStacks: 20 },
  ] } as EffectSource,
  ...group([['50024401','焰哞冲击'], ['50024501','焰牛冲击'], ['50024601','烈焰冲击']], '1001', partner, 90, '1', 100, 30, 900, 16),
  selfAndPartner('50036001', '暗影爪袭', '7', '暗'),
  scaling('50037101','摩空速运','1229',party,150,'229',100,90,1500,16),
  scaling('50075101','森境祝福','55',party,150,'229',100,90,1500,16),
  mixed, aqua,
  scaling('50012302', '飞绒风苞', '53', party, 150, '229', 100, 90, 1500, 10),
  scaling('50012402', '飞绒风域', '53', party, 50, '229', 100, 30, 500, 4, 3),
  scaling('50012502', '飞绒漫舞', '53', party, 50, '229', 100, 30, 500, 4, 3),
  scaling('50018502', '幻惑之风', '1229', { ...partner, elements: ['风'] }, 270, '229', 100, 160, 2700, 16),
  ...[['50025801', '芽之息'], ['50025901', '蓬尾之息'], ['50026001', '萝冠之息']].map(([id, name]) => scaling(id, name, '7', party, 90, '7', 1000, 120, 900, 16)),
  ...[['50020701', '林木之力'], ['50020801', '松野囚笼'], ['50020901', '森境束缚']].map(([id, name]) => scaling(id, name, '1001', { ...party, elements: ['木'] }, 90, '1', 100, 30, 900, 8)),
  scaling('50055701', '恶灵吸取', '8', party, 150, '7', 1000, 190, 1500, 12),
  scaling('50055801', '摄灵领域', '8', party, 150, '7', 1000, 190, 1500, 16),
  scaledResistance('50009501', '烟雾毒舌', '暗','1'),
  scaledResistance('50009601', '雾球毒舌', '暗','1'),
  scaledResistance('50021301', '菇噜噜噜', '暗','1'),
  scaledResistance('50035401', '下压', '暗','229'),
  // 500602018 仅预载；按正文首轮接触注入一次，独立于五秒雾气、三十秒中毒。
  scaledResistance('50060201', '幽幽雾气', '暗','1',10),
  scaledResistance('50081801', '燃尽了', '火','229'),
  scaledResistance('50081901', '噼啪种子', '雷','1'),
  scaledResistance('50082001', '雷云种子', '雷','1'),
  smoke('50089601', '蒜香四溢'),
  smoke('50089701', '充分入味'),
  gaia,
].map(e => [e.id, e]));

// 有直接攻击注入但正文未列。只取本技能覆盖，不能读擂台 50018105 的 -2000。
for (const [id,element,amount,duration] of [['50018001','暗',4.5,16],['50018101','暗',9,16],['50024701','雷',3.1,12],['50024901','雷',4.1,12]] as const) {
  const source=petSkillEffects.get(id)??{id,label:'放电',text:'',reference:petSource+id.slice(0,6),effects:[]};
  petSkillEffects.set(id,{...source,effects:[...source.effects,{kind:'resistanceReduction',target:enemy,element,amount,duration}]});
}

const extraEffects: Record<string, EffectSource> = {
  '5101311': { id: '5101311', label: '折光表皮', reference: 'pet-builds:traits:5101311', text: '', effects: [
    { kind: 'overloadElement', target: party, element: '光', amount: 22 },
  ] },
  '531019': { id: '531019', label: '心理阴影', reference: 'pet-builds:factors:531019', text: '', effects:
    Array.from({ length: 10 }, (_, i) => ({ kind: 'attribute', target: petSelf, attribute: String(51 + i), amount: -50, maxStacks: 5, duration: 8 })) },
  '533817': { id: '533817', label: '灵巧聪慧', reference: 'pet-builds:factors:533817', text: '', effects: [
    ...[...'无火风地木冰水雷光暗'].map(element=>({kind:'resistanceReduction' as const,element,target:enemy,amount:15,duration:10})),
  ] },
  '520171': { id: '520171', label: '神圣惩戒', reference: petSource + '500309', text: '', effects: [
    { kind: 'resistanceReduction', target: enemy, element: '光', amount: 1.4, maxStacks: 10, duration: 24 },
  ] },
  '5101609': { id: '5101609', label: '暗焰侵蚀', reference: petSource + '500321', text: '', effects: [
    { kind: 'attribute', target: petSelf, attribute: '1001', amount: 50, maxStacks: 10, duration: 10 },
    ...['暗', '火'].map(element => ({ kind: 'resistanceReduction' as const, target: enemy, element, amount: 0.4, maxStacks: 10, duration: 10 })),
  ] },
  '520201': { id: '520201', label: '弹跳甜心', reference: petSource + '500313', text: '', effects: [
    { kind: 'attribute', target: petSelf, attribute: '1001', amount: 80, maxStacks: 20, duration: 16 },
  ] },
  '5101643': { id: '5101643', label: '极寒王威', reference: petSource + '500871', text: '', effects: [
    // 2061 对负参数取 F_MIN 与正文上限方向相反，倍率和上限暂按正文估算。
    { kind: 'resistanceReduction', target: enemy, element: '冰', maxStacks: 5, duration: 16,
      amount: { base: 0.5, scale: { basis: 'sourceTotal', attribute: '229', per: 100, gain: 0.2 }, cap: 2.7 } },
  ] },
  '5101309': { id:'5101309', label:'磐岩护甲', text:'提高地属性友方攻击力，增幅为30%本奇波基础防御力。', reference: petSource + '500083', effects:[
    { kind:'attribute', target:{scope:'party', elements:['地']}, attribute:'2001', amount:{ base:0, scale:{ basis:'sourceTotal', attribute:'3', per:100, gain:30 } } },
  ] },
  '5101607': { id:'5101607', label:'层浪', text:'自身每次造成伤害，使水与光属性友方造成的伤害提高0.7%，至多提高7%，持续5秒。', reference: petSource + '500097', effects:[
    { kind:'attribute', target:{scope:'party', elements:['水','光']}, attribute:'21', amount:70, maxStacks:10, duration:5 },
  ] },
  '50076601': { id:'50076601', label:'龙炎降世', text:'使自身及火属性搭档获得「燎焰」效果，暴击率提高16%，暴击伤害提高30%，持续16秒。', reference: petSource + '500766', effects:[
    { kind:'attribute', target:{...partner,elements:['火']}, attribute:'7', amount:1600, duration:16 },
    { kind:'attribute', target:{...partner,elements:['火']}, attribute:'8', amount:3000, duration:16 },
    { kind:'attribute', target:petSelf, attribute:'7', amount:1600, duration:16 },
    { kind:'attribute', target:petSelf, attribute:'8', amount:3000, duration:16 },
  ] },
  '5101318': { id:'5101318', label:'花灵', text:'自身造成的暴击伤害降低10%，自身与搭档的超限强度提高13%。', reference: petSource + '500123', effects:[
    { kind:'attribute', target:partner, attribute:'1229', amount:1300 },
  ] },
  '5101111': { id:'5101111', label:'华贵皮毛', text:'施放奇波特技后友方全体造成的暴击伤害与超限会心率提高6.5%，持续15秒。', reference: petSource + '500258', effects:['8','231'].map(attribute=>({kind:'attribute', target:party, attribute, amount:650, duration:15, condition:'施放奇波特技后'})) },
  '533820': { id:'533820', label:'越战越勇', text:'自身施放技能时，使搭档造成的暴击伤害提高10%，至多可叠加5层，持续10秒。', reference:'pet-builds:factors:533820', effects:[
    { kind:'attribute', target:partner, attribute:'8', amount:1000, maxStacks:5, duration:10, condition:'施放技能' },
  ] },
};

const traits: [string, string, Recipient, Record<string, number>, number?][] = [
  ['5101302', '能量体', partner, { 105: 1200 }],
  ['5101601', '活性磷粉', partner, { 1001: 170 }, 30],
  ['5101322', '风压', partner, { 53: 900 }, 8],
  ['5101303', '导电体', { ...party, elements: ['雷'] }, { 58: 1400 }],
  ['5101402', '暖绒绒', party, { 24: 1400 }],
  ['5101304', '蓄能结晶', party, { 1229: 130 }, 30],
  ['5101308', '水花四溅', party, { 57: 290 }],
  ['5101307', '森林祝福', { ...party, elements: ['木'] }, { 231: 700 }, 20],
  ['5101312', '幽暗氛围', partner, { 60: 1400 }, 15],
  ['5101313', '演奏家', party, { 1001: 200 }, 24],
  ['5101405', '振奋谷粒', partner, { 7: 400 }, 5],
  ['5101317', '幽火', party, { 7: 950 }],
  ['5101516', '蓄变电芯', { ...party, elements: ['雷'] }, { 8: 2200 }, 16],
];
for (const [id, label, target, attributes, duration] of traits) {
  extraEffects[id] = { id, label, reference: `pet-builds:traits:${id}`, text: '',
    effects: Object.entries(attributes).map(([attribute, amount]) => ({ kind: 'attribute', target, attribute, amount, duration,
      maxStacks: id === '5101304' || id === '5101308' ? 10 : id === '5101601' ? 6 : id === '5101313' ? 2 : undefined })) };
}
export const fateTraits = ['520174','520189','520190'];
export const fateGroup = `${fateTraits[0]}:52`;
for (const id of fateTraits) {
  extraEffects[id] = { id, label:'缘聚', text:'每次施放技能，使友方全体获得「缘」效果，提高造成的火属性伤害；叠满后额外提高5%。', reference: `pet-builds:traits:${id}`, effects:[
    { kind:'attribute', target:party, attribute:'52', duration:16, maxStacks:9,
      amount:{ base:30, scale:{ basis:'sourceTotal', attribute:'229', per:100, gain:20 }, cap:300 } },
  ] };
}

/** 每档复用同一套受益人和叠层规则。属性值用基点，易伤和降低攻击力用百分数。 */
export function petEffectAt(id: string, level: number): EffectSource | undefined {
  const source = petSkillEffects.get(id) ?? petExtraEffects.get(id);
  const program = petPrograms[id]?.[level - 1];
  if (!source || !program || (!program.scales && !program.fire && !program.nebula)) return source;
  return { ...source, effects: source.effects.map(effect => {
    if (effect.kind === 'attribute' && program.fire?.[effect.attribute]) return { ...effect, amount: program.fire[effect.attribute] };
    if (effect.kind === 'resistanceReduction' && program.nebula) return { ...effect, amount: program.nebula };
    if (effect.kind==='resistanceReduction' && typeof effect.amount!=='number') return {...effect,amount:reductionScale(effect.amount.scale.attribute,level)};
    if ((effect.kind !== 'attribute' && effect.kind !== 'vulnerability' && effect.kind !== 'attackReduction') || typeof effect.amount === 'number') return effect;
    const values = program.scales?.[id === '50053701' && effect.kind === 'attribute' && effect.attribute === '1003' ? 1 : 0];
    if (!values) return effect;
    const unit = (v: number) => effect.kind === 'attribute' ? Math.round(v * 100) : v;
    const base = id === '50089601' || id === '50089701' ? values.gain : values.base;
    return { ...effect, amount: { base: unit(base), cap: unit(values.cap), scale: { ...effect.amount.scale, per: values.per, gain: unit(values.gain) } } };
  }) };
}

// 仅向英雄发放明确的搭档和全队部分。奇波自身的特技面板另由 techniqueFactor 计算。
const factorBonuses: [string, string, Recipient, Record<string, number>, number?][] = [
  ['536017', '无拘无束', partner, { 53: 2000 }], ['536020', '炽阳', party, { 52: 500, 7: 500, 1001: 500 }],
  ['536012', '丰穗仁心', party, { 24: 2000 }],
];
for (let i = 0; i < 3; i++) {
  factorBonuses.push(
    [String(532065 + i), '无私', party, { 222: [300, 450, 600][i] }],
    [String(532071 + i), '开心果', party, { 7: [300, 400, 500][i] }, 10],
    [String(532074 + i), '协调', party, { 1229: [200, 300, 400][i] }, 30],
    [String(532080 + i), '开朗', party, { 1001: [100, 200, 200][i], 7: [100, 150, 200][i], 8: [150, 200, 300][i] }],
    [String(532083 + i), '啦啦队', party, { 1229: [300, 400, 500][i], 231: [200, 400, 600][i] }, 10],
    [String(532092 + i), '坚韧', party, { 24: [160, 250, 320][i] }],
  );
}
for (const [id, label, target, attributes, duration] of factorBonuses) {
  extraEffects[id] = { id, label, reference: `pet-builds:factors:${id}`, text: '',
    effects: Object.entries(attributes).map(([attribute, amount]) => ({ kind: 'attribute', target, attribute, amount, duration,
      maxStacks: ['532074', '532075', '532076'].includes(id) ? 3 : undefined })) };
}
export const petExtraEffects = new Map(Object.entries(extraEffects));

// 只合并相同 ID 与已核过的同效果组。普通、优良、卓越不是三种独立团队增益。
const effectGroups = [
  ['50016801', '50063901'], // 同名「受到伤害提高·大」，同为 4% / 16 秒
  ['532065','532066','532067'], ['532071','532072','532073'], ['532074','532075','532076'],
  ['532080','532081','532082'], ['532083','532084','532085'], ['532092','532093','532094'],
  // 彩虹之雨和涟漪同为「受治疗效果提高·小」4%。领域另有防御，二者同时命中时保留领域。
  ['50000202','50000302','50000404','50075201'], ['50007903','50008003','50008102'],
  ['50035701','50035801','50054401'],
  fateTraits, ['50011502','50011602'], ['50093201','50093301'], ['50005701','50009101'],
];
const groupById = new Map(effectGroups.flatMap(group => group.map(id => [id, group[0]] as const)));
export const petEffectGroup = (id: string) => groupById.get(id) ?? id;

/** 从风场生成时起算，单位秒。第 8 秒刷新一次，最后一层在第 12 秒失效。 */
export const windFieldWindows = [2,4,6,8].map((begins,i)=>({begins,seconds:begins+4,count:Math.min(i+1,3)}));
export const isWindField = (id:string) => id==='50012402' || id==='50012502';

/** 同一次特技的领域属性和命中易伤可以有不同期限。 */
export function petDuration(id: string, attribute?: string) {
  const definition = petSkillEffects.get(id) ?? petExtraEffects.get(id);
  return definition?.effects.find(e => e.target.scope !== 'self' && (attribute
    ? e.kind === 'attribute' && e.attribute === attribute : e.kind === 'vulnerability' || e.kind==='resistanceReduction' || e.kind==='mitigationReduction' || e.kind === 'defenseReduction'))?.duration;
}
