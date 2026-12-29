import { ruleSources } from './rule-sources.mjs';
import { preparedEvidence } from './prepared-evidence';
import { gradeEvidence } from './support-grade-evidence';
import { mechanismEvidence } from './mechanism-evidence';
import { gradeMechanism } from './grade-mechanisms';
import { referenceGap } from '../../src/combat/engine/actionEvidence';
import { readBatch } from './combat-data.mjs';
import { propertyProfiles } from '../../src/data/combatRules';
import type { PetSkillsMap, PetSkill } from '../../src/logic/team';
import { mutableFactors, type PetBuildData } from '../../src/logic/petBuild';
import { petPayment } from '../../src/combat/rules/petPayment';
import type { HeroFormulas } from '../../src/combat/formulas/hero';
import { AXIS_AFFIXES, AXIS_SETS, AXIS_SOULS } from '../../src/combat/rules/axisEffects';
import { criticalRules, staticSouls } from '../../src/combat/rules/gear';
import { petSkillEffects, petExtraEffects } from '../../src/logic/petEffects';
import { petOpeningIds } from '../../src/combat/rules/petOpening';
import { petCondition } from '../../src/combat/rules/petConditions';
import { techniqueFactorIds } from '../../src/combat/rules/petFactors';
import { petHitNotes, techniqueParts } from '../../src/combat/rules/petHits';
import { petStates } from '../../src/combat/rules/petStates';
import { petAilmentIds, petProcIds } from '../../src/combat/rules/petSecondary';
import type { DamageComponent, HealComponent } from '../../src/logic/skills';

interface Compiled { damage: DamageComponent[]; heal: HealComponent[] }
interface SourceRecord {key:string;clauses:string[];owners:string[];fields:unknown[]}
type Batch = ReturnType<typeof readBatch> & {
  'hero-formulas':HeroFormulas & {passiveRecovery:Record<string,{row:number;el:number;formula:number}>};
  'pet-skills':PetSkillsMap;
  'pet-builds':PetBuildData;
};
type Status = '交叉核对' | '推导' | '操作假设' | '待确认' | '未覆盖' | '明确不适用' | '正文回退' | '配置冲突';
interface Evidence { status: Status; reason: string; links?: string[] }
const record = (status: Status, reason: string, links?: string[]): Evidence => ({ status, reason, links });

/** 标记证据能支持的最小结论。存在同 ID 的规则，不代表它处理了正文中每一句。 */
export function ruleEvidence(compiled: Map<string, Compiled>, mainSources: Set<string>) {
  const batch = readBatch() as Batch;
  const sources:Map<string,SourceRecord> = ruleSources(batch);
  const formulas: HeroFormulas = batch['hero-formulas'];
  const pets = new Map<string, PetSkill>(Object.values(batch['pet-skills'] as PetSkillsMap).flatMap(p => p.skills.map(s => [s.id, s] as const)));
  const sourcesById = new Set([...petSkillEffects.keys(), ...petExtraEffects.keys(), ...petOpeningIds]);
  const builds = batch['pet-builds'] as PetBuildData;
  const profiles = Object.values(builds.pets);
  const innate = new Set(profiles.flatMap(p => p.innate));
  const shiny = new Set(profiles.flatMap(p => p.shiny));
  const learned = new Set(profiles.flatMap(p => mutableFactors(builds, p).map(f => f.id)));
  function classify(key: string, clause: string): Evidence {
    const [kind, id, level] = key.split(':');
    const { owners, fields } = sources.get(key)!;
    if (kind === 'factor' && fields[4] === 6 && !shiny.has(id)) {
      const conflict = ['533801', '533812', '533814', '533819'].includes(id) ? '，正文与静态值另有冲突' : '';
      return record('明确不适用', `当前无物种闪光池可选${conflict}，不计入配装`, ['selectedFactors', 'specialDna']);
    }
    if (!clause) return record('明确不适用', '空白占位');
    if (kind === 'skill' && clause === '切换主控角色时不打断该技能施放') {
      return record('明确不适用', '当前单主控轴没有中途切换操作；队友按准备期完整动作交接，不凭该句增加施放次数');
    }
    if (kind === 'skill' && /^被动技能\d+$/.test(String(fields[1]))) {
      const primary = `skill:${owners[0]}61:${level}`;
      const same = JSON.stringify(sources.get(primary)?.clauses) === JSON.stringify(sources.get(key)?.clauses);
      if (same) return record('明确不适用', '同级天赋副本，不重复执行', [primary]);
      if (key === 'skill:10800262:1' && clause.includes('上限不超过15%') && sources.get(primary)?.clauses.some(c => c.includes('上限不超过30%'))) {
        return record('配置冲突', '璐璐卡按主天赋30%上限，15%副本不重复触发。', [primary, 'scaleSupport']);
      }
      return record('待确认', '副本与天赋正文冲突，保留主天赋', [primary]);
    }
    if ((kind === 'skill' && owners[0] === '199002') || (kind === 'grade' && id === '199002')) {
      return record('明确不适用', '星临者同属性外观，已单独校验', [key.replace('199002', '199001')]);
    }
    if ((kind === 'skill' && ['10800212', '10900112'].includes(id) || kind === 'grade' && id === '101003' && level === '2')
      && clause.includes('星鸣技可充能2次')) return record('操作假设', '支援按两次充能均可用分次施放，不追加冷却刷新次数', ['gradedCasts']);
    if (kind === 'skill' && id === '10700212' && clause.includes('拾取后，全队恢复')) return record('操作假设', '主控拾取和支援实际拾取按同一来源计算，全队恢复，六定弦替换为2点', ['seedReceipt', 'energyReport']);
    if (kind === 'skill' && id === '11200113' && clause.includes('12秒内破坏敌方架势')) return record('操作假设', '星决本体命中后12秒内主控明确破坏架势，下一击起生效15秒；支援本人星决末击明确破坏按交接时生效，其他无时刻不预付', ['addBreakReward', 'transferReactions', 'breakAfterHit', 'ultimateBreak']);
      if (kind === 'skill' && id === '10800213' && /勇气之灵|降临|啃咬|撕裂|冰锥/.test(clause)) return record('操作假设', '毕业搭配按录入攻击；排轴第180帧生成勇气之灵，持续40秒，同优先级轮换估算，重召替换。啃咬首击第54帧，冰锥按120毫秒间隔和同程飞行估算。降临产冰不可反付，嘲讽不折算伤害', ['spiritActions', 'compileSummons', 'spiritCycle']);
    if (kind === 'skill' && id === '10700112' && clause.includes('冷却时间增加到18秒')) {
      return record('操作假设', '基础3秒，记录星鸣本体攻击才按18秒估算，露米、合击及实付超限不重复计施放', ['echoReport']);
    }
    if ((kind === 'skill' && id === '10700361' || kind === 'grade' && id === '112001' && level === '4') && clause.includes('架势被破坏效率')) {
      return record('操作假设', '阿比重击刷新，姬瑟贝露按同一目标实付超限命中至多3层；与自身效率、已破架势增伤分开', ['targetStagger']);
    }
    if (kind === 'skill' && id === '11200101' && clause.includes('「怪力」')) {
      return record('操作假设', '第二型按满蓄终结元素、第三型按完整正文行命中后生效，提前释放无效；只提高架势破坏效率', ['jessieFullHit', 'mainSkillProgram']);
    }
    if ((kind === 'skill' && ['10100701', '10800561', '10900113', '11200161'].includes(id)
      || kind === 'grade' && ['107003', '109002', '112002', '199003'].includes(id)) && clause.includes('星鸣技冷却时间')) {
      return record('操作假设', '按已执行动作登记星鸣冷却调整，限次无时间戳只计首次，不推断额外充能或实际剩余时间', ['echoReport']);
    }
    if (kind === 'grade' && id === '108001' && level === '1' && clause.includes('生命值上限80%')) {
      return record('操作假设', '已有生命值高开关按整轴满足80%门槛估算，攻击力提高12%，不并入基础值', ['computeStats:highHealth']);
    }
    if (kind === 'grade' && id === '111001' && level === '2' && clause.includes('护盾')) {
      return record('操作假设', '入场和连按追击共享10秒限制，仅首次有效命中得自身盾；以常驻生命上限10%估算，不代表当前生命或实际吸收', ['11100132', 'shieldReport']);
    }
    if (kind === 'grade' && id === '108005' && ['1', '2', '4'].includes(level) && clause.includes('护盾')) {
      return record('操作假设', '只按卡塔露技能盾生效，持盾增益不因多盾共存翻倍；不模拟破盾时间', ['skillShield', 'shieldBenefits', 'inheritedShield']);
    }
    if (kind === 'grade' && id === '199008' && level === '1' && clause.includes('「喵喵连击」')) {
      return record('操作假设', '支援星决后离场，按24秒内主控本体每击追加3%主控攻击力真伤，不含召唤和附伤', ['inheritedCombo', 'applyInheritedCombo', '199008403']);
    }
    if (kind === 'grade' && id === '199008' && level === '2' && clause.includes('枫糖自身攻击力')) {
      return record('操作假设', clause.includes('额外受到') ? '准备期按法阵已触发爆炸；主控十秒内限一次，排轴按触发后子动作第55、58、61、64帧各一击'
        : '主控与支援均在获得连击时按枫糖常驻攻击力的8%提供固定攻击，星鸣不续期', ['inheritedCombo', 'mapleActions','mapleAttackBonus']);
    }
    if (kind === 'grade' && id === '107001' && level === '4' && clause.includes('消耗风印记时')) {
      return record('操作假设', '主控和支援均按星决本体先结清风木，再产木、付木；满仓溢出仍需付款', ['extraWood', 'supportPlans:onSpend']);
    }
    if (kind === 'grade' && id === '112001' && level === '2' && clause.includes('派生重击命中敌方后')) {
      return record('操作假设', '星携入场、完美招架、星鸣和派生重击均在本体首击后按一次施放一层估算，最多三层，仅本人受益', ['mainSkillProgram', 'derivedHeavy']);
    }
    if (kind === 'grade') {
      const transfer = gradeEvidence(id, level, clause);
      if (transfer) return record('操作假设', `支援：${transfer}；假设已触发效果未到期`, ['supportGrades', 'checkSupportGrades']);
    }
    if (kind === 'grade' && id === '101008') {
      if (['2', '4'].includes(level) && clause.includes('阴阳聚气')) return record('操作假设', '二定弦入场获得聚气与个人暴击；四定弦聚气时自身防御和暴伤提高，不移交', ['balance', 'mainSkillProgram']);
      if (level === '6' && clause.includes('强化重击伤害倍率提高35%')) return record('推导', '四段地光与四个持印替换元素按客户端槽21加成3500基点，不影响普通重击', ['10100843', 'compileBalance']);
    }
    if (kind === 'grade' && id === '101010' && level === '6' && /至多可消耗2枚风印记|若消耗2枚风印记/.test(clause)) {
      return record('操作假设', '主控与支援均允许特殊重击付一或两风，只有实际付两枚后才返一枚，同一动作不可重复支付', ['gradedSpecialHeavy', 'bond', 'extendSupport']);
    }
    if (kind === 'grade' && id === '108002' && level === '4' && clause.includes('直接施放重击第三段蓄力攻击')) {
      return record('操作假设', '支援星决后仅接一次，时间窗口未实测', ['actionRoutes:waterFinal']);
    }
    if (kind === 'grade' && id === '101003' && level === '1' && clause.includes('被引爆「焰火」')) {
      return record('操作假设', '引爆后同一目标获得火易伤，重复引爆按刷新估算', ['fireworkActions', 'actionRoutes:fireworkChain']);
    }
    if (kind === 'skill') {
      if (id === '10101021' && /派生.*特殊重击/.test(clause)) return record('操作假设', '极限反击后允许长按，按当前结缘状态选择重击形态', ['bond', 'continuations']);
      if (id === '10900113' && clause.includes('刷新星鸣技和星携技')) return record('操作假设', '刷新星鸣与星携，不预付后续切换或额外施放', ['echoReport']);
      if (id === '10900121' && clause.includes('可派生星鸣技追击')) return record('推导', '入场派生使用所选星鸣等级，保留原来入场追击的轴键', ['109001302', 'radianceWindows', 'compileSkills']);
      if (id.startsWith('104001')) {
        if (/切换主控角色时不打断|蓄力所需时间减少|无敌状态|跳起时按攻击键|格挡敌方/.test(clause)) {
          return record('操作假设', '极限反击后可接跃击；蓄力加快、切换和无敌不额外折算伤害或自动改写间隔', ['utilityReport', 'continuations']);
        }
        if (/业火|鬼手|普攻第三段|获得[12]枚暗印记/.test(clause)) return record('操作假设', '手动添加鬼手，每次实付一层业火；两暗选择同级强化分支，不扣暗印。命中产印由编辑器及支援准备处理', ['chiyoForm', 'chiyoPatterns', 'suggestedProduction']);
        if (/攻击力的|二段蓄力/.test(clause) && compiled.get(key)?.damage.some(d => d.formula)) {
          return record('操作假设', '同级暗伤公式逐组取值，按播放器判定逐组校验，普三按四次连按、满蓄与星决按默认播放器全中估算', ['chiyoPatterns', 'resolveHeroFormula']);
        }
      }
      if (id === '11200261' && clause === '生命值低于50%的角色受治疗时，治疗效果提高30%') {
        return record('操作假设', '使用受益者最近一次明确提供的生命比例，低于50%独立乘算30%，不以主控开关代替全队', ['healingReport', 'beforeAction.hp']);
      }
      if (/^【星携技】(?:入场|离场)时触发$/.test(clause)) {
        return record('操作假设', '准备期每位队友仅按一次入场或离场，主控按实际录入本体；反击与派生不重复切换', ['carryPhase', 'checkSupportMarks', 'echoReport']);
      }
      const skill = compiled.get(key);
      const rows = skill?.damage.filter(d => d.sourceText.includes(clause) || (d.mark && clause.includes(d.sourceText))) ?? [];
      const links = rows.map(d => d.key);
      const heals = skill?.heal.filter(h => h.sourceText.includes(clause)) ?? [];
      if (heals.length) {
        if (id==='10800222' && heals[0].evidence?.elementId===108002071) return record('交叉核对','离场星携第52帧生成480066，战场物施放48006601，治疗108002071六次、公式2053倍率3%；启动延迟与来源面板索引仍为估算',['compileHealing','vitalityTimes','pulseSchedule']);
        if (heals.every(h => h.evidence)) return record('交叉核对', '治疗倍率、基准与正文次数；生效顺序仍按估算', heals.map(h => h.key));
        const basis = heals.map(h => `${h.trigger} ${h.basis}×${h.ratio}%${h.interval ? `，每${h.interval}秒共${h.ticks}次` : ''}`);
        if (heals.every(h => h.trigger && h.ratio > 0 && (h.ticks ?? 0) > 0)) {
          return record('正文回退', `按治疗正文与已发生的动作结算：${basis.join('；')}。不推断额外帧窗。`, [...heals.map(h => h.key), 'healingReport']);
        }
        return record('待确认', '缺少治疗触发类型、次数或倍率', heals.map(h => h.key));
      }
      if (['10700312', '10700321', '11200112', '11200113', '11200121'].includes(id) && /派生(?:特殊)?重击第[二三]型/.test(clause)) {
        return record('操作假设', '主控和支援共享派生窗口；支援只在入场、星鸣或星决对应动作后接一次，满蓄实付与星决分账', ['heavyRoutes', 'derivedHeavy']);
      }
      const transfer = preparedEvidence(id, clause);
      if (transfer) return record('操作假设', `支援：${transfer}。实际生效时点待核`, [...links, 'preparedSkills', 'checkPreparedSkills']);
      if (id === '10800322' && /格挡成功后，射出1支箭矢|共造成[\d.]+%攻击力的雷属性伤害/.test(clause)) {
        return record('操作假设', '精准防御箭命中后只派生一组同级十二跳，独立于蓄力球，不重复施放星携或触发格挡', ['compileElectric', '108003024', '108003026']);
      }
      if (id === '10800301' && /生成弱?闪电球|每次放电|赋予被命中的敌方1层「追猎」/.test(clause)) {
        return record('操作假设', '弱球六跳、强球十二跳；蓄电满蓄力按三箭全中后追猎三层、三个球估算，额外两箭不复制直伤。放电不算新的重击命中', ['electricActions', 'heavyContact', '108003127', '108003129']);
      }
      if (['10800312', '10800313'].includes(id) && clause.includes('获得「蓄电」效果')) {
        return record('操作假设', '星鸣、星决只刷新蓄电，由下一次满蓄力消耗；不按经过时间自动刷新', ['electricActions', 'chargedArrow']);
      }
      if (id === '10900201' && /至多六段多段攻击|普攻第六段|命中敌方后，可获得1枚水印记/.test(clause)) {
        return record('操作假设', '第二段跨播放器衔接，六段23击。末段起手获得勇毅，第26帧第四击产水，连续输入按窗口起点估算', [...links, 'groupedHits', 'courage', '10900205']);
      }
      if (['10900201', '10900221'].includes(id) && clause.includes('可直接施放普攻第五段')) {
        return record('操作假设', '仅在入场或投枪结束后可直接接第五段；支援只排一轮入场接普五、普六，不循环', ['courage', 'actionRoutes:summerFinish']);
      }
      if (id === '10900201' && clause.includes('投枪伤害提高')) {
        return record('操作假设', '普六勇毅不独立授权强化倍率，须持两水或两光；技能后8秒内改用高档，不叠加两档', ['compileCourage', '109002377', '109002394', '109002439']);
      }
      if (['10900212', '10900213'].includes(id) && clause.includes('自身获得「勇毅」效果')) {
        return record('操作假设', '只由本体开启投枪与持印强化窗口，勇毅重复获得只刷新，不增加次数', ['courage']);
      }
      if (id === '10800101' && clause.includes('至多五段多段攻击')) {
        return record('操作假设', '按连续输入共25击估算，第五段第56帧的消费包两路共用一次判定，未断言实际全中', [...links, 'groupedHits', '108001120','108001293']);
      }
      if (id === '10800101' && /可触发1次派生重击|消耗1枚火印记，造成1次超限伤害/.test(clause)) {
        return record('操作假设', '普五实付授予或刷新一次炽腾，派生重击可另付一次但不再给许可；支援星鸣后至多一轮普攻', ['ignite', 'igniteWindows', '10800105', '10800110']);
      }
      if (['10800112', '10800113'].includes(id) && clause.includes('获得「炽腾」效果')) {
        return record('操作假设', '只按星鸣、星决本体各施放一次取得炽腾，非合击或超限；不按经过时间追加许可', ['ignite', 'igniteWindows', 'mainSkillProgram']);
      }
      if (id === '10800161' && clause.includes('恢复3点星决蓄能')) {
        return record('操作假设', '每次获得炽腾按个人恢复3点，防御只给自身，不把自疗移交给主控', ['energyReport', 'mainSkillProgram']);
      }
      if (id === '10100801' && clause.includes('至多四段的强化重击')) {
        return record('操作假设', '聚气后按四个播放器各自时长依次释放，每段地光组共用一次施放；第四段地伤116和117分别按1、2击，混合攻击组的接触顺序仍为估算', [...links, 'balance', 'actionRoutes:balanceChain']);
      }
      if (['10100812', '10100813'].includes(id) && clause.includes('获得「阴阳聚气」效果')) {
        return record('操作假设', '星鸣或星决施放后可用，按15秒未到期估算，不由星结合击开启', ['balance']);
      }
      if (['10100801', '10100813'].includes(id) && clause.includes('拥有2枚及以上地印记或2枚及以上光印记')) {
        return record('操作假设', '判断包所在行检查地、光库存。星决第208帧先产地，第214帧再检查；首发七次接触按近身同批估算', ['compileBalance', 'balance']);
      }
      if (id === '10100861' && clause.includes('强化重击命中敌方时')) {
        return record('操作假设', '仅强化组命中后逐层增加自身穿透，最多三层，按15秒未过期估算', ['enhancedHeavy', 'mainSkillProgram']);
      }
      if (id === '10101001' && clause.includes('普攻第五段命中敌方时，获得1枚风印记')) {
        return record('操作假设', '普通形态第五段命中产一风；支援限入场后一轮，不按重复命中或人数放大', ['101010099', 'bond', 'bondWindows']);
      }
      if (id === '10101013' && /获得「与君结缘」|刷新效果持续时间/.test(clause)) {
        return record('操作假设', '星决直接获得或刷新结缘，不按缘结值达到100额外产风；无时间戳不补周期回能', ['bond', 'bondWindows', 'energyReport']);
      }
      if (id === '10101001' && /每击命中敌方时，获得5点|「缘结值」满100点|不再获得「缘结值」|^获得2枚风印记$/.test(clause)) {
        return record('操作假设', '普通重击每击5点，一定弦另加3点；仅达到100的那一击后进入结缘并按产风2枚估算，强化形态不再累计', ['bond']);
      }
      if (['10101001', '10101021'].includes(id) && clause.includes('至多获得40点「缘结值」')) {
        return record('操作假设', '仅在特殊重击或完整招架末击按正文上限获得40点，不按目标数、投射物数重复发放', ['bond']);
      }
      if (['10900121', '10900112'].includes(id) && clause.includes('追击后可派生普攻第四段')) {
        return record('操作假设', '入场与两次充能各有一个追击窗口；只在选择追击后接普攻第四段，不按追击重复施放本体', ['radianceWindows', 'replayCasts']);
      }
      if (id === '10900101' && clause.includes('第五段攻击命中后，获得1枚雷印记')) {
        return record('操作假设', '第五段第47帧的产印与普四消费均检查璀璨，按当时仍有效才获得雷印记，不为同轮追击或第四段预付', ['109001117','109001049','109001270','102100','radianceWindows']);
      }
      if (['19900101', '19900112'].includes(id) && clause.includes('可派生突刺')) {
        return record('操作假设', '派生重击和星鸣均可转普攻播放器1，第9帧判定；按触发技能所选等级估算，不重复施放、复制或触发一定弦回能', [...links, 'traveler', '199001075']);
      }
      if (id === '19900101' && clause.includes('第四/五段普攻后')) {
        return record('操作假设', '紧接普攻四或五，支援仅排一轮，派生重击按九击全中；辉映与星鸣刷新不叠加', ['traveler', 'travelerHeavy', '199001151', '199001152']);
      }
      if (rows.some(d => d.mark)) return record('操作假设', '动作前置及同次施放各属性费用受限，按实付结算；固定费用不足不扣部分', links);
      if (['10100313', '10200113'].includes(id) && clause.includes('至多获得3枚')) return record('操作假设', '支援按全中上限估算并对照0至3枚；编辑轴只在完整动作末段建议产印', ['cappedUltimate']);
      if (id === '10100312' && clause.includes('赋予敌方「焰火」') || id === '10100301' && clause.includes('蓄力可对敌方造成两段重击')
        || id === '10100361' && /引爆「焰火」后|切换主控角色时可继承/.test(clause)) {
        return record('操作假设', '只在同目标星鸣命中后引爆，按未过期且切换时可继承火增伤估算', ['fireworkActions', 'actionRoutes:fireworkChain']);
      }
      if (['10800501', '10800513', '10800522'].includes(id) && /获得自身(?:基础)?防御力\d+%的护盾|可互相刷新|可与其他护盾并存/.test(clause)) {
        return record('操作假设', '反击与星决开始时授盾，按来源常驻防御计算，重击及精准防御互刷，星决可并存；无破裂时间', ['skillShield', 'shieldAmount']);
      }
      if (id === '10800513' && clause.includes('继承该护盾') || id === '10800522' && /主控角色获得卡塔露防御力|可继承该效果/.test(clause)) {
        return record('操作假设', '持盾离场后继承，星携按来源常驻防御的20%、六定弦40%加攻，不重复触发获得护盾', ['inheritedShield']);
      }
      if (id === '10100322' && clause.includes('命中敌方后，获得1枚火印记')) return record('操作假设', '离场星携本体命中产火，不借反击', ['supportCasts']);
      if (id === '10300213' && clause.includes('无限弹药状态')) {
        return record('操作假设', '只合计本次星决实付火雷，按每枚5秒、二定弦每枚7秒估算；按行前间隔过期，旧轴只按动作顺序估算', ['ruby']);
      }
      if (id === '10300201' && clause.includes('至多12连段')) {
        return record('操作假设', '四个子动作按十二段全中估算，前六段各三击、后六段各四击；逐级倍率合计吻合，连段顺序仍待实测', ['compileRuby', '103002139', '103002140']);
      }
      if (id.startsWith('103002') && /派生强化普攻连段|闪击不会打断强化普攻连段/.test(clause)) {
        return record('操作假设', '按派生窗口未过期估算，初始弹药未知按0，每次强化普攻消耗一发，闪击保留当前连段；支援只在星决后接一轮，按本人弹药和摧锋剩余层数限制', ['ruby', 'rubyFollow']);
      }
      if (id === '10300201' && /补充1发弹药，获得1层「红温」|10秒内不可重复/.test(clause)) {
        return record('操作假设', '按首次重击补弹并产火，不提前重置10秒冷却', ['ruby', 'actionRoutes:reload']);
      }
      if (['10800201', '10800212'].includes(id) && /蓄力段数达到二段，攻击命中|第五段命中敌方时，自身获得1枚水印记/.test(clause)) {
        return record('操作假设', '支援星鸣后二段蓄力与四定弦星决后三段蓄力分别产水，流水之灵重复命中不叠减防', ['actionRoutes:waterCharge', 'actionRoutes:waterFinal']);
      }
      if (['10100722', '10100812', '10100821', '10101422', '10700121', '10700212', '10800121', '10900213', '19900312'].includes(id)
        && /^(?:命中敌方时，|施放后)?获得1枚[火风地木冰水雷光暗]印记$/.test(clause)) {
        return record('操作假设', '按一次本体完整命中比较主控编辑建议与支援产出，逐击到账时点未实测', ['checkSupportMarks', 'suggestedProduction', 'supportCasts']);
      }
      if (id === '10700312' && clause.includes('获得2枚水印记，所有攻击全部命中时')) {
        return record('操作假设', '一次星鸣产水2枚，按同槽回能八击各0.5点、第六击1点，全中共5点；支援按全中估算', ['107003163','107003164','checkSupportMarks', 'energyReport']);
      }
      if (['19900112', '19900113', '19900122'].includes(id) && clause.includes('全队上次获得的印记')) {
        return record('操作假设', '仅复制上次实际到账的明确属性；同批多属性、满仓随机不预付', ['copiedMark', 'lastReceipt']);
      }
      if (rows.length) {
        for (const d of rows) if (d.reference) {
          const total = referenceGap(d, skill!.damage);
          if (total === undefined) continue;
          const parts = skill!.damage.filter(part => (part.referenceKey ?? part.block) === d.key && !part.reference && !part.inactiveVariant);
          if (!parts.length || parts.some(part => (!part.nativeHits && (!part.formula || !part.native)) || !(part.hits > 0))) {
            return record('待确认', '参考合计缺少可归属的原生子段', links);
          }
          return record('配置冲突', `正文 ${d.ratio}% 与原生合计 ${Number(total.toFixed(3))}% 不符，只计所选子段，不补差额`,
            [d.key, ...parts.map(part => `${part.nativeSkillId}:${level}:${part.nativeElementId}`)]);
        }
        if (id==='11200101'&&rows.some(d=>d.key==='11200101:4')) return record('操作假设','第三型满蓄按蓄力九击后接释放四击，松键估在第92帧，提前释放只取播放器2的三击',[...links,'bindHeavyHits','11200110','11200141']);
        if (id==='10700301'&&rows.some(d=>d.castGroup==='10700301:3')) return record('操作假设','第三型持续接触按正文上限十击与六击，末段四击，207帧选择引爆分支',[...links,'bindHeavyHits','10700310']);
        if (rows.some(d=>d.key==='10800212:0' && d.nativeHits)) return record('操作假设','智慧之灵按生成即启动和继承角色面板全中估算，基础40击，一定弦延长至80击',[...links,'48006801','48006101']);
        if (rows.some(d => d.hitEvidence === 'contacts' || d.hitEvidence === 'ratio' || d.summon)) return record('操作假设', '按全中或召唤继承估算，不是实测', links);
        const fallback = rows.filter(d => !d.reference && !d.native && !d.nativeHits);
        if (fallback.length) {
          const sources: Record<string, string> = {
            '10900121:1': '星携派生追击使用本级正文，须满足追击窗口',
            '19900801:2': '喵喵连击按已触发的本体命中派生真伤，不能单独施放',
          };
          if (!fallback.every(d => sources[d.key] && d.ratio > 0 && d.hits > 0)) return record('待确认', '未登记的正文伤害段', links);
          return record('正文回退', fallback.map(d => `${sources[d.key]}：${d.ratio}% × ${d.hits}`).join('；'), links);
        }
        return record('推导', '有动作或公式绑定，触发和命中仍需验证', links);
      }
      if (id.startsWith('101014') && /木棺|每两次施放冲击|每3秒攻击附近敌方/.test(clause)) return record('操作假设', '计时轴每3秒按当时形态结算，共六轮；已有手填周期或缺时刻时按所选攻击，不重复召唤', ['coffinActions']);
      if (id === '10100701' && clause.includes('自动追击，触发普攻第二段')) return record('操作假设', '第一段命中自动接第二段，手填任意第二段攻击组优先', ['boxingActions']);
      if (id.startsWith('107001') && /「风语」|「风息」|「绽放」/.test(clause)) return record('操作假设', '风语按有效命中累计，绽放按第4击估算', ['symphoriaActions']);
      if (id.startsWith('107002') && /生成.*之种/.test(clause)) return record('操作假设', '普攻第三段六次、星鸣四次生成，两类种子各保留15秒，星决各三颗不占普通六格。主控可逐颗或全部拾取，支援默认拾取4颗灵木之种', ['seedActions', 'preparation']);
      const mechanism = mechanismEvidence(id, clause);
      if (mechanism) return mechanism;
      if (mainSources.has(id)) return record('待确认', '同技能有事件条款，本句需单独核验', [id]);
      return record('未覆盖', '未绑定到逐句证据，可能走支援、专属或文本路径');
    }
    if (kind === 'grade') {
      const event = gradeMechanism(id, level, clause, formulas, compiled);
      if (event) return event;
      return Object.keys(fields[1]??{}).length
        ? record('推导', '含静态定弦属性，非逐句实测') : record('待确认', '非静态定弦，需结合元素覆盖或专属事件');
    }
    if (kind === 'entry' || kind === 'set') {
      if (owners[0] === 'unlinked') return record('明确不适用', '未被装备或灵子引用');
      if (id === '1901100') return record('操作假设', '按行前间隔累计完整秒数，上限五层，未提供时间不预付', ['axisClock', 'compileTimeline']);
      if (id === '1900400') return record('操作假设', '按重击直接命中前至少两雷结算，寒悠悠两段、芃芃派生、星临者派生和米蒂三箭分别按全中估算；不计引爆和闪电球', ['supportHeavyHits', 'prepareSupportGear']);
      if (id === '1901060') return record('操作假设', '仅主控实际命中的 breakAfterHit 或携带者支援星决确认破坏时触发，预先已破、召唤物和不可破目标不授予', ['break', 'broken', 'ultimateBreak', 'compileTimeline']);
      if (id === '1901070') return record('操作假设', '库存首次跌破3枚后连续不足8秒才失效，重新达标取消倒计时；无时间戳按未到期', ['expireAfter']);
      if (id === '1901120') return record('操作假设', '受伤后暂停2秒，再受伤按刷新暂停估算；缺时间戳不预付恢复', ['blockedBy']);
      if (id === '1900320' || id === '1900420') return record('操作假设', '限定携带者本人前序格挡或获得印记，支援按明确记录的相邻间隔，缺时刻不预付5秒或6秒内触发', ['previous', 'axisClock', 'bindSupportTiming', 'preparationClock']);
      if (id === '1900190') return record('操作假设', '威势按两次普攻施放累计，法兰塔准备期可在追击或星决前先普攻两段，按3秒内实付风后移交攻击力估算', ['mightRoutes', 'prepareSupportGear', 'compileAxisEffects']);
      if (id === '1900110' || id === '1901040' || id === '1901080') return record('操作假设',
        '逐条区分自身与全队受益；全队效果需要实际施放或实付对应元素，按未过期估算', [`${id}:${level}`, 'addTimedRules', 'prepareSupportGear']);
      if (id === '1900780' || id === '1900740') return record('操作假设',
        '全队盾按来源生命上限估算，离场星携暂按下一位接手时到账，仅在场新获盾触发；继承已有盾不重发', [`${id}:${level}`, 'prepareSupportGear', 'shieldReport']);
      if (kind === 'set' && ['19998207', '19998209', '19998211'].includes(id) && level === '4' && batch.effects.levels[`${id}:4`]) {
        return record('交叉核对', '按国服四件套技能等级正文和电脑端参数核对，不使用旧版内部技能名', [`${id}:4`, 'compileAxisEffects']);
      }
      if (id === '19998215') return record('操作假设', '携带者本人星鸣或重击直击后标记目标架势效率，不写入角色属性或易伤', ['targetStagger']);
      if (criticalRules[id]) return record('操作假设', '暴击按独立概率分支');
      if (batch.effects.levels[`${id}:${level}`] && (AXIS_SOULS.has(id) || AXIS_AFFIXES.has(id) || AXIS_SETS.has(id) || staticSouls[id])) {
        return record('交叉核对', '仅参数槽及原始单位与对应档正文一致；非触发验证', [`${id}:${level}`]);
      }
      if (['1900770', '1901020', '1901150', '1014', '1015'].includes(id)) return record('推导', '轴首、回能或动作静态专用路径');
      return !fields[1] && Object.keys(fields[2]??{}).length ? record('推导', '静态属性映射') : record('未覆盖', '未关联执行路径');
    }
    const stopped = kind === 'trait' ? petCondition(id) : undefined;
    if (stopped?.post && stopped.postSeconds && clause.includes(`持续${stopped.postSeconds}秒`)) {
      const healing = batch.shared.passiveRecovery[id];
      const links = ['castEvents','petCondition','petCombatTriggers','evaluatePetTechnique'];
      if (healing) links.push('passiveHeal',String(healing.el));
      return record('操作假设', `特技停止后自身属性生效${stopped.postSeconds}秒，首次施放前不预付${healing?'；独立回复按受益者常驻面板估算':''}`,links);
    }
    const passive = batch.shared.passiveRecovery[id] && { ...batch.shared.passiveRecovery[id], ...batch['hero-formulas'].passiveRecovery[id] };
    if ((kind === 'trait' || kind === 'factor') && passive && ['lowHp', 'defeated'].includes(passive.trigger) && /每场战斗.*触发1次/.test(clause)) {
      return record('操作假设', '只列每场至多一次的条件治疗量，未模拟生命变化，不预付触发', ['passiveHeal', String(passive.el)]);
    }
    if ((kind === 'trait' || kind === 'factor') && passive && /恢复.*生命/.test(clause)) {
      const links = [`${id}:1:${passive.el}`, `row:${passive.row}`, `formula:${passive.formula}`];
      if (id === '520184') {
        if (passive.formula !== 104 || passive.ratio !== 30 || passive.target !== 'partner' || passive.trigger !== 'defeated') {
          return record('待确认', '黄金永恒的公式、目标或触发条件变化', links);
        }
        return record('正文回退', '公式104与正文均为30%，按本奇波基础生命取值，排除固定继承及因子；只在明确搭档被击败时列示一次', [...links, 'passiveHeal']);
      }
      if (id === '5101219') return record('操作假设', '仅估算一次特技后自疗，不倒灌后续攻击力增益', links);
      if (passive.trigger === 'interval') return record('操作假设', '首次正时间更新及之后每8秒检查，按已知时长和双方各自生命估算，不扣溢出', [...links,'passiveHeal','triggerCount']);
      if (passive.trigger === 'lowHp') return record('交叉核对', '按受益者各自生命值核对单次倍率，不预付低血事件', links);
      return record('操作假设', passive.formula === 2 ? '特技停止后按来源奇波攻击力分别估算角色和奇波治疗，计常驻受疗' : '特技停止后按受益者各自生命和常驻受疗估算一次独立治疗', [...links,'passiveHeal']);
    }
    if (kind==='trait'&&['5101209','5101615'].includes(id)||kind==='factor'&&id==='536019') {
      return record('操作假设','逐目标判断裂伤或通用标签，概率按同一状态交接。雾气中毒缺通用标签，通用麻痹带该标签；自身裂伤在施加后才影响后续命中',['targetTags','priorTags','openingBranches']);
    }
    if (kind==='trait'&&id==='5101642')return record('配置冲突','起手预检按20.01%概率增加基础攻击的20%，只作用于特技；独立零时分支同时赋予自身和搭档光伤、暴伤',['insightChecks','openingBranches','techniqueRoll']);
    if(kind==='trait'&&id==='5101319')return record('操作假设','相同配置的诅咒未到期时忽略新触发，首次成功快照保留五跳与结束伤害；同帧先到期再施加',['curseMass','openingPeriodic','dotContacts']);
    if (kind === 'trait' && ['5101616', '5101620', '5101512', '5101639'].includes(id) && /印记/.test(clause)) {
      return record('操作假设', '队友奇波先放，仅使用已到账的印记；电锯螳第七帧自产雷早于首击', ['priorTechnique','evaluatePetTechnique']);
    }
    if (kind === 'trait' && ['520180', '520173', '520181'].includes(id)) return record('操作假设', '按20秒全局节点增加星光，起手选取对应播放器。排轴按各档清理帧清空，发射时差保留，末发估在动作末', ['petCondition', 'techniqueParts','petBranchTimes']);
    if (kind === 'trait' && ['5101404', '5101401', '520168'].includes(id)) return record('操作假设', '按奇波状态中的已过时间处理清除、属性或形态，不预付未来秒数', ['petCondition']);
    if (kind === 'trait' && ['5101105', '5101109', '5101502', '5101602', '5101314'].includes(id)) {
      return record('操作假设', '读取奇波自身条件和全队实际到账，减伤、免疫、能量不折算伤害', ['petCondition', 'petReports']);
    }
    if (kind === 'trait' && id === '5101213') return record('明确不适用', '仅限普通奇波技能标签，已绑定特技伤害元素均不含该标签');
    if (kind === 'trait' && id === '5101311') return record('配置冲突', '正文写光超限增伤，按属性变更给带光标签的角色命中增加常驻强度的22%，不重复计入通用增伤', ['510131101','hitMastery','tagAudit']);
    if (kind === 'trait' && id === '5101102') return record('操作假设', '防御独立提高；每次指定奇波受击按9.99%概率触发燃烧，重复只刷新，完整16跳', ['openingBranches', 'secondaryParts']);
    if (kind === 'trait' && id === '5101643') return record('操作假设', '实算直接命中叠冰易伤，五层后附加一次两秒冰冻，不计入额外输出', ['techniqueHits', 'petReports']);
    if (kind === 'trait' && id === '5101604') return record('操作假设', '特技末按19.99%概率，四种异常等权互斥；成功冷却五秒，控制也占冷却；中毒和裂伤各按4.9975%完整周期估算', ['secondaryParts','gateRoll','targetTags']);
    if ((kind === 'trait' && id === '5101402' || kind === 'factor' && ['532092', '532093', '532094', '536012'].includes(id))
      && clause.includes('受治疗效果提高')) {
      return record('操作假设', '按受益者的受疗加成24计入角色与装备治疗，同组取最高，普通治疗与来源加成23相加后按中点取偶，范围与覆盖仍按估算', ['healingReport', `hero-damage-local:${id}:1`]);
    }
    if (kind === 'trait' && id === '5101210') return record('操作假设', '按允许吸血的直击、裂伤和实付风超限逐击结算7%，普通与暴击分别保底截断；影蝠九击禁用，未扣护盾和溢出', ['petAfterHit', '510121001','leechChecks']);
    if (kind === 'trait' && id === '5101218') return record('操作假设', '毕业搭配按分支逐击估算至少一次暴击概率；排轴按过去5秒的暴击概率估算后续削韧，不折算为伤害或自动破架势', ['petAfterHit','hoofEfficiency','510121802']);
    if (kind === 'trait' && petProcIds.has(id)) return record('操作假设', '按特技和排轴奇波本人合击逐击触发，不递归；钢尾取普通暴击率，植物毒素限木伤且成功冷却半秒。合击派发、替换与同帧顺序估算', ['secondaryParts','jointProcs','openingPeriodic']);
    if (kind === 'pet') {
      const source = pets.get(id)!;
      const pet = { ...source, descriptions: [source.descriptions[0].slice(0, Number(level))] };
      if (pet.category==='合击') {
        const joint=batch.rotation.joint.skills[id];
        const value=Number(/([\d.]+)%攻击力/.exec(clause)?.[1]);
        if (!joint || joint.ratios[Number(level)-1]!==value || owners.some(o=>batch.rotation.joint.pets[o]?.skillId!==id))
          return record('未覆盖','排轴合击与同档正文或物种不符');
        if (!clause.includes(`${joint.element}属性`)) return id==='50008304' && joint.element==='地' && clause.includes('火属性')
          ? record('配置冲突','滚地犰合击正文为火，原生攻击元素为地，按有效攻击配置结算',['500083041','constructPetParsed'])
          : record('待确认','合击属性与原生攻击不符');
        return record('操作假设','排轴按合击窗口和奇波独立面板估算；毕业搭配轴首不自动合击',['constructPetParsed','canJointStrike']);
      }
      if (pet.category !== '特技') return record('明确不适用', '普通技能不自动施放，仅核算指定的前序次数和资源');
      const program = batch.shared.petTechniques[id][Number(level) - 1];
      if(program.execute && clause.includes('已损失生命值'))return record(program.execute.combined?'配置冲突':'操作假设',
        '同级公式50081601对额外伤害单独封顶，镰刀先命中。排轴按终结框前的生命差，毕业搭配按填写的生命差；幽幽稻草人正文写合计上限，取独立公式。',['executeComponent',id]);
      if (id === '50012402' || id === '50012502') return record('操作假设', '按交接后持续在场，2、4、6、8秒叠层并刷新4秒，至多3层；无时刻只按一次有效脉冲', ['timedTransfers', 'petTeamBuffs']);
      if (['50071401', '50071501'].includes(id) && clause.startsWith('「蓝结晶」：')) {
        const el = id === '50071401' ? '500714006' : '500715021';
        return record('操作假设', '仅冰刺命中时按公式2091及同档A、B、H计算降攻，来源取奇波常驻攻击估算，含常驻因子与牵绊继承。不计减防或易伤', ['petAttackDown', `hero-damage-local:${id}:${level}:${el}`]);
      }
      if (['50000202', '50000302', '50000404', '50075201'].includes(id) && clause.includes('受治疗效果提高·小')) {
        return record('操作假设', '涟漪限定水属性，彩虹之雨按领域内估算；同名受疗4%只计一次，仅用于后续角色与装备治疗，不倒灌轴首奇波回复', ['petEffectGroup', 'healingReport']);
      }
      if (id === '50075001' && clause.includes('攻击力下降·小')) return record('操作假设', '按特技命中后降低敌方攻击力2.5%，不影响主控伤害', ['petAttackDown']);
      if (clause.includes('印记')) {
        const profile = builds.pets[owners[0]];
        const mark = profile.marks.find(m => m.skillId === id && m.levels.includes(Number(level)) && m.sentence.includes(clause) && /(?:获得|消耗|添加)\d+枚.印记/.test(clause));
        if (mark) {
          const links = owners.map(owner => `pet-builds:${owner}:marks:${id}:${level}`);
          if (mark.action !== '消耗') return record('操作假设', '同档目录和正文一致，按特技全中一次入账，实际受库存上限约束', links);
          const payment = petPayment(pet, profile, { [mark.element]: mark.count });
          if (payment) return record('操作假设', payment.criticalBonus ? '只在先行奇波已产木且选择实付的分支提高暴伤' : '主控奇波可花费先行奇波的印记，火光附伤按实付派生', links);
          if (/「束缚」|「触电」/.test(mark.sentence)) return record('操作假设', '默认不预扣印记；指定 spendMarks 时只用前手库存，实付后触发控制而不追加伤害', [...links, 'petPhase', 'petReports']);
        }
      }
      const state = petStates[id];
      if (state && /架势被?破坏效率提高|超限强度提高·小/.test(clause)) {
        if (state.trigger === 'highHp') return record('操作假设', '按奇波自身 hpPercent 高于80%登记架势增幅，缺省不预付', ['petReports']);
        if (state.trigger === 'afterPayment') return record('操作假设', '仅实付分支注入强化，按同帧超限后获得，灼烧沿用父段快照，实际生效时点待核', ['petStates', id]);
        return record('操作假设', '仅记录架势效率与生效对象，不作为易伤或自动破架势；仅部分数值有同级参数',
          ['petStates', ...(state.elementId ? [`hero-damage-local:${id}:${level}:${state.elementId}`] : [])]);
      }
      if (['50060901', '50061001', '50061101'].includes(id) && /「缘」|「缘聚」/.test(clause)) {
        return record('操作假设', '普通技能或合击起手计1层；特技仅按第40、55或70帧直接注入3层。同组按包含满层加成的火伤增幅取最高。起手前已有9层才追加，梦华九尾母弹按动作末三击估算', ['petTeamBuffs', 'techniqueParts', 'hasFate']);
      }
      if (['50081901','50082001'].includes(id) && clause.includes('吸附在敌方')) return record('操作假设','吸附即首跳。雷云种子第30帧挂载，噼啪种子接触估在动作末，减抗从首跳后起算16秒',['techniqueTiming','timedTechnique','contactLayers']);
      if (['50009203','50000102','50008503','50024901','50060201'].includes(id) && /螺旋风刃|风刃每|点燃一片|球形闪电|雾气/.test(clause))
        return record('操作假设','球形闪电从第175帧起按10秒均分八轮，炽火陨星从第55帧生成区域起每秒一跳，其他周期从特技结束起算，雾气超过3秒后按第3.5秒追加；毕业搭配合计全中伤害',['techniqueTiming','timedTechnique','techniqueParts']);
      if (['50014701', '50014801', '50014901', '50017302', '50017402', '50017502'].includes(id) && /^「(?:束缚|麻痹)」/.test(clause)) {
        return record('操作假设', '实付才赋予控制；麻痹只作用于首个命中目标，三秒一次打断，状态与通用标签按配置保留9.5秒，控制本身无伤害', ['petPhase', 'petReports','targetTags']);
      }
      if (id === '50074702' && clause.includes('自身生命值高于80%')) return record('操作假设', '按奇波自身生命高于80%时在本次特技前提高暴击率', ['petCondition', 'evaluatePetTechnique']);
      if (id === '50054401' && clause.includes('移动速度')) return record('明确不适用', '不模拟移动耗时，移动速度不折算为伤害');
      if (['50030501', '50030601'].includes(id) && clause.includes('风舞')) return record('操作假设', '按同级倍率拆分风暴，每击后叠一层，消散段只受益。库库尔上限10层，库库尔克15层，持续16秒', ['windDanceCaps','evaluatePetTechnique','petCombatTriggers']);
      if (['50029301', '50029401', '50029501'].includes(id) && /低热|高热/.test(clause)) return record('操作假设', '按分支帧检查高热，只替换末段；按立即跳转和逐击暴击率估算', ['techniqueParts', 'petCondition']);
      if (id === '50081401' && clause.includes('每0.2秒')) return record('操作假设', '按 rollingContacts 明确指定滚动接触次数，不从总时长推算接触', ['techniqueParts']);
      const self = program.self;
      if (self && /恢复(?:[\d.]+%)?自身/.test(clause)) {
        const reason = self.interval ? '奇波自身每两秒回复，完整五跳；不与全队治疗合并'
          : '自身按常驻攻击力估算一次，不与吸血或角色治疗合并';
        return record('操作假设', reason, ['selfRecovery', `pet:${id}:${level}`]);
      }
      const conditional = program.conditional;
      if (conditional && /恢复|治疗/.test(clause)) {
        return record('操作假设', '仅展示满足受击、拾取、触碰或范围条件后的理论量，未自动计入主控，能量比例不当作星决点数', ['conditionalRecovery', `pet:${id}:${level}`]);
      }
      const recovery = program.recovery;
      if (recovery?.[0].energyPercent && clause.includes('风属性友方恢复')) return record('操作假设',
        '治疗与风属性能量分开，按每次演奏估算，不把结束治疗当作额外能量', ['petRecovery', `pet:${id}:${level}`]);
      if (recovery && /恢复|护盾/.test(clause) && !/能量|恢复自身/.test(clause)) {
        const shields = clause.includes('护盾');
        const rows = recovery.filter((r: { kind: string }) => (r.kind === 'shield') === shields);
        if (rows.length) return record('操作假设', shields ? '按来源奇波常驻面板估算护盾，不假定携带者在场'
          : '按来源奇波常驻面板与全程覆盖估算，非实际治疗量，不触发角色治疗装备', ['petRecovery', `pet:${id}:${level}`]);
      }
      if (clause.includes('敌方接触护盾时')) return record('操作假设', '砸地按正文合计，反击爆炸按 shieldContacts 指定接触次数', ['techniqueParts']);
      if (id === '50075503') return record('操作假设', '光柱按同级合计推算四击，首击不享受后续攻击力增幅', ['contactLayers']);
      if (id === '50075301' && /烬灭|降低1.6%/.test(clause)) return record('操作假设', '六枚星光弹逐击叠减防，末发只受益', ['contactLayers']);
      if (id === '50022001' && /黑暗星云/.test(clause)) return record('操作假设', '十枚飞弹近身接触，第134帧加攻，漩涡九击按动作末估算并合计施加一层减抗，之后爆炸受益', ['contactLayers', 'secondaryParts']);
      if (petAilmentIds.has(id) && /裂伤|中毒/.test(clause)) return record('操作假设', '特技直接赋予一次，按完整30跳估算', [id]);
      const parts = techniqueParts(pet).filter(p => p.sourceText.includes(clause));
      if (parts.length && parts.every(p => p.nativeElementId)) return record('操作假设', petHitNotes[id]??'同级客户端参数与正文匹配，按全中估算', parts.map(p => String(p.nativeElementId)));
      if (parts.length) return record('操作假设', '轴首特技按全中解析');
    }
    if (kind === 'factor') {
      if (fields[2]) return record('待确认', '因子归属或属性未解析');
      if (!innate.has(id) && fields[4] !== 6 && !learned.has(id)) {
        return record('明确不适用', fields[5] === 1 ? '当前无物种允许此先天因子，不能从学习池越槽装备' : '当前无物种先天引用，也不在可学习池或闪光槽', ['selectedFactors']);
      }
      if (id === '531096') return record('操作假设', '仅按当前奇波 defeatedEnemy 的前序击败事件扣减，不借用主控击杀', ['petCondition']);
      if (['532068', '532069', '532070'].includes(id)) return record('操作假设', '按 normalCasts 给定的普通技能次数恢复奇波能量百分比，不折算为角色星决蓄能', ['petResources']);
      if (id === '536001') return record('操作假设', '施放后仅改变奇波自身能量恢复速度，不预付下一次特技或角色星决蓄能', ['petResources']);
      if (['531019', '531053', '531123', '531124', '531159'].includes(id)) return record('操作假设',
        '无名元素只用正文与等级参数确定的单位；常驻、进战和伤害后分开估算', [`hero-damage-local:${id}:1`]);
      if (['531067', '531068', '531069'].includes(id)) return record('配置冲突', '简述为使用后，触发事件在特技起手，持续8秒；后遗症扣十种属性增伤', ['castEvents','petStartPenalties','petCombatTriggers']);
      if (['532050','532051','532052','536005'].includes(id)) return record('配置冲突','原生事件在特技结束，先前命中不受益，后续周期按实际窗口取值',['castEvents','techniqueFactor','cycleImpact']);
      if (['533813','533820'].includes(id)) return record('明确不适用','当前无可用物种闪光池；技能条件和等级覆盖单独核查',['castEvents','selectedFactors']);
      if (['531035', '532095', '532096', '532097', '536028'].includes(id)) return record('操作假设', '只读奇波自身 hpPercent，缺省不借用主控生命开关', ['petCondition']);
      if (['532062', '532063', '532064', '532077', '532078', '532079', '533802'].includes(id)) return record('操作假设', '按明确经过秒数与指定随机分支计周期性攻击、能量或减益，旧轴不预付', ['petCondition', 'timedTransfers']);
      if (['532098', '532099', '532100'].includes(id)) return record('操作假设', '仅标签13的普通技能结束后增加一层耐心，按此前仍有效的施放次数估算，特技与治疗跳数不叠层', ['petRecovery','castEvents']);
      if (id==='533824') return record('配置冲突','简述触发概率30%，技能结束时按随机整数大于9000估算为9.99%；同级两项增幅均30%，持续十秒',['randomChecks','castEvents','cycleImpact','techniqueRoll']);
      if (id==='533817') return record('交叉核对', '仅效果数值与同级客户端参数一致，不代表触发、持续时间或概率已实测', [`hero-damage-local:${id}:1`]);
      if (['533040', '533041', '533042', '533809', '533823'].includes(id)) return record('操作假设', '冷却与能量效率分别结算，不预付下一次施放', ['petResources']);
      if (['532086', '532087', '532088'].includes(id)) return record('推导', '只作用于奇波特技的治疗，不提高护盾或主控伤害', ['petRecovery']);
      if (techniqueFactorIds.has(id)) return record('操作假设', '按轴首特技、此前到账及有效命中数估算，不放大永久六维', ['techniqueFactor']);
      if (id === '536027') return record('操作假设', '仅按直接命中数列示特技结束时的架势破坏效率，最多5层，不作伤害增幅', ['staggerStacks', 'hero-damage-local:536027:1:536027002']);
      // 以下条款仅在后续批次开放对应物种池后才进入待核；现有配置不开放冲突因子。
      if (id === '533804') return record('待确认', '对首领的架势破坏效率正文52%，无名等级参数5未能确认对应；不作为对首领增伤');
      if (id === '533801') return record('待确认', '正文40%与静态21.1%冲突，明确奇波满生命时按正文估算');
      if (id === '533819') return record('待确认', '暴击率正文17%与静态24%冲突，暂按属性表24%');
      if (id === '533814') return record('待确认', '架势破坏效率正文250%与静态10%冲突，保留特技伤害降低7.5%');
      if (fields[1] && Object.keys(fields[3]??{}).length) return record('推导', '因子静态属性映射');
    }
    return sourcesById.has(id) ? record('推导', '来源有结构化规则，非完整语义验证', [id]) : record('未覆盖', '未找到对应结构化规则');
  }
  const clauses = [...sources.values()].flatMap(({ key, clauses, owners }) => (clauses.length ? clauses : ['']).map((text, i) =>
    ({ key, clause: i + 1, owners, text, ...classify(key, text) })));
  const elements = Object.entries(formulas.overrides).map(([key, row]) => {
    const el = key.split(':')[2], config = formulas.elements[el];
    const property = propertyProfiles[el];
    const evidence = config.unresolved && property ? record('交叉核对', `属性变更公式 ${property.formula}，同级参数已核对，不作攻击或回能`)
      : config.unresolved ? record('待确认', row.params[1] < 0 ? '未解析的负值，禁止按攻击套用' : '无有效名称或公式，隔离')
      : config.formulas[0] !== 1 || config.formulas[1] === 2053 ? record('待确认', '有条件前置或来源面板限制')
        : record('交叉核对', '仅同级倍率、元素类型与公式来源；不表示动作已接入');
    return { key, rows: row.rows, formulas: config.formulas, recovery: config.recovery, ...evidence };
  });
  return { sourceCount: sources.size, clauses, elements };
}
