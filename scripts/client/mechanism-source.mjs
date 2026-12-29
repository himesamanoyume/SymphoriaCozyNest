// 独立读取正式导出。此处不引用生成器、技能白名单或页面规则；保留跨页行号和条件分支。
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {combatSource} from './combat-source.mjs';
import {pagesFor} from './pick-version.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const fields=cells=>Object.fromEntries(cells.filter(s=>s.includes('=')).map(s=>{
  const at=s.indexOf('=');return [s.slice(0,at).replace(/^get_/,''),s.slice(at+1)];
}));
const nums=s=>(s?.match(/-?\d+/g)??[]).map(Number);
export function sourceTables(dir) {
  const manifest=readFileSync(join(dir,combatSource.manifest));
  assert.equal(hash(manifest),combatSource.digest);
  const {files}=JSON.parse(manifest),used=new Set();
  function* rows(name) {
    const pages=pagesFor(Object.keys(files),combatSource.version,name);
    assert(pages.length,`无数据页 ${name}`);
    for(const file of pages) {
      const buf=readFileSync(join(dir,file));
      assert.equal(hash(buf),files[file].sha256,file);used.add(file);
      for(const line of buf.toString().split(/\r?\n/).slice(1)) if(line) yield line.split('\t');
    }
  }
  const table=name=>new Map(Array.from(rows(name),([key,...cells])=>[+key||key,fields(cells)]));
  return {rows,table,used};
}

export function collectMechanisms(db) {
  const heroes=[...db.table('hero').values()].filter(h=>h.isUsable==='1');
  const pets=[...db.table('pet').values()].filter(p=>p.iconographyshow==='1'&&p.isBattle==='true');
  const owners=new Set(heroes.map(h=>h.id));
  const playable=new Set(heroes.flatMap(h=>nums(h.skillSystem)));
  const techniques=new Set(pets.map(p=>nums(p.signatureSkillList)[1]));
  const joint=new Set(pets.map(p=>nums(p.breakSkillList)[1]));
  const skills=db.table('skill');
  function family(id) {
    if (techniques.has(+id)) return 'technique';
    if (joint.has(+id)) return 'joint';
    if (owners.has(id.slice(0,6)) || owners.has(skills.get(+id)?.parentSkill?.slice(0,6))) return 'hero';
    return id.startsWith('48')?'field':'other';
  }
  const nodes=new Map(),refs=new Map(),tracks=[],summons=[],bridges=[],shots=[],bullets=[],diagnostics={};
  const residueAssets=[],residueParams=new Map();
  const secondList=new Map(),zeroDispatch=new Map();
  const effects=new Map(),contexts=new Map(),rings=[],bulletElements=[],collisions=[],triggerSkills=[],zeroConditions=[];
  const forceBreak=[],bulletActions=[],conditions=[],triggerEffects=[],selectors=[],propertyChecks=[],nebula=[],timerLinks=[];
  let row=0,track,behavior,slotCount=0,specialStates=0;
  for(const [kind,source,id,path,state,type,via,text] of db.rows('precision-data')) {
    row++;
    if(state!=='OK') {
      diagnostics[state]=(diagnostics[state]??0)+1;
      // 真实空表会标 EMPTY；深度截断的 LIMIT 无法证明无条件。
      if(!(state==='EMPTY'&&kind==='list'&&text==='0'&&path.endsWith('.get_zeroTriggerConditionList')))continue;
    }
    if(kind==='track') {slotCount++;track=undefined;behavior=undefined;}
    if(kind==='link'&&source==='bullet'&&path.endsWith('.get_elementId'))bulletActions.push({bullet:+id,el:+text,row,path});
    if(kind==='values'&&path.endsWith('.get_elementArr')) {
      const node=nodes.get(`${source}:${id}:${path.slice(0,path.lastIndexOf('.'))}`);
      if(node)node.pack=Object.values(fields(text.split(';'))).map(Number);
    }
    if(path.includes('.get_zero')&&path.includes('.get_notDelElementDataList[')) {
      const match=/^(.*\.get_notDelElementDataList\[1\]\.resolved\.view)\.(get_zeroTriggerConditionList|get_zeroEffectList(?:\[0\](?:\.get_targetElementUID)?)?)$/.exec(path);
      const parent=match&&nodes.get(`${source}:${id}:${match[1]}`);
      if(parent&&[294,594,794].includes(parent.el)) {
        const key=`${source}:${id}:${match[1]}`;
        const dispatch=zeroDispatch.get(key)??{el:parent.el,row:parent.row};
        if(kind==='list')dispatch[match[2]]=+text;
        if(kind==='object') {const f=fields(text.split(';'));dispatch.target=+f.targetType;dispatch.type=+f.effectType;}
        if(kind==='ref')dispatch.child=+text.match(/\/ast_(\d+)\.asset$/)?.[1];
        zeroDispatch.set(key,dispatch);
      }
    }
    if(kind==='link'&&source==='skill'&&path.includes('.get_bulletElements[')&&(techniques.has(+id)||joint.has(+id)||family(id)==='hero'||family(id)==='field')) {
      bulletElements.push({skill:+id,player:nums(path)[0],el:+text,row});
    }
    if(kind==='ref') {
      const el=+text.match(/\/ast_(\d+)\.asset$/)?.[1];
      if(source==='skill'&&id==='5101604'&&el===600070)timerLinks.push({id:+id,el,row,path});
      if (!el) continue;
      if(/\.get_notDelElementDataList\[\d+\]$/.test(path))secondList.set(el,(secondList.get(el)??0)+1);
      if((el===499||el===899)&&source==='skill')residueAssets.push({el,skill:+id,path});
      const prior=via.startsWith('row:')?refs.get(+via.slice(4)):undefined;
      if (via.startsWith('row:')) assert.equal(prior,el,`元素引用 ${row}`);
      refs.set(row,el);
      if (source==='skill' && behavior?.id===id && path.startsWith(behavior.path+'.')) {
        const suffix=path.slice(behavior.path.length+1);
        const record={skill:+id,player:behavior.player,frame:behavior.frame,group:behavior.group,enabled:behavior.enabled,
          el,row,slot:behavior.slot,via:prior?+via.slice(4):row,route:suffix,frames:behavior.frames,interval:behavior.interval,
          recipient:behavior.recipient,elementMask:behavior.elementMask,removeOnEnd:behavior.removeOnEnd};
        if (!contexts.has(el)) contexts.set(el,[]);
        contexts.get(el).push(record);
        if (/^get_element(Base|Id)Datas\[\d+\]$/.test(suffix) && behavior.target) tracks.push(record);
      }
      continue;
    }
    if(kind==='values'&&(path.endsWith('.get_defaultPropertyTags')||path.endsWith('.get_types'))) {
      const node=nodes.get(`${source}:${id}:${path.slice(0,path.lastIndexOf('.'))}`);
      const original=node&&effects.get(node.identity);
      if(original){
        const key=path.endsWith('.get_types')?'types':'propertyTags';
        const list=Object.values(fields(text.split(';'))).map(Number);
        if(original[key])assert.deepEqual(original[key],list,`${node.identity} ${key}`);
        else original[key]=list;
      }
      continue;
    }
    if(kind==='list'&&path.endsWith('.get_changePeopertyConditionArrayDatas')) {
      const node=nodes.get(`${source}:${id}:${path.slice(0,path.lastIndexOf('.'))}`);
      if(node)node.changeCount=+text;
      continue;
    }
    if(kind==='values' && path.endsWith('.get_baseIntParams')) {
      const node=nodes.get(`${source}:${id}:${path.slice(0,path.lastIndexOf('.'))}`);
      if(node)node.baseInts=Object.values(fields(text.split(';'))).map(Number);
      continue;
    }
    if(kind==='values'&&path.endsWith('.get_functionParam')&&behavior?.selector&&behavior.id===id&&path===`${behavior.path}.get_functionParam`){
      selectors.push({skill:+id,player:behavior.player,slot:behavior.slot,enabled:behavior.enabled,group:behavior.selector,
        params:Object.values(fields(text.split(';'))).map(Number),row});
    }
    if(kind==='values' && path.endsWith('.get_functionParams')) {
      const node=nodes.get(`${source}:${id}:${path.slice(0,-19)}`);
      if (node) {
        node.params=Object.values(fields(text.split(';'))).map(Number);
        // 首次展开常被深度限制截断，只取同一配置偏移的完整副本。
        if([293,296,394,395,498,595,596,695,697,793,796,897,898].includes(node.el) || (node.el>=421&&node.el<=430)) {
          const copies=residueParams.get(node.identity)??[];
          copies.push(node);residueParams.set(node.identity,copies);
        }
      }
      continue;
    }
    if(kind!=='object') continue;
    if(source==='skill'&&type.endsWith('.ConfigChangePropertyConditionData')&&path.includes('.get_defaultConditions[')){
      const f=fields(text.split(';')),parent=nodes.get(`${source}:${id}:${path.slice(0,path.lastIndexOf('.'))}`);
      if(parent&&(+f.skillTag===14||+f.conditionType===3||+f.conditionType===1))propertyChecks.push({skill:+id,el:parent.el,row,condition:+f.conditionType,tag:+f.skillTag,element:+f.elementTag,target:+f.targetType,mask:+f.entityElementalType});
    }
    if(id==='5101604'&&type.endsWith('.ConfigConditionalSelectionData')&&path.startsWith('resources.get_skillResourceMaps[0].get_elements[1].resolved.view.get_triggerDataList[')){
      const f=fields(text.split(';'));nebula.push({row,condition:+f.conditionType,weight:+f.selectionParam1});
    }
    if(type.endsWith('.ConfigSpecialStateBehaviorData')) {
      specialStates++;
      const f=fields(text.split(';'));
      if(+f.specialStateType===18) forceBreak.push({skill:+id,player:nums(path)[0],slot:nums(path)[1],frame:+f.startFrame,
        enabled:track?.mute==='false'&&f.timelineGroupIndex===track.trackGroupIndex});
    }
    if(path.endsWith('.get_changeProperty')) {
      const match=/^(.*)\.get_changePeopertyConditionArrayDatas\[(\d+)\]\.get_changeProperty$/.exec(path);
      const parent=match&&nodes.get(`${source}:${id}:${match[1]}`);
      if(parent) {
        const f=fields(text.split(';'));
        const child={row,attr:+f.attributeID,formula:+f.functionId};
        const canonical=effects.get(parent.identity);
        if(canonical)(canonical.changes??=[])[+match[2]]??=child;
        nodes.set(`${source}:${id}:${path}`,child);
      }
    }
    if(source==='skill'&&type.endsWith('.ConfigTriggerElementEffect')&&text.includes('get_effectType=1;')) {
      const f=fields(text.split(';'));
      if(+f.param1>0)triggerSkills.push({skill:+id,path,row,target:+f.param1,param2:+f.param2,param3:+f.param3,interrupt:f.considerInterrupt});
    }
    if(source==='skill'&&type.endsWith('.ConfigTriggerElementCondition')&&path.includes('.get_zeroTriggerConditionList[')) {
      const f=fields(text.split(';'));
      zeroConditions.push({skill:+id,path,row,params:[1,2,3,4].map(i=>+f['conditionParam'+i])});
    }
    if(source==='skill'&&type.endsWith('.ConfigTriggerElementCondition')&&path.includes('.get_triggerConditionList[')) {
      const f=fields(text.split(';'));
      conditions.push({skill:+id,path,row,params:[1,2,3,4].map(i=>+f['conditionParam'+i])});
    }
    if(source==='skill'&&type.endsWith('.ConfigTriggerElementEffect')&&path.includes('.get_triggerEffectList[')) {
      const f=fields(text.split(';'));
      triggerEffects.push({skill:+id,path,row,target:+f.targetType,type:+f.effectType});
    }
    if(type.endsWith('ElementParams') && text.includes('get_elementConfigId=')) {
      const f=fields(text.split(';')),el=+f.elementConfigId;
      if(!el) continue;
      const obj={el,source,id:+id,row,type:type.split('.').at(-1),path,name:f.elementName,attr:+f.attributeID||undefined,
        mode:f.calculateType,time:f.time??f.duration,max:f.combineNumber,combine:f.combineType,pauseOnLeave:f.pauseWhenExecutorLeave,
        dotClock:f.dotTimeType,dotInterval:f.timeInterval,dotCount:f.executeCount,dotImmediate:f.startExecute,
        armorPenetration:f.armerPenetration,damageElement:f.damageElementalType,endFormula:f.endDamageFunctionId,
        areaMs:f.Duration,checkMs:f.CheckInterval,onEnter:f.InjectOnEnter,radius:f.Radius,areaTarget:f.TargetType,
        skill:f.skillID,index:f.subSkillIndex,whitelist:f.whitelistTrackGroups,
        floor:f.lockBreakPercent,canBreak:f.canBreak,counter:f.triggerCounter,frequency:f.triggerFrequency,immediate:f.timeExeFirstFrame,period:f.triggerParam2,consume:f.consume,minimum:f.consumeLayerNum,maximum:f.consumeLayerMaxNum,
        checkTarget:f.checkTarget,judgment:f.judgmentType,snapshot:f.snapshot,damageSource:f.damageSourceType,damageType:f.damageType,
        triggerInv:f.triggerInv,triggerType:f.triggerType,triggerEvent:f.triggerParam1,triggerTimes:f.triggerIntervalTimes,immuneLayers:f.immuneLayerType,destroySelf:f.destroySelf,
        conditionMode:f.triggerConditionType,ignoreDamageEvent:f.ignoreDamageEvent,leech:f.leech,
        teamShield:f.teamShield,recoverType:f.recoverType,inherit:f.inherit,removeOnEnd:f.removeElementOnEnd,
        unit:f.summonUnitId,life:f.summonLifeTime,count:f.summonCount,delay:f.summonDelayTime,cap:f.summonTotalMaxCount};
      nodes.set(`${source}:${id}:${path}`,obj);
      const key=`${el}:${f.pointerOffset}:${type}`;
      obj.identity=key;
      if (!effects.has(key)) effects.set(key,obj);
      continue;
    }
    if (path.endsWith('.get_skillSubSkillPairs[0]')) {
      const node=nodes.get(`${source}:${id}:${path.slice(0,path.lastIndexOf('.'))}`);
      if(node)node.firstSkill=fields(text.split(';')).skillId;
    }
    if (path.endsWith('.get_formulaParams')) {
      const node=nodes.get(`${source}:${id}:${path.slice(0,-18)}`);
      if(node) {const f=fields(text.split(';'));node.condition=+f.function_1;node.formula=+f.function_2;}
    }
    if (source==='bullet' && path==='root') {
      bullets.push(+id);
      const f=fields(text.split(';'));
      if(f.collision==='true')collisions.push({bullet:+id,repeat:+f.repeatTime,row});
    }
    if (source!=='skill'||!path.startsWith('player[')) continue;
    if(type.endsWith('ConfigBehaviorlineTrackControlData')) {track=fields(text.split(';'));continue;}
    if (/\.get_behaviorList\[\d+\]\.resolved\.view$/.test(path)) {
      const f=fields(text.split(';')), [player,slot]=nums(path);
      const info={skill:+id,player,slot,frame:+f.startFrame,group:+f.timelineGroupIndex,enabled:track?.mute==='false' && f.targetExecutionEnvironment==='3' && f.timelineGroupIndex===track.trackGroupIndex,row};
      behavior={id,path,...info,selector:type.endsWith('ConfigTrackGroupSelectBehaviorData')?f.defaultSelectGroup:undefined,frames:+f.frameCount,interval:+f.interval,target:/ConfigInjectToTarget(KeyFrame|BehaviorV2)/.test(type),
        recipient:f.directInjectTargetType,elementMask:f.elementalType,removeOnEnd:f.removeElementOnEnd};
      if(type.endsWith('ConfigEventBridgeBehaviorData')) bridges.push({...info,end:+f.startFrame + +f.frameCount,target:+f.skillId,index:+f.skillIndex,offset:+f.frameIndex,mode:[f.bridge,f.type,f.interruptBehavior].join(''),inputs:['Attack','Skill1','Skill2','Skill3'].map((k,i)=>f['allow'+k]==='true'?'A123'[i]:'').join('')});
      if(type.endsWith('ConfigSummonBehaviorData')) summons.push({...info,unit:+f.summonUnitId,life:+f.summonLifeTime,count:+f.summonCount,delay:+f.summonDelayTime,cap:+f.summonTotalMaxCount});
    }
    if(type.endsWith('ConfigBulletBornConfig') && behavior?.id===id && path.startsWith(behavior.path+'.')) {
      const f=fields(text.split(';'));
      shots.push({skill:+id,player:behavior.player,slot:behavior.slot,frame:behavior.frame,enabled:behavior.enabled,group:behavior.group,bullet:+f.bulletId,delay:+f.delayTime,row});
    }
    if(type.endsWith('ConfigRingShootDataConfig') && behavior?.id===id && path.startsWith(behavior.path+'.')) {
      const f=fields(text.split(';'));
      if(+f.bulletId>0)rings.push({skill:+id,player:behavior.player,frame:behavior.frame,enabled:behavior.enabled,group:behavior.group,
        bullet:+f.bulletId,interval:+f.shotTimeInterval,duration:+f.shotTotalTime,perShot:+f.shotOnceBulletCount,
        mode:+f.shotMode,rounds:+f.shotRoundCount,pointLife:+f.pointLifeTime,row});
    }
  }
  const inventory=[...effects.values()].map(e=>({...e,refs:contexts.get(e.el)??[]}));
  const groups=Object.fromEntries([...new Set([...skills.keys(),...tracks.map(x=>x.skill)])].map(id=>[id,family(String(id))]));
  return {row,slotCount,diagnostics,secondList,zeroDispatch,heroes:heroes.map(h=>h.id),playable:[...playable],techniques:[...techniques],joint:[...joint],groups,
    tracks,summons,bridges,shots,rings,bullets,collisions,bulletElements,bulletActions,inventory,triggerSkills,zeroConditions,conditions,triggerEffects,residueAssets,residueParams,specialStates,forceBreak,selectors,propertyChecks,nebula,timerLinks};
}
