import {existsSync} from 'node:fs';
import {readBatch} from './combat-data.mjs';
import {ruleSources} from './rule-sources.mjs';
import {createHash} from 'node:crypto';
import manifest from '../../src/data/combat-manifest.json';
import {rotationHash,sharedHash} from '../../src/rotation/version';
import {damageTags,jointInputFrames,jointTrackGroups,projectileContacts,windTiming,misaTiming} from '../../src/data/combatRules';
import {contactFrames,propertyProfiles,healingPulse,mittiPulse,spiritTiming,vitality,bridgeWindows,paymentFrames,earthFrame,balanceTiming,forest,projectileRoots,mastery,launchTracks,coffinTiming,summonBehavior,petEventFrames} from '../../src/data/combatRules';
import {staticSouls} from '../../src/combat/rules/gear';
import {repairs,systems} from './coverage-ledger';
import type {Catalog,probeRotation} from './rotation-execution';
import type {probeAssembly} from './loadout-coverage';
import type {probeAbyss} from './abyss-execution';

type Clause={key:string;clause:number;owners:string[];text:string;reason:string;status:string;links?:string[]};
const categories=['已完整实现','已估算实现','尚未实现','静态证据不足','明确不适用','未审'] as const;
type Status=typeof categories[number];
const totals=()=>Object.fromEntries(categories.map(s=>[s,0]));
const count=(rows:readonly {status:string}[])=>rows.reduce((n,r)=>{n[r.status]++;return n;},totals());
const paths:Record<string,string>={skill:'test/rotation/catalog.test.ts',grade:'scripts/client/grade-execution.ts',
  set:'test/combat/gear.test.ts',entry:'scripts/client/loadout-coverage.ts',trait:'test/rotation/petCombat.test.ts',
  factor:'test/combat/petFactors.test.ts',pet:'scripts/client/rotation-execution.ts'};

/** 状态对应本句在该页的职责。试穿、事件样本、整轴执行另列，不能从伤害大于零推定每条条件都已触发。 */
export function coverageReport(c:Catalog,clauses:Clause[],execution:{source:string;paths:string[]}[],
  rotation:Awaited<ReturnType<typeof probeRotation>>,assembly:ReturnType<typeof probeAssembly>,abyss:ReturnType<typeof probeAbyss>,errors:string[],
  hitEvidence:Record<string,number>) {
  const problems=[...errors];
  const byKey=new Map<string,number[]>();
  const link=(key:string,index:number)=>{const group=byKey.get(key)??[];group.push(index);byKey.set(key,group);};
  assembly.samples.forEach((s,i)=>link(s.key,i));
  const witnesses=new Map(execution.map((s,i)=>[s.source,i]));
  const petKeys=new Map<string,number[]>();
  rotation.petRuns.forEach((r,i)=>{
    for(const skill of [r.skill,r.joint]) {
      const key=`pet:${skill}:${r.tier}`;
      petKeys.set(key,[...(petKeys.get(key)??[]),i]);
    }
  });
  const roster=new Set(rotation.heroRuns.map(r=>`${r.id}:${r.grade}:${r.level}`));
  const joint=c.data.joint!.skills;
  const ids=new Set(rotation.enemies.map(e=>e.id));
  const missingTemplates=Object.keys(c.data.enemyPhases!).filter(id=>!ids.has(id)).sort();
  const temporary=rotation.enemies.filter(e=>e.stages?.some(stage=>stage.temporaryReduction)).map(e=>e.id);
  const rage=temporary.map(id=>({id,...c.data.enemyPhases![id].rageStages.find(stage=>stage.temporaryReduction)?.rage}));
  if (temporary.slice().sort().join()!=='400065,400078,400121' || rage.some(s=>s.skill!=='40006535'||s.durationMs!==15000||s.resistance!==8000||s.breakFloor!==50||s.breakRate!==2000)) problems.push('灵蝶阶段参数或适用模板变化');
  const directPets=rotation.petRuns.filter(r=>r.directMs.length);
  const jointContacts=rotation.petRuns.filter(r=>r.jointFrame!==undefined);
  const jointFallback=Object.keys(joint).filter(id=>!contactFrames[id]?.[joint[id].elementId]);
  const precision={
    scope:'按证据种类分级。同一技能的配置、触发条件、数值换算可分属不同级别。未用游戏实战结果标定。',
    A:{meaning:'实际执行逻辑及参数均已核实',items:[]},
    B:{meaning:'可由正式客户端静态表、公式或直接注入轨道复核',
      propertyElements:Object.keys(propertyProfiles).length,skillsWithContacts:Object.keys(contactFrames).length,
      taggedElements:{total:Object.keys(damageTags).length,light:Object.values(damageTags).filter(tags=>tags.includes(38)).length,
        scope:'伤害元素按命中标签查属性。默认扣血未消费125～134的返回值；已绑定的限定增伤走属性21，不由父动作名称推断。详见同批机制报告tagAudit。'},
      elementTracks:Object.values(contactFrames).reduce((n,group)=>n+Object.keys(group).length,0),
      heroComponentsByLevel:hitEvidence,petRunsWithContacts:directPets.length,petSkillsWithContacts:new Set(directPets.map(p=>p.skill)).size,
      jointPetSkillsWithContacts:new Set(jointContacts.map(p=>p.joint)).size,jointPetRunsWithContacts:jointContacts.length,
      jointHeroSkillsWithContacts:rotation.jointHeroes.filter(h=>h.frame!==undefined).length,
      jointHeroSkillsWithBridges:rotation.jointHeroes.filter(h=>h.bridge!==undefined).length,jointInputFrames,jointTrackGroups,
      bridgeSkills:Object.keys(bridgeWindows).length,bridgeCandidates:Object.values(bridgeWindows).flat().length,
      globalConstants:{source:'CN 35614636 game；PC 4.2.1 未采这两项',MASTERY_CONSTANT:mastery.overload,MASTERY_CONSTANT_1:mastery.normal},
      launches:{skills:Object.keys(launchTracks).length,shots:Object.values(launchTracks).reduce((n,t)=>n+t.shots.length,0),tracks:launchTracks},
      coffinTiming,summonBehavior,petEventFrames,projectileContacts,windTiming,misaTiming,
      paymentFrames,earthFrame,balanceTiming,forest,projectileRoots,healingPulse,mittiPulse,spiritTiming,vitality,rage},
    C:{meaning:'配置之外的模拟假设',jointLaunchRuns:rotation.petRuns.filter(r=>r.launchFrame!==undefined).length,items:['以判定起始帧作为首次接触；同角色连续施放按匹配窗口衔接，手填等待与未知分支保留后摇',
      '智慧之灵按生成即启动，图腾使用播放器0，基础40击、一定弦80击，按角色面板及每轮重新选敌估算。毕业搭配按录入整组结算',
      '忒拉拉、红宝石、涂山小玉按同帧本体先于实付及附伤。小玉按第271帧直接注入结缘，红宝石二定弦按第300帧爆炸后增攻，无限弹药按303或304帧开始估算',
      '芃芃按近身追击及持续连按至收尾，卡塔露按连续输入。寒悠悠球体按近身命中后立即生成地爆，焰火按目标逐击检查',
      '磐甲兽首击后立即进入二段；多接触框按同档上限分摊。棕木鹿、松野鹿按森境鹿近身模型。雷云种子第30帧、噼啪种子按动作末吸附，首跳后计16秒雷减抗',
      '洛伊莱五档扣除三个直接框后均余四十次光柱倍率。第84帧启动两个环形发射模板，按2.5秒内均分四十击估算；模板生成间隔不等同于目标碰撞间隔。神圣惩戒命中后逐层叠加，至多十层',
      '奇波单一持续判定按全程接触，取同档次数上限。球飞鼠与绒翼鼠前冲三个判定按单目标仅首框命中，后续放电全中。绒翼鼠从第175帧发射五枚起估算八轮，前两轮按球形闪电，后六轮按电流',
      '绒心小炸弹按25枚全中上限，巨大炸弹仅计一次。星云飞弹、飞羽和火球按近身接触，风暴按各批均分至消散前；地面冰刺按一枚，碎冰兔后六击沿用首击削韧。电灵偶缺两击放在动作末，燎焰炽龙砸地缺两击放在砸地结束时，喷射按两轮分摊',
      '星光按20秒全局节点、起手层数及各档清理帧选择动作，末发估在动作末。缘聚按起手前九层授权，梦华九尾三团强化火焰的派生时刻未知',
      '奇波缩放使用同档系数。公式2051未直接封顶，飞绒风场及雷音三招仍取同档正文与B上限；面板索引4按培养后常驻值估算，蓝结晶降攻计入常驻因子与牵绊继承，烟雾自身架势效率按接触时生效估算',
      '尾火羊与炎灼角羊实付后按同帧超限先结算，爆炸按动作末估算。林蓬蓬八枚种子按近身齐射，荆棘在动作末接触。暗夜守望者按能匹配全部阶段的播放器0，幽幽稻草人正文合计上限与独立公式冲突，取公式50081601',
      '法兰塔星鸣按附带烙印和两次风印的播放器0，目标新破坏后计时15秒。零定弦命中两秒内进入第一段，按后两段窗口接续；一定弦起手后20秒最多六次。追击同帧分支按实付选取，第二段3+1+7。诺诺星决同帧先按地印枚数增加本体削韧效率，持续2秒',
      '枫糖星决本体120至138帧，139帧获连击、141帧触发天赋。法阵按131帧发射后立即落地，一秒后首跳。二定弦爆炸按立即启动子动作并保留原目标，第二段星鸣增伤在53帧末击后生效。实际接触、打断及离开法阵的时机未知',
      '芃芃强化星鸣按播放器1，璐璐卡四定弦从星决第221帧授权四秒，直接三段按替换动作第10帧与500毫秒后分批命中。姬瑟贝露第三型计蓄力九击后第92帧松键接四击，阿比第三型按持续接触10+6+4',
      '敌方属性22与61至70分别按通用、元素减免计算，手填易伤独立。宝箱怪按首轮注入一次十秒暗减抗，极寒王威按正文上限。部分仅见预载，实际施加条件仍属估算',
      '角色养成和固定牵绊先合成常驻值，战斗百分比乘常驻值后再加战斗固定量。旧正文缺标签时按类别估算。折光表皮按带光标签的角色命中增加22%常驻强度，与正文冲突，暂不推及奇波自身',
      '枫糖二弦按她的常驻攻击快照增加固定攻击，星鸣不续期。卡塔露离场时查盾，已给的加攻独立计24秒。普通盾量按已知受益者常驻面板计算，奇波群盾未计受益者加成，不推断实际吸收',
      '米蒂满蓄起手产雷、给强度，1帧清许可，4帧清蓄电，接触和放电另计。芃芃强化星鸣第7帧按先获增益、命中后产地估算。诺诺的星决专属削韧每枚增加20个百分点，固定效率另加',
      '佩佩按蓄力30帧、选择续段时进入组2估算；森境鹿第二击按静止区域生成时目标已在范围内估算',
      '卡塔露正文为最后一击，排轴按第86帧攻击框支付、101帧产地；毕业搭配按录入组序先付后产',
      '完整普攻、单次齐射和蓬尾狐两轮中心束按近身命中估算。部分多轮弹道按等飞行时间倒推，单发多次且无间隔的十招特技保留动作末',
      '米砂完整普攻按最早连段输入，保留第三段剩余攻击。普攻和星鸣按近身接触、母子弹同刻全中；星鸣采用有完整伤害和生成轨道的播放器0。毕业搭配按录入行时刻生成种子，排轴逐次生成，满额时不替换旧种子',
      '米砂定弦正文写施放，按目标注入轨道上伤害在前、荆棘及风木减抗随后生效估算。二弦星决后首次重击按播放器1，切人保留许可。减抗与属性增幅的合并方式沿用估算公式',
      '西芙莉雅星鸣一弦按正文首次命中产风，露米按第53帧广播后立即启动基础五击。星决四弦额外木付款按子动作启动后26帧估算',
      '幻惑之风按双股各四轮、末轮在动作结束时接触。迅狼首枚按特技结束后500毫秒首次命中，其余两枚沿用发射时差',
      '勇气之灵按可用招式轮换，啃咬首击第54帧、冰锥选播放器0。行为树等待、移动和接敌权重不直接折算成固定间隔',
      '木棺与活力之灵按生成即启动；木棺按正文18秒内发出六轮，第三型魂影分裂仍按子动作结束，活力之灵按范围内全员受疗',
      '双血条灵蝶跨线后立即施放闹脾气；按当前削韧乘区计算，架势下限保留单精度。初始架势按基础难度属性201估算，未叠加特定副本的动态倍率',
      '常规与真实伤害读取常规强度除数，超限倍率最低为一；常量由国服配置提供。合击按双方命中分别削韧，提示时点和特殊状态仍为推算，默认单人架势',
      '合击按双方同时起手、同帧英雄优先估算。16种奇波合击按唯一弹道发射时近身接触；夏儿取播放器0第40帧，播放器1第35帧的入口不明',
      '芃芃、姬瑟贝露按合击唯一伤害所在的未屏蔽组一生效估算；双方直接判定结束、奇波解除按键屏蔽且英雄允许全输入时尝试同角色衔接',
      '自动轴比较已评估候选；在后摇与交接后尝试等能量、产印、合击及各目标逐击减伤边界，短轴保留等待尝试邻位交换']},
    D:{meaning:'缺失或冲突，未作为已知参数使用',jointPetSkillsWithoutUniqueContact:jointFallback,items:[...manifest.review,'条件组切换、实际按键与弹道接触、行为树选招及实际受击条件']},
  };
  const ambiguous=Object.entries(c.data.petTechniques!).flatMap(([skill,levels])=>levels.flatMap((p,i)=>
    p.parts.some(x=>x.nativeElementId===undefined)?[`pet:${skill}:${i+1}`]:[]));
  const hash=createHash('sha256').update(JSON.stringify(c.data)).digest('hex');
  if(hash!==rotationHash||c.data.source.sharedHash!==sharedHash||sharedHash!==manifest.hashes.shared) problems.push('覆盖报告与运行数据指纹不一致');
  if(missingTemplates.join(',')!=='320001,320002,320003') problems.push('缺少等级模板的敌人名册变化');
  const unclassified:string[]=[];
  const rows=clauses.map(row=>{
    const [kind,id,lv]=row.key.split(':'),source=`${kind}:${id}`;
    const sample=byKey.get(row.key),witness=witnesses.get(row.key)??witnesses.get(source);
    const hero=kind==='skill'||kind==='grade'?row.owners[0]:undefined;
    const isJoint=kind==='pet'&&!!joint[id];
    const indexes=petKeys.get(row.key);
    const noSlot=assembly.unreachable.includes(row.key);
    function status(page:'毕业搭配'|'排轴模拟'):{status:Status;scope:string} {
      const result=(status:Status,scope:string)=>({status,scope});
      const skip=(why:string)=>result('明确不适用',why);
      if(row.status==='明确不适用') return skip(row.reason);
      if(kind==='factor'&&row.text.includes('奇波对决中不生效')) return skip('本次两页均未采用奇波对决规则');
      if(noSlot) return skip('按现有五槽与各星级解锁，不能组合到该档');
      if(isJoint&&page==='毕业搭配') return skip('无合击机会时钟，不把合击加入轴首');
      if(kind==='pet' && row.owners.every(o=>c.data.joint?.pets[o]?.levels.length===1)&&Number(lv)>1) return result('静态证据不足','缺升级表，仅基础档可用');
      if(row.status==='未覆盖') return result('尚未实现',row.reason);
      if(row.status==='待确认'||row.status==='配置冲突') return result('静态证据不足',row.reason);
      if(!paths[kind] || (kind==='pet'&&!indexes) || (hero&&!roster.has(`${hero}:${kind==='grade'?lv:0}:${kind==='skill'?lv:1}`))
        || (!hero&&kind!=='pet'&&!sample)) return result('未审','缺少对应档位的组装或执行记录');
      if(page==='排轴模拟') {
        if(kind==='pet'&&row.text.includes('可消耗')&&/触电|束缚/.test(row.text))return result('已估算实现','首击实付和保留分支分开，按目标记录控制时限，未模拟移动或打断');
        if(kind==='factor'&&/治疗|恢复.*生命值/.test(row.text)&&!/攻击力|伤害提高|受治疗效果/.test(row.text)) return skip('奇波治疗量由毕业搭配单列，排轴不模拟实际承伤和受疗量');
        if(row.links?.includes('utilityReport')&&/韧性|无敌|格挡|打断/.test(row.text)&&!/造成|获得.*印记|提高.*伤害/.test(row.text)) return skip('辅助动作报告由毕业搭配列示，排轴不模拟受击硬直及无敌帧');
        if(kind==='pet'&&(/^(「(冰冻|束缚|麻痹|蓝结晶)」：|嘲讽范围内敌方，持续|立刻解除友方全体)/.test(row.text)
          || /仅展示满足|仅估算一次特技后自疗|只用前手库存|按来源奇波常驻面板|自身按常驻攻击力|奇波自身每两秒/.test(row.reason)))
          return skip('排轴不模拟敌方行动、队员承伤和有效治疗；同招攻击与产印另核');
        if(id==='5101304')return result('已估算实现','普通技能或特技结束均可叠层，排轴按实际施放的特技计时');
        if(['5101404','5101109','5101105','5101602','5101314','520184','5101210','5101403','11200261','532068','532069','532070','531035','532089','532090','532091','532095','532096','532097','536028'].includes(id)||kind==='pet'&&row.text.includes('自身生命值高于80%'))
          return skip('排轴不模拟奇波自身生命、受击、有效治疗、普通技能或清除条件，不预设触发');
        if(['5101219','5101405','5101102'].includes(id)) return result('已估算实现','仅计确定的自身属性，治疗或受击附伤由毕业搭配按条件单列');
        if(kind==='pet'&&row.text.includes('风属性友方恢复')) return result('已估算实现','按双路注入和风属性筛选，逐次按角色及奇波各自上限恢复，结束治疗不重复回能');
        if(id==='533810'&&row.text.includes('刷新')) return skip('仅刷新普通技能，不允许额外施放特技');
      }
      if(kind==='entry'&&(row.reason==='静态属性映射'||staticSouls[id]||['1014','1015'].includes(id))&&sample)
        return result('已完整实现','限定为常驻属性或固定分类加成的档位与面板映射');
      if(kind==='set'&&lv==='2'&&sample) return result('已完整实现','两件套面板与件数门槛');
      if(kind==='grade'&&row.reason.includes('含静态定弦属性')) return sample&&witness!==undefined
        ? result('已完整实现','静态定弦属性；相邻档变化和原始属性表分别校验') : result('未审','缺少相邻定弦对照');
      if(kind==='factor'&&row.reason==='因子静态属性映射'&&witness!==undefined&&execution[witness].paths.includes('panel')&&!/施放|触发|使用|冷却/.test(row.text))
        return result('已完整实现','本句仅常驻面板，已核槽位和移除对照');
      if(isJoint) return result('已估算实现','合击独立面板及同档倍率已逐档执行，按节点提示估算，未叠加额外比例扣减');
      if(kind==='pet') return result('已估算实现',page==='毕业搭配'?'按一次轴首、指定前序和全中口径，治疗控制按条件列示':'按施放与命中时钟，未确定的额外接触或拾取不预付');
      if(hero) return result('已估算实现',page==='毕业搭配'?'主控按录入，支援按准备期；动作样本使用满库存':'角色逐档组装；自动候选有实队样本，反击、受击及外部条件须显式指定');
      return result('已估算实现',page==='毕业搭配'?'按试装或反事实样本核查；触发和受益者见条款依据':'按同档实装和事件规则核查，触发覆盖见单独样本');
    }
    const build=status('毕业搭配'),axis=status('排轴模拟');
    for(const [name,page] of Object.entries({build,axis})) if(page.status==='未审'||page.status==='尚未实现') unclassified.push(`${name} ${row.key}#${row.clause} ${page.scope}`);
    return {...row,build,axis,path:paths[kind],execution:witness,assembly:sample,petRuns:indexes,
      heroRuns:hero?{id:hero,grade:kind==='grade'?Number(lv):undefined,level:kind==='skill'?Number(lv):undefined}:undefined};
  });
  for(const path of [...Object.values(paths),...systems.map(s=>s.path),...repairs.map(r=>r.test)]) if(!existsSync(path)) problems.push(`回归路径不存在 ${path}`);
  function compare(label:string,expected:string[],actual:string[]) {
    const pending=new Set(expected);
    if(!pending.size||pending.size!==expected.length)problems.push(`${label} 来源为空或重复`);
    for(const key of actual)if(!pending.delete(key))problems.push(`${label} 额外或重复 ${key}`);
    for(const key of pending)problems.push(`${label} 缺少 ${key}`);
  }
  const batch=readBatch() as ReturnType<typeof readBatch>&{enemies:{id:string}[]};
  const sources=ruleSources(batch) as Map<string,{clauses:string[]}>;
  compare('逐句来源',[...sources].flatMap(([key,r])=>(r.clauses.length?r.clauses:['']).map((text,i)=>`${key}#${i+1}:${text}`)),
    rows.map(r=>`${r.key}#${r.clause}:${r.text}`));
  compare('角色档位',c.loadout.heroes.flatMap(h=>[0,...h.grades.map(g=>g.grade)].flatMap(grade=>
    c.heroes[h.id].skills[0].levels.map(l=>`${h.id}:${grade}:${l.level}`))),rotation.heroRuns.map(r=>`${r.id}:${r.grade}:${r.level}`));
  const pets=Object.entries(c.pets).flatMap(([id,pet])=>{
    const skill=pet.skills.find(s=>s.category==='特技')!.id,joint=pet.skills.find(s=>s.category==='合击')!.id;
    return c.data.joint!.pets[id].levels.map((level,i)=>({id,skill,joint,level,tier:i+1,spend:c.data.petTechniques![skill][i].spend}));
  });
  const identity=(r:{id:string;skill:string;joint:string;level:number;tier:number})=>`${r.id}:${r.skill}:${r.joint}:${r.level}:${r.tier}`;
  compare('物种特技和合击',pets.map(identity),rotation.petRuns.map(identity));
  compare('支付与保留',pets.flatMap(p=>p.spend?[true,false].map(paid=>`${p.id}:${p.tier}:${paid}`):[]),
    rotation.payments.map(r=>`${r.id}:${r.tier}:${r.paid}`));
  compare('敌人及节点',batch.enemies.map((e:{id:string})=>`${e.id}:${c.data.enemyPhases?.[e.id].joint?.points??[]}`),rotation.enemies.map(r=>`${r.id}:${r.points}`));
  problems.push(...unclassified);
  const initial=repairs.filter(x=>x.phase==='初查').length,closed=repairs.filter(x=>x.commit&&existsSync(x.test)).length;
  const open=new Set(rows.filter(r=>r.axis.status==='尚未实现'||r.build.status==='尚未实现').map(r=>`${r.key}#${r.clause}`));
  if(closed!==repairs.length) problems.push('开发缺口缺少修复提交或回归文件');
  return {schema:1,batch:manifest.batch,client:manifest.client,cn:manifest.cn,sharedHash,rotationHash,source:c.data.source,
    scope:'五类按页逐句统计。完整项仅限已核实的实现范围；估算项记录采用的模型，不能推断全部交互已逐句触发。未审是缺档或未找到对应路径。',
    counts:{build:count(rows.map(r=>r.build)),axis:count(rows.map(r=>r.axis)),systems:count(systems)},
    ledger:{scope:'仅统计 bd3269b 起登记在此清单的修复项。剩余数不包含未检查的机制、配置冲突或尚未验证的运行条件。',baseline:'bd3269b',initial,added:repairs.length-initial+open.size,closed,remaining:repairs.length-closed+open.size,open:[...open],repairs},
    limits:{isolated:manifest.review,missingTemplates,temporary,ambiguous,unreachable:assembly.unreachable,
      assumptions:['匹配窗口尽早衔接、全中与召唤选招','等级与属性快照的实际来源、运行时覆盖','合击节点方向、提示窗口与强制状态入口','雾气首击后五秒、风舞逐击叠层、条件概率与奇波随搭档交接']},
    precision,systems,rows,execution,assembly:assembly.samples,abyss:abyss.results,groups:c.data.buffGroups,...rotation,problems};
}
