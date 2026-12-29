import { resolveHeroFormula, type HeroFormulas } from '../../src/combat/formulas/hero';
import type { DamageComponent } from '../../src/logic/skills';

/** 定弦分句独立绑定。同级其他句子不能借这条规则成为已接入项。 */
const events = new Map<string, { reason: string; links: string[] }>();
function link(key: string, clauses: string[], reason: string, ...links: string[]) {
  for (const clause of clauses) events.set(`${key}:${clause}`, { reason, links });
}
link('104001:1', ['源千代的星携技命中敌方时，可额外获得1层「业火」', '获得「业火」时，自身暴击率提高5%，持续15秒，可叠加6层', '星鸣技命中后接续的普攻，视为从普攻第三段开始'], '入场多一层，按实际获得量叠暴击，星鸣后可选普三', 'chiyoForm', 'mainSkillProgram:10400161', 'continuations');
link('104001:2', ['源千代施放满蓄力重击命中敌方时，可额外获得1枚暗印记与1层「业火」', '满蓄力重击命中敌方后接续的普攻，视为从普攻第三段开始', '普攻第五段鬼手命中敌方后，获得2层「业火」'], '满蓄整次只产一暗，普五协同先扣后回，允许跳到普三', 'chiyoForm', 'continuations');
link('104001:4', ['每消耗1层「业火」，源千代造成的暗属性伤害提高8%，持续15秒，可叠加6层'], '实付后叠暗伤，最多六层', 'chiyoForm', 'mainSkillProgram:10400161');
link('104001:6', ['源千代施放星决技并消耗全部「业火」后，立即获得6层「业火」，施放星决技后点击普攻，视为从普攻第三段开始', '源千代普攻的第三、第四、第五段伤害倍率提高100%'], '按六定弦星决先清再回满估算；普攻三至五段本体读参数21，鬼手不重复翻倍', 'chiyoForm', 'chiyoPatterns', 'continuations');
for (const [key, clause] of [
  ['101003:1', '寒悠悠施放重击时，自身韧性效果提升1级'], ['101007:1', '芃芃施放普攻第四段时，自身韧性效果提升1级'],
  ['107002:1', '米砂施放重击时，自身韧性效果提升1级'], ['109001:1', '施放普攻第四或第五段期间，自身韧性效果提升'],
]) link(key, [clause], '只在对应本体动作期间登记韧性，不加到攻击、破架势或持续增益', 'utilityReport');
link('101003:4', ['寒悠悠施放星鸣技，使全队获得1层「灼灼」效果', '寒悠悠拥有「灼灼」效果时，普攻第五段与精准防御每次命中敌方，自身额外恢复5点星决蓄能'], '星鸣叠灼灼，按命中时已有灼灼逐击回能，不按人数重复恢复', 'mainSkillProgram:10100313', 'contactRecovery');
link('101007:1', ['芃芃获得普攻第四段的被动增益效果时，该增益效果层数翻倍'], '进入一次叠两层，持续连按不重复进入', 'contactEvents', 'mainSkillProgram:10100761', 'applySupportActions');
link('101007:2', ['芃芃施放强化星鸣技后，全队火属性与地属性伤害提高8%，持续24秒'], '按强化的10%再加8%，派生重击或离场星携授权下一次强化星鸣', 'boxing', 'mainSkillProgram:10100712', 'applySupportActions');
link('101007:4', ['芃芃普攻第四段每击命中敌方时，敌方受到的地属性伤害与火属性伤害提高2%，持续24秒，可叠加8层'], '主控逐击叠至八层；支援只按首次命中估算', 'contactEvents', 'mainSkillProgram:10100761', 'applySupportActions');
link('101007:6', ['芃芃的星决技最后一击命中敌方后，额外获得1枚地印记，并使自身攻击力提高15%，持续24秒'], '仅末击产地和加个人攻击，不随前段或目标数放大', '101007120', 'boxing', 'contactEvents', 'mainSkillProgram:10100713');
link('101010:1', ['涂山小玉重击每击命中敌方时，额外获得3点「缘结值」', '「与君结缘」效果期间，自身造成的伤害提高20%'], '普通重击每击8点，达到阈值后激活结缘增伤，强化形态不再积累', 'bond', 'mainSkillProgram:10101061');
link('101010:2', ['涂山小玉施放星携技后，直接获得满层被动增益效果，并额外获得1枚风印记', '天赋技提供的攻击力增幅提升至12%'], '星携本体补一风并将攻击层数设为四，每层12%', 'bond', 'gradedCasts', 'mainSkillProgram:10101061');
link('101010:4', ['「与君结缘」效果期间，涂山小玉每秒恢复3点星决蓄能'], '结缘实际开始或刷新后计十秒内已到达的周期，缺时刻不预付', 'pulseSchedule', 'energyReport');
link('101010:4', ['施放星决技时，获得1枚光印记'], '星决本体施放一次给一光', 'bond', 'gradedCasts');
link('101010:6', ['造成超限伤害时，自身超限会心率提高15%，持续15秒', '「与君结缘」效果期间，自身造成的超限伤害提高30%'], '会心在超限命中后刷新，超限增伤由结缘单独授权', 'mainSkillProgram:10101061', 'bond');
link('101014:1', ['木棺每次施放冲击时，全队恢复2点星决蓄能'], '按实际冲击次数结算；支援第三型周期按主控行前到达的回合', 'contactRecovery', 'supportImpacts', 'energyReport');
link('101014:4', ['兰香子施放星鸣技时，直接召唤木棺第二型，并额外获得1枚冰印记'], '召唤从第二型起始，产冰补足两枚，不重复追加手填值', 'coffinActions', 'inheritedCoffin', 'gradedCasts');
link('101014:6', ['兰香子天赋技提供的全队全属性伤害增幅额外提高10%'], '单层基础上限后再加十个百分点，召唤与升级各计一次', 'coffinBonus', 'preparedSkills', 'mainSkillProgram:10101461');
link('102001:1', ['「意志」效果的持续时间变为永久', '「意志」效果触发精准防御或完美招架时，敌方受到的风属性伤害提高15%，持续15秒'], '永久仅取消等待时限，防御后仍移除，风易伤另计15秒', 'willTriggers', 'willProgram');
link('102001:4', ['「意志」效果触发精准防御或完美招架时，使主控角色的攻击力提高10%，持续24秒'], '实际防御后加主控攻击24秒，重复刷新', 'willProgram');
link('102001:6', ['「意志」效果触发精准防御或完美招架时，提供的增益效果获得强化，攻击力提高至15%'], '替代四定弦的10%，不是相加', 'willProgram');
link('103002:1', ['红宝石施放星携技或消耗印记后一段时间内，强化普攻连段视为从第七段开始计算，且自身暴击伤害提高20%，持续15秒'], '星携或实付后跳段，跳段暂沿用暴伤15秒时限', 'ruby', 'rubyFollow', 'mainSkillProgram:10300261');
link('103002:2', ['星决技消耗的每枚印记所提供的无限弹药时间提高2秒'], '按本次星决每实付一枚七秒计算，至多两枚', 'ruby');
link('103002:2', ['红宝石的星决技最后一击命中敌方后，自身攻击力提高10%，持续30秒'], '两套播放器均在第300帧爆炸注入攻击提升，随后四击受益', '103002184', '103002420', 'contactEvents', 'mainSkillProgram:10300261');
link('103002:4', ['「红温」星决技可额外获得3层，效果至多可叠9层，且每层额外使自身造成的伤害提高2%'], '红温上限替换为九层，星决一次填满', 'mainSkillProgram:10300261');
link('103002:6', ['本场战斗中，红宝石每次进行强化普攻后，自身防御穿透提高0.6%，可叠加50层，持续至战斗结束'], '按已执行的每段强化普攻末击后叠一次，最多50层', 'contactEvents', 'mainSkillProgram:10300261');
link('107001:1', ['西芙莉雅造成的超限伤害提高12%'], '入场后只加超限乘区', 'compileAxisEffects:10700161');
link('107001:1', ['星鸣技命中敌方时，获得1枚风印记'], '同次星鸣本体只获一风，不按露米追加', 'symphoriaActions', 'gradedCasts');
link('107001:2', ['西芙莉雅普攻期间的移动射击也可叠加「风语」效果', '获得「风息」效果时，超限强度提高150点，持续15秒'], '移动射击进入累计，风息触发后加固定强度，不当成百分比', '107001186', 'symphoriaActions', 'compileAxisEffects:10700161');
link('107001:6', ['西芙莉雅每次重击命中敌方时，超限会心率提高5%，持续20秒，可叠加4层'], '重击本体逐击叠加至四层', 'compileAxisEffects:10700161');
link('107002:1', ['米砂施放普攻第四段、重击时，赋予敌方「荆棘」效果，可叠加2层'], '对应攻击框注入一层，按同帧攻击后生效估算，不按多组多击叠满', 'contactEvents', 'mainSkillProgram:10700201', 'applySupportActions');
link('107002:2', ['米砂施放普攻第四段、重击或精准防御反击时，使敌方受到的木属性与风属性伤害提高15%，持续24秒'], '三招同用107002279，按目标属性63、65各扣1500计入风木抗性，持续24秒，与荆棘减防独立', 'mainSkillProgram:10700201', 'applySupportActions');
link('107002:4', ['米砂星决技消耗印记后提供的全队木属性与风属性伤害增幅额外提高16%'], '仅实付分支，生命缩放上限后额外加16个百分点', 'scaleSupport', 'preparedSkills', 'mainSkillProgram:10700213');
link('107002:6', ['拾取「灵木之种」后，全队恢复的星决蓄能提升至2点'], '按实际拾取颗数替换每颗回能，不按生成量', 'seedReceipt', 'energyReport');
link('107003:1', ['自身架势破坏效率提高20%', '阿比施放星携技后，自身韧性效果提升1级，且受到的伤害降低80%，持续8秒'], '常驻效率与星携八秒减伤、韧性分开，均不作为增伤', 'mainSkillProgram:10700321', 'utilityReport');
link('107003:4', ['阿比的攻击命中敌方后，自身恢复15点星决蓄能，20秒内至多触发1次'], '命中触发，缺时刻只确认首次；支援按入场命中', 'contactRecovery', 'supportRecovery');
link('108001:2', ['忒拉拉施放星鸣技时，额外获得1枚风印记'], '星鸣施放给一风，不由同页合击触发', 'ignite', 'gradedCasts');
link('108001:2', ['获得「炽腾」效果时，自身攻击力提高8%，持续15秒'], '实际获得炽腾时刷新个人攻击', 'ignite', 'mainSkillProgram:10800161');
link('108001:4', ['忒拉拉派生重击的连续戳刺每击命中敌方时，自身额外恢复1点星决蓄能'], '仅两组连续戳刺逐击回能，支援按全中估算', '108001185', '108001187', 'contactRecovery', 'supportRecovery');
link('108001:4', ['最后一段命中敌方时，自身防御穿透提高20%，持续24秒'], '只按派生重击最后一段命中', '108001186', 'contactEvents', 'mainSkillProgram:10800161');
link('108001:6', ['忒拉拉每次获得「炽腾」效果时，自身超限强度提升4%，可叠加3层，持续24秒'], '每次获得叠一层，不因派生重击付款再触发', 'ignite', 'mainSkillProgram:10800161');
link('108002:1', ['「智慧之灵」在场时间延长至20秒'], '延长召唤攻击，暴击父增益两档均按24秒估算，不自动增加充能', 'utilityReport', 'mainSkillProgram:10800212', 'transferWindow');
link('108002:2', ['璐璐卡施放重击时，自身受到的伤害降低70%'], '动作限定减伤，不作为输出乘区', 'mainSkillProgram:10800201');
link('108002:2', ['获得璐璐卡星携技治疗的主控角色，恢复5点星决蓄能'], '活力之灵实际治疗时主控回能，已等首跳不重复', 'pulseSchedule', 'energyReport');
link('108002:4', ['「活力之灵」每次治疗时，璐璐卡自身额外恢复1点星决蓄能'], '活力之灵计时治疗按来源另回一点，不发给全队', 'pulseSchedule', 'energyReport');
link('108002:6', ['璐璐卡天赋技提供的暴击伤害增幅额外提高30%'], '生命缩放后追加30个百分点，仅在星携治疗后', 'scaleSupport', 'mainSkillProgram:10800261', 'preparedSkills');
link('108003:1', ['拥有「蓄电」效果时施放蓄力重击第三段，每有1支箭矢命中敌方，使自身额外恢复2点星决蓄能'], '按三箭全中恢复六点，放电不重复回能', 'electricActions', 'contactRecovery', 'supportRecovery');
link('108003:4', ['下次施放蓄力重击后，全队超限强度提高15%，持续24秒'], '星决后首次有效蓄力释放时消耗许可，不按球体放电重复触发', 'contactEvents', 'mainSkillProgram:10800313', 'applySupportActions');
link('108003:6', ['拥有「蓄电」效果时，自身雷属性伤害提高20%'], '星鸣或星决后取得蓄电，满蓄后移除', 'electricActions', 'mainSkillProgram:10800301');
link('108005:6', ['星鸣技提供的使敌方所受伤害提高的效果，提升至20%'], '仅持技能盾且末击实付，替换基础10%', 'shield', 'mainSkillProgram:10800512', 'preparedSkills');
link('108005:6', ['星携技提供的攻击力增幅，提升至卡塔露基础防御力的40%'], '离场持盾，公式2052按来源自身常驻防御40%给主控固定攻击', 'inheritedShield', 'applySupportActions');
link('109001:1', ['末音造成的雷属性伤害提高25%'], '仅本人入场时授予', 'mainSkillProgram:10900161');
link('109001:2', ['末音造成超限伤害时，自身超限强度提高20%，持续15秒，并恢复3点星决蓄能'], '按实际超限命中刷新个人强度和回能', 'mainSkillProgram:10900161', 'contactRecovery', 'supportRecovery');
link('109001:4', ['末音消耗风印记或雷印记时，对应的属性伤害增幅提高20%，持续10秒'], '分别读取实际支付的属性，不互相代替', 'mainSkillProgram:10900161');
link('109001:6', ['末音消耗雷印记时，超限会心率提高20%，持续12秒', '获得「璀璨」效果时，自身超限强度提高10%，持续8秒，可叠加3层', '施放星决技后，清空该增益效果层数'], '实付雷给会心，璀璨另叠强度，星决只清强度层数', 'radiance', 'mainSkillProgram:10900161');
link('109002:1', ['夏儿施放重击第二型时，最后一段攻击将追加1次连击，造成200%攻击力的伤害，该伤害跟随普通攻击技能等级成长'], '投枪末击追加四击加一击，按普攻等级覆盖，不同时计入副本', 'compileCourage', '109002420', '109002421');
link('109002:1', ['自身重击的暴击率提高10%'], '只在重击快照中生效', 'mainSkillProgram:10900261');
link('109002:2', ['夏儿获得「勇毅」效果时，还会使自身获得10%的光属性伤害增幅，持续15秒'], '获得勇毅后刷新个人光增伤', 'courage', 'mainSkillProgram:10900261');
link('109002:4', ['夏儿的重击伤害提高10%'], '重击专属伤害加成，不改动作倍率', 'mainSkillProgram:10900261');
link('109002:6', ['夏儿造成的伤害提高20%', '攻击架势被破坏的敌方时，自身造成的伤害额外提高20%'], '常驻与破架势状态分开，恢复架势清除额外部分', 'mainSkillProgram:10900261');
link('111001:1', ['法兰塔施放星决技或星鸣技后，自身必定触发追击，持续20秒，至多可触发6次'], '主控按20秒六次，支援星鸣按至多两轮，入场追击独立', 'wing', 'preparation', 'actionRoutes');
link('111001:6', ['每层持续时间独立计算'], '主控按同属性命中层逐个到期；准备阶段无绝对时刻，交接统一按剩余20秒估算', 'mainSkillProgram:11100113', 'createBattle', 'transferWindow');
link('112001:1', ['姬瑟贝露施放星携技后，自身架势破坏效率提高20%，持续15秒'], '只在入场本体施放时生效，不是反击或全队效果', 'mainSkillProgram:11200121');
link('112001:1', ['星鸣技后一定时间内长按攻击键施放重击，可施放重击第三型'], '星鸣后可选第二或第三型，按紧接前置估算', 'derivedHeavy', 'heavyRoutes');
link('112002:2', ['艾妮丝施放星鸣技后，可派生重击第二型'], '紧接星鸣授权一次，首击后光易伤，结束治疗', 'healingOverload', 'actionRoutes', 'mainSkillProgram:11200201');
link('112002:6', ['艾妮丝的星决技触发超限伤害后，提供的全队重击伤害增幅提升至30%，全队各恢复8点星决蓄能'], '按实付超限触发，增益替换而非叠加，回能按一次超限', 'mainSkillProgram:11200213', 'supportRecovery', 'contactRecovery');
link('199001:1', ['施放星鸣技或派生重击时，每击命中敌方时，自身恢复1点星决蓄能'], '按本体逐击，突刺不另计', 'contactRecovery', 'supportRecovery');
link('199001:2', ['进入战斗后，每5秒恢复2点星决蓄能'], '从入场算已过的完整五秒，不预付未到达的周期', 'energyReport');
link('199001:2', ['施放星鸣技后，自身获得「星临时刻」效果：全属性伤害提高15%，持续24秒'], '星鸣激活个人全属性伤害，与敌方易伤分开', 'mainSkillProgram:19900112');
link('199001:4', ['天赋技提供的全属性伤害增幅提高至20%', '「辉映」效果提供的全队防御穿透效果提高至15%'], '星鸣命中后降低目标十项属性抗性各20%；辉映单独替换为15%穿透', 'mainSkillProgram:19900161', 'mainSkillProgram:19900112', 'preparedSkills');
link('199001:6', ['星决技第一击命中敌方后，恢复5点星决蓄能'], '主控只认星决首击元素，支援按星决完整命中计一次', '199001071', 'contactRecovery', 'supportRecovery');
link('199003:1', ['诺诺重击蓄力过程中以及施放重击时，自身受到的伤害降低20%'], '仅重击动作减伤，不推断实际受击值', 'mainSkillProgram:19900301');
link('199003:2', ['诺诺施放星携技后，获得2枚地印记，自身架势破坏效率提高20%，持续15秒'], '仅入场本体产地并提高个人效率', 'charged', 'gradedCasts', 'mainSkillProgram:19900321');

link('107002:2', ['米砂施放星决技后，可快速施放下一次重击'], '排轴用播放器1，七击与衔接窗口均提前31帧；毕业搭配沿用录入时刻，不自动补攻击', 'seedActions');
link('108003:4', ['米蒂施放星决技后，大幅缩短下次重击的蓄力时间'], '星决起手授予首次蓄力许可，满蓄清除有直接证据，其余按正文估算；与蓄电分开', 'electricActions', 'isElectricRelease');

/** 用编译出的可执行组件反查同级公式，比较相邻定弦的增量，而不是用六定弦总量倒推每档。 */
const actions: Record<string, string> = { 星鸣技: '12', 星决技: '13', 重击: '01', 强化普攻: '01', 追击: '01', 重击第二型: '01' };
export function gradeMechanism(id: string, level: string, clause: string, formulas: HeroFormulas,
  compiled: Map<string, { damage: DamageComponent[] }>) {
  const event = events.get(`${id}:${level}:${clause}`);
  if (event) return { status: '操作假设' as const, ...event };
  const match = /(?:星鸣技|星决技|强化普攻|追击|重击第二型|重击)的?伤害倍率提高(\d+)%$/.exec(clause);
  if (!match) return;
  const action = match[0].split(/的?伤害倍率/)[0], grade = Number(level), delta = Number(match[1]) * 100;
  const skill = id + actions[action], links = new Set<string>();
  for (let rank = 1; rank <= 12; rank++) {
    const rows = compiled.get(`skill:${skill}:${rank}`)?.damage;
    if (!rows) return;
    let found = false;
    for (const d of rows) {
      if (d.reference || d.inactiveVariant || !d.nativeElementId || !d.nativeSkillId || d.mark || d.secondary) continue;
      if (action === '追击' ? d.nativeAction !== '追击' && d.tag !== '追击'
        : action === '强化普攻' ? !d.rubyStage && d.nativeAction !== '强化普攻' && !d.nativeLabel?.includes('爆发普攻')
          : action === '重击第二型' ? d.block !== '10900201:3' : d.category !== action) continue;
      const ref = { skillId: d.nativeSkillId, elementId: d.nativeElementId, level: rank };
      const current = resolveHeroFormula(formulas, ref, grade), prior = resolveHeroFormula(formulas, ref, grade - 1);
      if (current?.kind !== 'damage' || prior?.kind !== 'damage' || current.gradeBonusBp === prior.gradeBonusBp) continue;
      if (current.gradeBonusBp - prior.gradeBonusBp !== delta) return;
      links.add(`${d.nativeSkillId}:${d.nativeElementId}`);
      found = true;
    }
    if (!found) return;
  }
  return { status: '推导' as const, reason: `十二档均找到定弦倍率增量${delta}基点的组件，仅覆盖列出的原生元素，不证明所有动作归属`, links: ['resolveHeroFormula', ...links] };
}
