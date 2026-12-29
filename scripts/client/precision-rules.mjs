import assert from 'node:assert/strict';
import { combatSource } from './combat-source.mjs';
import {conditionalHits} from './conditional-hits.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attackTiming } from './attack-timing.mjs';
import { jointTiming } from './joint-timing.mjs';
import { petProjectiles } from './pet-projectiles.mjs';
import { petScales } from './pet-scales.mjs';

const sha = data => createHash('sha256').update(data).digest('hex');
const fields = text => Object.fromEntries(text.split(';').map(pair => pair.split('=')));

// 接收正式批次的行引用；资源表只用来解析被活跃行为直接引用的对象。
function butterflyEvidence() {
  const refs=new Map(), effects={}, injected=[], tracks={};
  const root='resources.get_skillResourceMaps[0].get_elements[10].resolved.view';
  function read(index,kind,id,path,type,via,text) {
    if (id==='40006535') {
      const match=/^player\[0\]\.track\[(0|53)\]\.resolved\.view(.*)$/.exec(path);
      if (!match) return;
      const [,slot,rest]=match, track=tracks[slot]??={};
      const behavior='.get_behaviorlineControl[0].get_behaviorList[0].resolved.view';
      const f=fields(text);
      if (!rest) track.enabled=f.get_mute==='false' && f.get_trackGroupIndex==='0';
      if (rest==='.get_behaviorlineControl[0]') track.end=+f.get_endFrame;
      if (rest===behavior) {
        assert.equal(type,'Azur.Core.MMap.ConfigInjectToOwnElementBehaviorData');
        assert.deepEqual([f.get_startFrame,f.get_targetExecutionEnvironment,f.get_timelineGroupIndex],['0','3','0']);
        track.frames=+f.get_frameCount;
        track.remove=f.get_removeElementOnEnd==='true';
      }
      if (kind==='ref' && rest.startsWith(behavior+'.get_elementDataList[')) {
        const ref=refs.get(+via.slice(4));
        assert(ref && via.startsWith('row:') && ref.token===f.token && ref.assetKey===f.assetKey);
        injected.push([+slot,ref.id]);
      }
      return;
    }
    if (kind==='ref' && /^resources\.get_skillResourceMaps\[0\]\.get_elements\[\d+\]$/.test(path)) refs.set(index,{...fields(text),path});
    const ref=refs.get(index-2);
    if (ref && path===ref.path+'.resolved.view') ref.id=+fields(text).get_elementConfigId;
    if (id!=='40001128' || !path.startsWith(root+'.get_injectElementDataList[')) return;
    const match=/^\.get_injectElementDataList\[([123])\]\.resolved\.view(.*)$/.exec(path.slice(root.length));
    if (!match) return;
    const [,slot,rest]=match, f=fields(text), effect=effects[slot]??={};
    if (!rest) {
      effect.id=+f.get_elementConfigId;
      if (slot==='3') {
        assert.equal(type,'Azur.Core.MMap.ConfigTSpecialElementParams');
        effect.floor=+f.get_lockBreakPercent;
        assert.equal(f.get_canBreak,'false');
        assert(f.get_describe.includes('不可合击'));
      } else {
        assert.equal(type,'Azur.Core.MMap.ConfigTChangePropertyElementParams');
        effect.attribute=+f.get_attributeID;
        effect.mode=+f.get_calculateType;
      }
    } else if (slot!=='3' && rest==='.get_formulaParams') effect.formula=+f.get_function_2;
    else if (slot!=='3' && rest==='.get_functionParams' && kind==='values') effect.value=+f[0];
  }
  function finish(timings) {
    assert.deepEqual(injected,[[0,400065009],[0,400065028],[53,600030]]);
    assert.deepEqual(tracks,{0:{enabled:true,end:1,frames:1,remove:false},53:{enabled:true,end:900,frames:900,remove:true}});
    assert.deepEqual(effects,{1:{id:600078,attribute:22,mode:0,formula:5,value:8000},
      2:{id:600047,attribute:202,mode:1,formula:5,value:-8000},3:{id:600079,floor:50}});
    const timing=timings['40006535'];
    assert.equal(timing.fps,60);
    assert(tracks[53].end<timing.players[0]);
    return {skill:'40006535',durationMs:tracks[53].frames*1000/timing.fps,resistance:effects[1].value,
      breakRate:10000+effects[2].value,breakFloor:effects[3].floor};
  }
  return {read,finish};
}
// 属性编号、计算方式、公式。只接受同一元素的独立查找结果和对应等级覆盖。
const properties = {
  101014142:[21,1,5], 107003263:[22,1,5], 112001272:[1,2,3],
  107002294:[3,2,3], 107002297:[3,2,3], 108002235:[3,2,3],
  199001049:[1,2,3], 199002266:[1,2,3], 480122004:[22,1,5],
  108002012:[7,1,5], 111001577:[222,1,5],
  107002266:[55,1,2063], 107002267:[53,1,2063], 107002284:[55,1,2063], 107002285:[53,1,2063],
  108002158:[7,1,2063], 108002118:[8,1,2063], 480066002:[8,1,2063],
  101014153:[0,1,2061], 101014154:[0,1,2061],
};

export function compilePrecision(dir, pages, rows, timings, elementRows, jointIds) {
  const recovery = readFileSync(join(dir,combatSource.manifest));
  const digest = sha(recovery);
  assert.equal(digest,combatSource.digest,'需要已核验的来源清单');
  const files = JSON.parse(recovery).files;
  for (const [file,record] of Object.entries(files)) {
    if (!file.includes('-precision-data-')) assert.equal(sha(readFileSync(join(dir,file))),record.sha256,file);
  }
  const formulas = new Map(rows('elementFormula').map(([id,...row]) => [id,row.find(s=>s.startsWith('get_functionOutput='))?.slice(19)]));
  for (const [id,expr] of Object.entries({3:'A/10000',5:'A',107214:'IF(source.HERO_GRADE>=L,1,0)',107215:'IF(source.HERO_GRADE<L,1,0)',2061:'F_MIN(B,(source.MASTERY[4]*A)/10000+H)',
    2063:'F_MIN(B,(source.MAXHP[4]*A)/10000+H)',107203:'source.CONSUME_PACK_ELEMENT_COUNT [M]*I/10000',
    107205:'source.CONSUME_PACK_ELEMENT_COUNT [M]*source.ATK[0]*A/10000',107207:'source.CONSUME_PACK_ELEMENT_COUNT [M]*I'})) {
    assert.equal(formulas.get(id),expr,`效果公式变化 ${id}`);
  }
  const profiles = {}, marks = {}, contacts = {}, owners = new Map();
  for (const [,skill,el,lv,,state,params] of elementRows) {
    if (state!=='OK') continue;
    if (!owners.has(skill)) owners.set(skill,new Set());
    owners.get(skill).add(+el);
    if (!properties[el]) continue;
    const profile = profiles[el] ??= { levels:{} };
    const {1:a,2:b,7:g,8:h} = fields(params);
    assert.equal(g,'10000');
    const values = b === undefined ? [+a] : [+a,+b,+h];
    assert(values.every(Number.isSafeInteger));
    if (profile.levels[lv]) assert.deepEqual(profile.levels[lv],values);
    profile.levels[lv] = values;
  }

  // row:N 引用的是原始数据行（不含表头），跨分页也不重置。只采集直连的注入行为，
  // 不把弹道出生、表现特效、资源预载、嵌套触发器计为直接命中。
  const resolved = new Map(), candidates = new Map(), excluded = new Set();
  const variants = new Map();
  const bridges={}, basicLinks={}, payments={}, charge=[], steps=[], branches=new Map();
  const gates={101008181:[101008102,101008182],101008183:[101008106,101008184],
    101008185:[101008111,101008186],101008187:[101008118,101008188],101008189:[101008084,101008190],
    109001359:[299],109001362:[299],108005175:[699,108005181,199,108005181],
    109001360:[299],109001361:[799],107002264:[599,799],108002268:[899,399],112002121:[999,699]};
  gates[107003167]=[107003150,899,98,599,95,107003424];
  gates[111001332]=[111001333,799,111001569,299,111001570,111001334];
  const gateOwners=new Set(['10100843','10100813','10900104','10900143','10900149','10800512','10900113','10700213','10800213','11200213','10700313']);
  const petFrames={},storyHits=[],mixedTracks=new Set();
  const repeatSkills=new Set([50002504,50005701,50009501,50009601,50009701,50012002,50013202,50017302,50017402,50017901,
    50018001,50021101,50021201,50029301,50029401,50029501,50055801,50057401,50057501,50071301,50071401,50071501,50081201,50081701]);
  const repeatWindows={},petNodes={},ballShots=[],harvest={},seedShots=[];
  const multiSkills=new Set([50006901,50032001,50046903,50047001,50093301]);
  const multi={},rings=[];
  // 各段依次列出 [播放器、起始帧、元素尾号、采用次数]。次数受正文和碰撞窗双重约束；
  // 多框按分摊全中估算。磐甲兽按首次撞击即切入播放器 1，不能再加未切换路径的顶击。
  const repeated={
    50007001:[[0,29,1,3],[0,54,1,3],[0,119,2,3],[0,140,2,1],[0,144,3,1]],
    50007201:[[0,27,2,1],[0,30,2,1],[0,33,2,1],[0,43,2,1],[0,68,1,1],[0,68,1,1],[0,68,1,1]],
    50009101:[[0,15,5,1],[0,56,5,1],[0,135,5,1]],
    50013701:[[0,62,1,1],[1,14,5,1],[1,18,5,1],[1,22,5,1],[1,116,9,3],[1,154,10,1],[1,158,13,1],[1,165,13,1],[1,172,13,1]],
    50023101:[[0,23,1,1],[0,25,1,5]],
    50031901:[[0,7,3,1],[0,42,1,3],[0,46,1,2],[0,46,1,2]],
    50076401:[[0,38,10,1],[0,38,14,12],[0,114,16,1],[0,114,22,2]],
    50076501:[[0,46,57,1],[0,46,59,10],[0,120,66,1],[0,120,68,5],[0,202,60,3],[0,202,60,3]],
  };
  const boxes={},bulletLinks={};
  let beamElement;
  const paidPets=new Set([50003801,50003901,50024801,50024901,50051701,50051801,50081501,50081601]);
  const nodeTypes={500025022:'buff',500057005:'buff',500097007:'buff',500179005:'buff',500558019:'buff',
    850:'mark',450:'mark',150:'mark',500120011:'payment',500248009:'payment',500249018:'payment',500249006:'debuff',
    500038007:'payment',500039112:'payment',500517013:'mark',500518011:'mark',500815003:'payment'};
  gateOwners.add('11100113');
  let gate, earth, earthRef, earthResolved;
  const own=new Map(), summon=[], pulse={}, buffRefs=new Map();
  const butterfly=butterflyEvidence();
  const vitality={frames:[]};
  const grove={};
  const projectileRoots={valid:0,invalid:0};
  const attacks=attackTiming(timings,owners);
  const projectiles=petProjectiles(timings,fields);
  const scales=petScales(elementRows,formulas,fields);
  const joint=jointTiming(jointIds,owners,timings);
  const conditional=conditionalHits(timings,elementRows);
  let healingRef;
  const ownPath=(slot)=>`player[0].track[${slot}].resolved.view.get_behaviorlineControl[0].get_behaviorList[0].resolved.view`;
  const pulseRoot=slot=>ownPath(slot)+'.get_elementDataList[0].resolved.view';
  const child='.get_triggerEffectList[0].get_targetElementUID.resolved.view';
  let index=0, ref, track, control, behavior, trigger;
  const damageNodes=new Map(),damageTags={};
  for (const page of pages('precision-data')) {
    const buffer = readFileSync(join(dir,page));
    assert.equal(sha(buffer),files[page]?.sha256,page);
    for (const line of buffer.toString().trimEnd().split('\n').slice(1)) {
      index++;
      // 动作名只供展示。伤害元素的类型列表可能同时含两个标签，也可能一个都没有。
      if(line.startsWith('object\t')&&line.includes('.ConfigTDamageElementParams\t')) {
        const [,source,id,path,state,,,text]=line.split('\t');
        const el=state==='OK'&&+fields(text).get_elementConfigId;
        if(el>=100000000&&el<200000000||el>=480000000&&el<600000000||el>=310963000&&el<310964000)
          damageNodes.set(`${source}:${id}:${path}.get_types`,el);
      } else if(line.startsWith('values\t')&&line.includes('.get_types\t')) {
        const [,source,id,path,state,,,text]=line.split('\t');
        const el=damageNodes.get(`${source}:${id}:${path}`);
        if(el&&state==='OK'){
          const tags=Object.values(fields(text)).map(Number).filter(n=>n===38||n>=300&&n<=303||n===310);
          if(damageTags[el])assert.deepEqual(damageTags[el],tags,`伤害标签冲突 ${el}`);
          damageTags[el]=tags;
        }
      }
      if (!line.startsWith('object\t') && !line.startsWith('ref\t') && !line.startsWith('values\telement\t') && !line.startsWith('values\tskill\t11200213\t') && !line.startsWith('values\tskill\t40001128\t') && !line.startsWith('values\tskill\t107002') && !(line.startsWith('link\tskill\t') && line.includes('.get_bulletElements['))) continue;
      const [kind,source,id,path,state,type,via,text] = line.split('\t');
      if(source==='skill'&&id.startsWith('5')&&path.startsWith('player[')&&
        (state!=='OK'||!path.startsWith('player[0]')||/Config(CreateBullet|Summon|TConsumePack|TSwitchSkillIndex)/.test(type)||
          /get_(?:timelineGroupIndex|trackGroupIndex)=[1-9]/.test(text)))mixedTracks.add(id);
      if (source==='bullet' && kind==='object' && path==='root') {
        if (state==='OK') projectileRoots.valid++;
        if (state==='INVALID') projectileRoots.invalid++;
      }
      if (state !== 'OK') continue;
      if (source==='bullet' && kind==='object') attacks.projectile(id,path,text);
      if (source==='skill') {
        if(kind==='object')scales.read(id,path,type,text);
        projectiles.read(kind,id,path,type,text,track,control);
        if (kind==='link' && ['50003901','50020701','50020801','50020901'].includes(id) && path.startsWith('resources.get_skillResourceMaps[0].get_bulletElements[')) (bulletLinks[id]??=[]).push(+text);
        if(id==='50030901' && kind==='link' && path==='resources.get_skillResourceMaps[0].get_bulletElements[0]')beamElement=+text;
        if(id==='50030901' && kind==='object' && type.endsWith('.ConfigRingShootDataConfig') && path.startsWith('player[0].')) {
          const f=fields(text);
          assert.deepEqual([track.id,track.get_mute,track.get_trackGroupIndex,control.id],[id,'false','0',id]);
          rings.push([+control.get_startFrame,+f.get_bulletId,+f.get_shotTotalTime,+f.get_shotTimeInterval,+f.get_shotOnceBulletCount]);
        }
        if(id==='50006901' && kind==='object' && type.endsWith('.ConfigTTriggerElementParams') && path===pulseRoot(14)) {
          const f=fields(text);
          assert.deepEqual([track.get_mute,f.get_elementConfigId,f.get_timeExeFirstFrame],['false','500069013','true']);
          petNodes[id]={buff:+control.get_startFrame};
        }
        if((repeatSkills.has(+id)||paidPets.has(+id)) && path.startsWith('player[0].') && track?.id===id && control?.id===id &&
          path.startsWith(control.path+'.get_behaviorList[') && track.get_mute==='false' && track.get_trackGroupIndex==='0') {
          if(kind==='ref' && /\.get_behaviorList\[\d+\]\.resolved\.view\.get_(?:elementDataList|elementIdDatas|toOwnElement(?:Base)?Datas)\[\d+\]$/.test(path)) {
            const el=+text.match(/ast_(\d+)\.asset$/)?.[1],type=nodeTypes[el];
            if((id==='50081501'||id==='50081601') && owners.get(id)?.has(el) && path.includes('.get_elementIdDatas[')) {
              assert(behavior?.id===id && path.startsWith(behavior.path+'.') && (behavior.valid||behavior.harvest));
              (harvest[id]??=[]).push([el,behavior.frame,behavior.harvest??0]);
            }
            if(type) {
              const nodes=petNodes[id]??={};
              if(nodes[type]!==undefined)assert.equal(nodes[type],+control.get_startFrame);
              nodes[type]=+control.get_startFrame;
            }
          }
          if(id==='50024901' && kind==='object' && type.endsWith('.ConfigBulletBornConfig')) {
            const f=fields(text);
            ballShots.push([+control.get_startFrame,+f.get_bulletId,+f.get_delayTime]);
          }
          if((id==='50051701'||id==='50051801') && kind==='object' && type.endsWith('.ConfigBulletBornConfig')) {
            const f=fields(text);
            seedShots.push([+id,+control.get_startFrame,+f.get_delayTime]);
          }
        }
        conditional.read(kind,id,path,type,via,text,track,control,index);
        if (attacks.read(kind,id,path,type,text,track,control,index,via)) continue;
        joint.read(index,kind,id,path,type,via,text);
        if (kind==='object') joint.check(id,path,type,text,track,control);
      }
      if (kind==='link') continue;
      if (id==='50020901' && source==='skill') {
        const slot=[3,6,8,9].find(n=>path===ownPath(n));
        if (slot && kind==='object') {
          const f=fields(text);
          assert.equal(type,`Azur.Core.MMap.Config${slot===3?'CreateBullet':'InjectToOwnElement'}BehaviorData`);
          assert.deepEqual([track.id,track.get_mute,track.get_trackGroupIndex,control.get_startFrame,f.get_targetExecutionEnvironment,
            f.get_frameCount,f.get_timelineGroupIndex],[id,'false','0',f.get_startFrame,'3','1','0']);
          grove[slot]=+f.get_startFrame;
        }
        const shoot=ownPath(3)+'.get_bulletShootDataConfigs[0]';
        if (path===shoot && kind==='object') grove.count=+fields(text).get_bulletCount;
        if (path===shoot+'.get_bullets[0]' && kind==='object') {
          const f=fields(text);
          grove.projectile=[+f.get_bulletId,+f.get_delayTime];
        }
        if (kind==='ref' && path===ownPath(6)+'.get_elementDataList[0]') grove.wood=text.endsWith('/ast_550.asset');
        if (kind==='object' && path===pulseRoot(8)) {
          const f=fields(text);
          grove.attack=[+f.get_elementConfigId,+f.get_attributeID,+f.get_time];
        }
        if (kind==='ref' && path===ownPath(9)+'.get_elementDataList[0]') grove.team=text.endsWith('/ast_500209010.asset');
      }
      if (source==='bullet' && id==='50020901' && kind==='object') {
        const f=fields(text),root='root.get_bulletLogicObjects[1]',action=root+'.get_actionObjects[0]';
        if (path==='root') grove.area=[+f.get_speed,f.get_collision,+f.get_repeatTime,+f.get_effectDuration];
        if (path===root+'.get_conditionObjects[0]') grove.collision=[+f.get_conditionType,+f.get_collisionEntityType,+f.get_delayTime];
        if (path===action) grove.inject=[+f.get_actionType,+f.get_doDelayActionTime];
        if (path===action+'.get_actionElementParameter.get_elementInfos[1]') grove.element=+f.get_elementId;
      }
      if (source==='skill' && id==='10800512' && path===ownPath(10) && kind==='object') {
        const f=fields(text);
        assert.equal(type,'Azur.Core.MMap.ConfigInjectToOwnElementBehaviorData');
        assert.deepEqual([track.get_mute,track.get_trackGroupIndex,control.get_startFrame,f.get_targetExecutionEnvironment,
          f.get_frameCount,f.get_timelineGroupIndex],['false','0',f.get_startFrame,'3','1','0']);
        earth=+f.get_startFrame;
      }
      if (kind==='ref' && text.endsWith('/ast_650.asset') && !via.startsWith('row:')) earthRef=index;
      if (kind==='object' && ref?.index===earthRef && ref?.path===path && ref.id===id) {
        assert.equal(type,'Azur.Core.MMap.ConfigTStackElementParams');
        assert.equal(fields(text).get_elementConfigId,'650');
        earthResolved=earthRef;
      }
      if (id==='10800512' && kind==='ref' && path===ownPath(10)+'.get_elementDataList[0]') {
        assert(text.endsWith('/ast_650.asset'));
        assert.equal(via,'row:'+earthResolved);
        assert.equal(earth,101);
      }
      // 仅沿直接攻击的自身注入读取已复核的消费包，不把资源目录或其他嵌套效果当成命中。
      if (kind==='object' && gateOwners.has(id) && behavior?.id===id && type==='Azur.Core.MMap.ConfigTConsumePackElementParams' &&
        /^\.get_toOwnElement(?:Base)?Datas\[\d+\]\.resolved\.view$/.test(path.slice(behavior.path.length)) && path.startsWith(behavior.path)) {
        const f=fields(text), key=f.get_elementConfigId;
        if (gates[key]) {
          assert(behavior.valid && !branches.has(`${id}:${key}`),`${id}/${key} ${path} ${behavior.valid}`);
          const held=key.startsWith('101008');
          assert.deepEqual([f.get_consume,+f.get_consumeLayerNum],held?['false',2]:['true',key==='111001332'?2:1]);
          if (held) assert.equal(f.get_describe,'2地/2光');
          else {
            assert.equal(+behavior.player,id==='10900149'?1:0);
            if (payments[id]) assert.equal(payments[id],behavior.frame);
            payments[id]=behavior.frame;
          }
          gate={path,id,key,held,behavior,children:[]};
          branches.set(`${id}:${key}`,gate.children);
        }
      }
      if (source==='skill' && (id==='40001128'||id==='40006515'||id==='40006535')) butterfly.read(index,kind,id,path,type,via,text);
      if (source==='skill' && id==='10800222' && kind==='object' && path===ownPath(6)) {
        const f=fields(text);
        assert.equal(type,'Azur.Core.MMap.ConfigSummonBehaviorData');
        assert.deepEqual([f.get_summonUnitId,f.get_summonDelayTime,f.get_summonCount,f.get_targetExecutionEnvironment],['480066','0','1','3']);
        vitality.spawn=+f.get_startFrame;
        vitality.life=+f.get_summonLifeTime;
      }
      if (source==='skill' && id==='48006601' && /^player\[0\]\.track\[[3-8]\]\./.test(path)) {
        if (kind==='object' && type==='Azur.Core.MMap.ConfigInjectToTargetKeyFrameBehaviorData') {
          const f=fields(text);
          assert.deepEqual([track.get_mute,track.get_trackGroupIndex,control.get_startFrame,f.get_targetExecutionEnvironment,
            f.get_frameCount,f.get_interval],['false','1',f.get_startFrame,'3','4','1200']);
          vitality.frames.push(+f.get_startFrame);
        } else if (kind==='ref' && path.endsWith('.get_elementBaseDatas[0]')) {
          assert(text.endsWith('ast_108002071.asset'));
          if (!healingRef) healingRef=index;
          else assert.equal(via,`row:${healingRef}`);
        } else if (kind==='object' && path.endsWith('.get_elementBaseDatas[0].resolved.view')) {
          vitality.element=+fields(text).get_elementConfigId;
        }
      }
      if (source==='skill' && id==='11200213' && (kind==='object'||kind==='values')) {
        for (const slot of [10,11]) {
          const root=pulseRoot(slot),target=root+child;
          if (path===ownPath(slot)) {
            assert.equal(type,'Azur.Core.MMap.ConfigInjectToOwnElementBehaviorData');
            const f=fields(text);
            assert.deepEqual([track.get_mute,track.get_trackGroupIndex,control.get_startFrame,f.get_startFrame,f.get_targetExecutionEnvironment],['false','0','128','128','3']);
            pulse.frame=+f.get_startFrame;
          } else if (path===root) {
            assert.equal(type,'Azur.Core.MMap.ConfigTTriggerElementParams');
            const f=fields(text);
            pulse[slot]=[+f.get_elementConfigId,+f.get_triggerParam2,+f.get_duration,f.get_timeExeFirstFrame==='true'];
          } else if (path===target) pulse[slot+'Target']=+fields(text).get_elementConfigId;
          else if (slot===10 && path===target+'.get_functionParams') pulse.energy=+fields(text)[0];
          else if (slot===10 && path===target+'.get_formulaParams') pulse.formula=+fields(text).get_function_2;
          else if (slot===11 && path===target+'.get_injectElementDataList[0].resolved.view') pulse.heal=+fields(text).get_elementConfigId;
        }
      }
      if (source==='skill' && id==='10800213' && kind==='object' && type==='Azur.Core.MMap.ConfigSummonBehaviorData') {
        const f=fields(text);
        assert.equal(track.get_mute,'false');
        assert.equal(control.get_startFrame,f.get_startFrame);
        summon.push([+f.get_summonUnitId,+f.get_startFrame,+f.get_summonDelayTime,+f.get_summonLifeTime,+f.get_summonCount,+f.get_targetExecutionEnvironment]);
      }
      if (id==='10100812' && kind==='object' && type==='Azur.Core.MMap.ConfigTBuffElementParams' && path===ref?.path) {
        const f=fields(text);
        buffRefs.set(ref.index,[+f.get_elementConfigId,+f.get_time]);
      }
      if (id==='10800312' && kind==='object' && type==='Azur.Core.MMap.ConfigTTriggerElementParams' && path.startsWith('player[0].') && path.endsWith('.get_elementDataList[0].resolved.view')) {
        const f=fields(text);
        if (f.get_elementConfigId==='108003163') {
          assert.equal(track.get_mute,'false');
          pulse.mitti=[+control.get_startFrame,+f.get_triggerParam2,+f.get_duration,f.get_timeExeFirstFrame==='true'];
        }
      }
      if (source==='skill' && ['10100812','10100813','10900143'].includes(id) && path.startsWith('player[0].')) {
        if (kind==='object' && type==='Azur.Core.MMap.ConfigTBuffElementParams' && path.endsWith('.get_elementDataList[0].resolved.view')) {
          const f=fields(text);
          if (['101008038','109001270'].includes(f.get_elementConfigId)) {
            assert.equal(track.get_mute,'false');
            own.set(id,{frame:+control.get_startFrame,ms:+f.get_time,element:+f.get_elementConfigId});
          }
        } else if (id==='10100813' && kind==='ref' && path===ownPath(14)+'.get_elementDataList[0]') {
          assert.deepEqual(buffRefs.get(+via.slice(4)),[101008038,15000]);
          assert.equal(track.get_mute,'false');
          own.set(id,{...own.get('10100812'),frame:+control.get_startFrame});
        }
      }
      if (source==='element') {
        if (properties[id] && kind==='object') {
          const profile = profiles[id];
          if (path==='root.view') {
            const f=fields(text);
            assert.equal(type,'Azur.Core.MMap.ConfigTChangePropertyElementParams');
            assert.equal(f.get_elementConfigId,id);
            Object.assign(profile,{attribute:+f.get_attributeID,mode:+f.get_calculateType,time:+f.get_time});
          } else if (path==='root.view.get_formulaParams') profile.formula=+fields(text).get_function_2;
          else if (/^root\.view\.get_changePeopertyConditionArrayDatas\[\d+\]\.get_changeProperty$/.test(path)) {
            const f=fields(text);
            (profile.targets ??= []).push([+f.get_attributeID,+f.get_functionId]);
          }
        }
        if (['196','197','996','997'].includes(id)) {
          const record=marks[id] ??= {};
          if (path==='root.view') {
            const f=fields(text);
            assert.equal(f.get_elementConfigId,id);
            record.type=+f.get_damageType;
          } else if (path==='root.view.get_formulaParams') record.formula=+fields(text).get_function_2;
          else if (path==='root.view.get_functionParams') {
            const f=fields(text);
            record.ratio=+f[0]/100; record.pack=+f[12];
          }
        }
        if (id==='198' && kind==='object') {
          if (path==='root.view') trigger=fields(text);
          if (path==='root.view.get_triggerEffectList[0].get_targetElementUID.resolved.view') {
            assert.equal(fields(text).get_elementConfigId,'197');
            marks.burn={interval:+trigger.get_triggerParam2,duration:+trigger.get_duration,immediate:trigger.get_timeExeFirstFrame==='true'};
          }
        }
      }
      if (kind==='object' && type==='Azur.Core.MMap.ConfigTDamageElementParams' && path===ref?.path && ref.id===id) {
        const el=+fields(text).get_elementConfigId;
        resolved.set(ref.index,el);
        if (ref.event) append(ref.event,el);
      }
      if (kind==='ref') {
        let event = behavior && behavior.id===id && path.slice(0,path.lastIndexOf('.'))===behavior.path &&
          /\.get_element(?:Base|Id)Datas\[\d+\]$/.test(path) ? behavior : undefined;
        if (gate?.id===id && path.startsWith(gate.path+'.')) {
          const sub=path.slice(gate.path.length);
          if (/^\.get_injectElementData(List_[12]\[0\]|Effects\[[01]\]\.get_elements\[[01]\])$/.test(sub)) {
            gate.children.push(+text.match(/ast_(\d+)\.asset$/)[1]);
            if (['107003167','111001332'].includes(gate.key) && sub.startsWith('.get_injectElementDataList_')) event=gate.behavior;
            if (gate.held) {
              assert.equal(sub,`.get_injectElementDataList_${gate.children.length}[0]`);
              event=gate.behavior;
            }
          }
        }
        if (via.startsWith('row:')) {
          if (event) append(event,resolved.get(+via.slice(4)));
          if (source==='skill' && /^player\[\d+\]\.track\[\d+\]$/.test(path)) excluded.add(id);
        } else ref={id,index,path:path+'.resolved.view',event};
        continue;
      }
      if (source!=='skill' || (!owners.has(id) && id!=='10100842' && id!=='10101412' && id!=='10700162') || !timings[id] || !path.startsWith('player[')) continue;
      if (type==='Azur.Core.MMap.ConfigBehaviorlineTrackControlData') {
        track={id,path,...fields(text)};
      } else if (type==='Azur.Core.MMap.ConfigBehaviorlineControlData') {
        control={id,path,...fields(text)};
      } else if (type==='Azur.Core.MMap.ConfigEventBridgeBehaviorData' && /^1\d{7}$/.test(id)) {
        const f=fields(text), player=+path.match(/^player\[(\d+)\]/)[1], start=+f.get_startFrame, end=+control?.get_endFrame;
        const length=timings[id].players?.[player]??timings[id].frames;
        if (control?.id!==id || track?.id!==id || !path.startsWith(control.path+'.get_behaviorList[') ||
          !control.path.startsWith(track.path+'.get_behaviorlineControl[') || track.get_mute!=='false' ||
          f.get_timelineGroupIndex!==track.get_trackGroupIndex || f.get_targetExecutionEnvironment!=='3' ||
          control.get_startFrame!==f.get_startFrame || !(start>0 && start<length && end>start && end===start + +f.get_frameCount) ||
          f.get_frameIndex!=='0' || f.get_behaviorGroupId!=='0' || f.get_baseOnInput!=='false' || f.get_enableHoldAttack!=='false') continue;
        const mode=[f.get_bridge,f.get_type,f.get_interruptBehavior].join('');
        const group=+f.get_timelineGroupIndex,target=f.get_skillId,index=+f.get_skillIndex;
        const inputs=['Attack','Skill1','Skill2','Skill3'].map((k,i)=>f['get_allow'+k]==='true'?'A123'[i]:'').join('');
        // 010 指向下一个子动作，allowAttack 可以为空。只记录连段候选，不能当作自由取消窗口。
        if(mode==='010' && !player && !index && +target===+id+1 && target.slice(0,6)===id.slice(0,6) &&
          timings[target]?.fps===timings[id].fps && /0[1-8]$/.test(id))
          (basicLinks[id]??=[]).push({target,start,group});
        if (id==='10100842' && !group && mode==='400' && target==='10100843' && index===player) charge[player]=start;
        if (id==='10100843' && group===2 && mode==='311' && target==='10100842' && index===player+1 && inputs==='1') steps[player]=[start,end];
        if (group!==0 && !(id==='10100712' && player===1 && group===1) || !inputs) continue;
        const direct=['011','301','311'].includes(mode) && timings[target] && target.slice(0,6)===id.slice(0,6);
        if (!direct && !(mode==='300' && target==='0' && inputs==='A123')) continue;
        (bridges[id]??=[]).push({player,start,end:Math.min(end,length),inputs,...(direct && {target,index})});
      } else if (type==='Azur.Core.MMap.ConfigInjectToTargetKeyFrameBehaviorData' || type==='Azur.Core.MMap.ConfigInjectToTargetBehaviorV2Data') {
        const f=fields(text), frame=+f.get_startFrame;
        const player=path.match(/^player\[(\d+)\]/)[1];
        const active=path.startsWith(control?.path+'.get_behaviorList[') && control.path.startsWith(track?.path+'.get_behaviorlineControl[')
          && track.get_mute==='false' && (track.get_trackGroupIndex==='0' || joint.enabledGroup(id,path,type,f,track,control)) && f.get_targetExecutionEnvironment==='3'
          && control.get_startFrame===f.get_startFrame && frame>0 && frame<=timings[id].frames && +f.get_frameCount>0;
        const valid=active && (+f.get_frameCount===1 || +f.get_interval>1000*+f.get_frameCount/timings[id].fps);
        const repeat=active && !valid && repeatSkills.has(+id) && player==='0' && f.get_timelineGroupIndex==='0' && +f.get_interval>0;
        const harvest=active && !valid && (id==='50081501'||id==='50081601') && player==='0' && +f.get_interval===200 ? +f.get_frameCount : undefined;
        const span=active && player==='0' && multiSkills.has(+id) && f.get_timelineGroupIndex==='0' ? [+f.get_frameCount,+f.get_interval] : undefined;
        const box=active && repeated[id] && f.get_timelineGroupIndex==='0' ? [+f.get_frameCount,+f.get_interval] : undefined;
        behavior={id,path,player,frame,valid,harvest,span,box,window:repeat?{frame,frames:+f.get_frameCount,interval:+f.get_interval}:undefined};
      }
    }
  }
  function append({id,player,frame,valid,window,span,box},el) {
    if (!owners.get(id)?.has(el)) return;
    if (box) (boxes[id]??=[]).push({player:+player,frame,el,box});
    if(span) {
      const [length,interval]=span;
      assert(interval>0 && timings[id].fps===60);
      const hits=multi[id]??=[];
      for(let ms=0;ms*60<length*1000;ms+=interval)hits.push([frame+ms*60/1000,el]);
    }
    if(window) {
      const windows=repeatWindows[id]??={};
      assert(!windows[el],`重复接触区不唯一 ${id}/${el}`);
      windows[el]=window;
    }
    if(id==='50007204' && el===500072007 && valid) {
      storyHits.push([+player,frame]);
      if(player==='1')return;
    }
    if (valid && player==='0' && id.startsWith('5')) (petFrames[id]??=[]).push([frame,el]);
    const key=`${id}:${el}`;
    if (!valid || (variants.has(key) && variants.get(key)!==player)) excluded.add(key);
    variants.set(key,player);
    if (!candidates.has(key)) candidates.set(key,[]);
    candidates.get(key).push(frame);
  }
  for (const [key,frames] of candidates) {
    const [id,el]=key.split(':');
    if (excluded.has(id) || excluded.has(key) || new Set(frames).size!==frames.length) continue;
    (contacts[id] ??= {})[el]={player:+variants.get(key), frames:frames.sort((a,b)=>a-b)};
  }
  assert.deepEqual(storyHits,[[0,40],[1,118]]);
  const jointEvidence=joint.finish(contacts);
  const paidVariants=conditional.finish(contacts);
  for (const [id,expected] of Object.entries(properties)) {
    const p=profiles[id];
    assert.deepEqual([p.attribute,p.mode,p.formula],expected,id);
    assert.equal(Object.keys(p.levels).length,12,id);
    if (p.formula===2061) assert.deepEqual(p.targets,Array.from({length:10},(_,i)=>[51+i,2061]));
    if (p.formula>=2061) assert(Object.values(p.levels).every(v=>String(v)===String(p.levels[1])));
  }
  for (const [id,pack,type] of [[196,150,10],[197,150,10],[996,950,6],[997,950,10]]) {
    assert.deepEqual(marks[id],{type,formula:107205,pack,ratio:({196:40,197:10,996:30,997:40})[id]});
  }
  assert.deepEqual(marks.burn,{interval:1000,duration:6100,immediate:false});
  assert.deepEqual(pulse,{frame:128,10:[112002107,2000,18100,true],11:[112002125,2000,18100,true],
    '10Target':112002001,'11Target':112002126,formula:5,energy:1,heal:112002041,mitti:[0,1000,10000,false]});
  assert.deepEqual(summon,Array(2).fill([310963,180,0,40000,1,3]));
  const item=rows('battlefieldItem').find(row=>row[0]==='480066');
  assert(item.includes('get_skillList={1=48006601}') && item.includes('get_param={Delay=8.0}'));
  assert.equal(formulas.get('2053'),'(source.MAXHP[4]*A)/10000+H');
  assert.deepEqual(vitality,{spawn:52,life:11500,frames:[13,125,245,370,485,605],element:108002071});
  assert.equal(timings['10800222'].fps,60);
  assert.equal(timings['48006601'].fps,60);
  vitality.fps=timings['48006601'].fps;
  vitality.skill='48006601';
  const buffs=Object.fromEntries([...own].map(([id,{frame,ms,element}])=>[id,[frame,ms,element]]));
  assert.deepEqual(buffs,{10100812:[0,15000,101008038],10100813:[193,15000,101008038],10900143:[10,8000,109001270]});
  for (const [id,entries] of Object.entries(contacts)) for (const {player,frames} of Object.values(entries)) {
    assert(frames.at(-1)<=(timings[id].players?.[player]??timings[id].frames),`判定超出播放器 ${id}/${player}`);
  }
  assert.equal(contacts['11200213'][112002105].frames[0],pulse.frame);
  assert.equal(branches.size,Object.keys(gates).length+1);
  for (const [pair,children] of branches) assert.deepEqual(children,gates[pair.split(':')[1]],pair);
  assert.deepEqual(payments,{10900104:29,10900143:13,10900149:29,10900113:183,10800512:86,10700213:143,10800213:192,11200213:164,10700313:227,11100113:212});
  for (const [id,frame] of Object.entries(payments)) assert(Object.values(contacts[id]).some(t=>t.frames.includes(frame)),id);
  assert(contacts['10800512'][108005100].frames.includes(earth));
  assert.deepEqual(charge,[30,30,30,30]);
  assert.deepEqual(steps,[[25,90],[25,75],[61,125]]);
  assert.equal(timings['10100842'].fps,timings['10100843'].fps);
  for (const [id,windows] of Object.entries(bridges)) {
    // 一条未解析的整轨引用也可能藏有后续命中。同一播放器必须先完成全部直接攻击。
    const valid=windows.filter(w=>{
      if (id==='10700210') return w.inputs==='A123' && !w.target && w.start===[96,65][w.player];
      if(id==='10700310'&&w.player===2)return w.inputs==='A123'&&!w.target&&w.start===255;
      const tracks=Object.values(contacts[id]??{}).filter(t=>t.player===w.player);
      // 米砂两组已逐项核对。窗口虽提前开放，末击后仍有效；运行时必须等全部接触结算。
      const overlap=w.player===0 && w.inputs==='A123' && !w.target &&
        (id==='10700204' && w.start===96 || id==='10700212' && w.start===104);
      return tracks.length && tracks.every(t=>t.frames.at(-1)<(overlap?w.end:w.start));
    });
    if (valid.length) bridges[id]=valid.sort((a,b)=>a.start-b.start);
    else delete bridges[id];
  }
  assert.deepEqual(bridges['10700210']?.map(w=>[w.player,w.start,w.end]),[[1,65,309],[0,96,330]]);
  for (const [id,start] of [[10900112,40],[10900121,108],[10900143,33],[10700312,111],[19900112,83],[10700204,96],[10700212,104]]) {
    assert(bridges[id]?.some(w=>w.start===start),`缺少衔接 ${id}`);
  }
  assert.deepEqual(contacts['10800213'][108002041].frames,[192]);
  assert.equal(index,combatSource.precisionRows);
  assert.deepEqual(grove,{3:30,6:30,8:33,9:33,count:1,projectile:[50020901,0],wood:true,attack:[500209010,1,8000],team:true,
    area:[0,'true',6000,3000],collision:[12,7,0],inject:[0,0],element:500209001});
  assert.deepEqual(contacts['50020901'][grove.element],{player:0,frames:[28]});
  const forest={element:grove.element,spawn:grove[3],wood:grove[6],buff:grove[8],fps:timings['50020901'].fps};
  assert.deepEqual(Object.keys(repeatWindows).map(Number),[...repeatSkills]);
  assert.deepEqual(ballShots,Array(5).fill([175,500249001,0]));
  assert.deepEqual(seedShots,[...Array(8).fill([50051701,39,0]),...Array.from({length:7},(_,i)=>[50051801,27,150*i]),
    ...[0,100,200,300,300,200,100,0].map(delay=>[50051801,191,delay])]);
  assert.deepEqual(harvest[50081501],[[500815007,17,0],[500815004,34,0],[500815007,49,0],[500815008,64,0],[500815005,80,0],
    [500815009,127,36],[500815002,171,0],[500815001,184,0]]);
  assert.deepEqual(harvest[50081601].sort((a,b)=>a[1]-b[1]),[[500816000,17,13],[500816005,31,0],[500816000,35,0],[500816005,39,0],[500816001,45,0],
    [500816005,87,0],[500816000,89,0],[500816006,94,0],[500816005,132,0],[500816000,134,0],[500816006,139,0],
    [500816005,189,0],[500816000,191,0],[500816002,194,0],[500816003,200,0]]);
  assert.equal(formulas.get('50081601'),'F_MIN((self.ATK[0]*B)/10000,(target.MAXHP[0]-target.CURRENT_HEALTH)*A/10000)');
  assert.deepEqual(petNodes,{50002504:{buff:24},50005701:{buff:15},50009701:{mark:19,buff:17},50012002:{payment:18},50017901:{mark:20,buff:20},
    50006901:{buff:41},50018001:{mark:20},
    50003801:{payment:64},50003901:{payment:65},50051701:{mark:1},50051801:{mark:1},50081501:{payment:184},50081601:{payment:200},
    50021101:{mark:10},50021201:{mark:10},50024801:{payment:115},50024901:{payment:105,debuff:155},50029301:{mark:26},50029401:{mark:28},
    50029501:{mark:22},50055801:{mark:23,buff:23}});
  const attackData=attacks.finish(contacts);
  Object.assign(attackData.petEvents,petNodes);
  projectiles.finish(attackData.petEvents,petFrames);
  assert.deepEqual(bulletLinks,{50003901:[500039018,500039004],50020701:[500207001],50020801:[500208001,500208003],50020901:[500209002,500209001]});
  Object.assign(attackData.petEvents,{50007001:{mark:7,buff:7},50007201:{self:24},50009101:{buff:16},50013701:{self:23},
    50014001:{mark:20,buff:45},50023101:{buff:31},50055701:{mark:20,buff:20}});
  for(const [id,plan] of Object.entries(repeated)) {
    const remaining=boxes[id].slice();
    const hits=plan.flatMap(([player,frame,suffix,count])=>{
      const el=Math.floor(+id/100)*1000+suffix;
      const index=remaining.findIndex(b=>b.player===player && b.frame===frame && b.el===el);
      assert(index>=0,`未找到攻击窗 ${id}/${frame}/${el}`);
      const [{box:[length,interval]}]=remaining.splice(index,1);
      assert(timings[id].fps===60 && interval>0 && (count-1)*interval*60<length*1000,`超过窗口 ${id}/${frame}/${el}`);
      return Array.from({length:count},(_,i)=>[frame+(player?62:0)+i*interval*60/1000,el]);
    });
    assert.deepEqual(remaining.map(b=>[b.player,b.frame]),id==='50009101'?[[1,15]]:id==='50013701'?[[0,126],[0,130],[0,134]]:[],id);
    (attackData.petEvents[id]??={}).hits=hits.sort((a,b)=>a[0]-b[0]);
  }
  assert.deepEqual(Object.keys(multi).map(Number),[...multiSkills]);
  for(const [id,hits] of Object.entries(multi)) (attackData.petEvents[id]??={}).hits=hits.sort((a,b)=>a[0]-b[0]);
  assert.equal(beamElement,500309000);
  assert.deepEqual(rings,[[84,500309011,2500,250,1],[84,500309013,2500,400,1]]);
  assert.deepEqual(contacts[50030901],{500309052:{player:0,frames:[44,63]},500309050:{player:0,frames:[268]}});
  attackData.petEvents[50030901]={rings,beamElement};
  attackData.petEvents[50024901].launch=ballShots[0][0];
  for(const id of [50051701,50051801])attackData.petEvents[id].shots=seedShots.filter(s=>s[0]===id).map(([,frame,delay])=>Math.round(frame*1000/timings[id].fps)+delay).sort((a,b)=>a-b);
  for(const [id,rows] of Object.entries(harvest)) {
    const [element,frame]=rows.pop();
    assert.equal(frame,petNodes[id].payment);
    attackData.petEvents[id].execute=element;
    attackData.petEvents[id].hits=rows.flatMap(([el,f,length])=>Array.from({length:length?Math.ceil(length/12):1},(_,i)=>[f+i*12,el]));
  }
  assert.deepEqual(damageTags[107002137],[300,302]);
  assert.deepEqual(damageTags[108003129],[]);
  return {digest,damageTags,profiles,marks,contacts,paidVariants,petFrames,mixedTracks,compilePetScales:scales.finish,repeatWindows,joint:jointEvidence,buffs,bridges,basicLinks,payments,earth,balance:{charge,steps},forest,projectileRoots,...attackData,vitality,butterfly:butterfly.finish(timings),spirit:{frame:summon[0][1],ms:summon[0][3]},
    mittiPulse:{frame:pulse.mitti[0],interval:pulse.mitti[1],ms:pulse.mitti[2],immediate:pulse.mitti[3]},
    healingPulse:{frame:pulse.frame,interval:pulse[10][1],ms:pulse[10][2],immediate:pulse[10][3],energy:pulse.energy}};
}
