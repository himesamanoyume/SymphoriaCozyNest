import assert from 'node:assert/strict';

// 只接受同一播放器、独立发射行为、资源元素和技能等级行均能对上的组合。
// 帧和额外延迟记录发射时刻。目标距离未知，不能写入直接接触表。
const volleys={
  10700215:[0,107002158,3],10800315:[0,108003130,3],11200225:[0,112002086,5],11200249:[1,112002100,4],
  31096301:[0,310963001,3],31096303:[0,310963013,5],48014103:[0,480141023,3],48014104:[0,480141010,6],
  50013801:[0,500138007,3],50013901:[0,500139007,6],50051601:[0,500516001,8],50074801:[0,500748023,5],
};
const fields=text=>Object.fromEntries(text.split(';').map(s=>s.split('=')));
const behaviorPath=/^player\[(\d+)\]\.track\[\d+\]\.resolved\.view\.get_behaviorlineControl\[\d+\]\.get_behaviorList\[\d+\]\.resolved\.view$/;

export function attackTiming(timings,owners) {
  const launches={}, effects={}, groups=new Map(), coffin={},petEvents={};
  let behavior;
  function read(kind,id,path,type,text,track,control) {
    const rule=volleys[id];
    if (!rule && id!=='10101412' && id!=='10101413') return;
    if (rule && kind==='link' && path.startsWith(`resources.get_skillResourceMaps[${rule[0]}].get_bulletElements[`)) {
      (effects[id]??=[]).push(+text);
    }
    if (kind!=='object' || !path.startsWith(`player[${rule?.[0]??0}].`)) return;
    if (id==='10101412' && type.endsWith('.ConfigEventBridgeBehaviorData') && path.startsWith('player[0].track[4].')) {
      const f=fields(text);
      assert.deepEqual([track.get_mute,track.get_trackGroupIndex,control.get_startFrame,f.get_timelineGroupIndex,
        f.get_targetExecutionEnvironment,f.get_bridge,f.get_type,f.get_interruptBehavior,f.get_skillId,
        f.get_allowAttack,f.get_allowSkill1,f.get_allowSkill2,f.get_allowSkill3],
      ['false','0',f.get_startFrame,'0','3','3','0','0','0','true','true','true','true']);
      coffin.cancel=+f.get_startFrame;
      coffin.end=Math.min(+control.get_endFrame,timings[id].frames);
    }
    if (id.startsWith('5') && path.includes('.get_behaviorList[')) {
      const f=fields(text);
      if (type.endsWith('.ConfigTTriggerElementParams') && ['500138010','500139013'].includes(f.get_elementConfigId)) {
        assert.deepEqual([track.get_mute,track.get_trackGroupIndex,f.get_timeExeFirstFrame,f.get_duration],['false','0','true','16000']);
        (petEvents[id]??={}).buff=+control.get_startFrame;
      }
      if (id==='50013901' && f.get_elementConfigId==='150' && path.endsWith('.get_elementDataList[0].resolved.view')) {
        assert.equal(track.get_mute,'false');
        (petEvents[id]??={}).mark=+control.get_startFrame;
      }
      if (id==='50051601' && f.get_elementConfigId==='500516003' && f.get_consume==='true') {
        assert.deepEqual([track.get_mute,track.get_trackGroupIndex,f.get_consumeLayerNum],['false','0','1']);
        (petEvents[id]??={}).mark=+control.get_startFrame;
      }
    }
    if (behaviorPath.test(path)) {
      behavior=undefined;
      if (!['ConfigCreateBulletBehaviorData','ConfigSummonBehaviorData','ConfigInjectToOwnElementBehaviorData'].includes(type.split('.').pop())) return;
      const f=fields(text);
      if (track?.id!==id || control?.id!==id || !path.startsWith(control.path+'.get_behaviorList[') ||
        !control.path.startsWith(track.path+'.get_behaviorlineControl[') || track.get_mute!=='false' ||
        track.get_trackGroupIndex!=='0' || f.get_timelineGroupIndex!=='0' || f.get_targetExecutionEnvironment!=='3' ||
        control.get_startFrame!==f.get_startFrame || f.get_frameCount!=='1') return;
      if (type.endsWith('.ConfigCreateBulletBehaviorData') && rule) behavior={id,path,frame:+f.get_startFrame};
      if (f.get_summonUnitId==='480141') {
        assert.deepEqual([f.get_summonLifeTime,f.get_summonCount,f.get_summonDelayTime],['21000','1','0']);
        coffin[id]=+f.get_startFrame;
      }
      if (id==='10101413' && path.startsWith('player[0].track[19].') && type.endsWith('.ConfigInjectToOwnElementBehaviorData')) coffin.buff=+f.get_startFrame;
      return;
    }
    if (id==='10101413' && path.startsWith('player[0].track[19].') && path.endsWith('.get_elementDataList[2].resolved.view')) {
      const f=fields(text);
      assert.equal(type,'Azur.Core.MMap.ConfigTBuffElementParams');
      assert.equal(f.get_elementConfigId,'101014123');
      coffin.buffMs=+f.get_time;
    }
    if (!behavior || behavior.id!==id || !path.startsWith(behavior.path+'.get_bulletShootDataConfigs[')) return;
    if (type.endsWith('.ConfigBulletShootDataConfig') && /\.get_bulletShootDataConfigs\[\d+\]$/.test(path)) {
      groups.set(id+':'+path,{count:+fields(text).get_bulletCount,shots:[]});
    } else if (type.endsWith('.ConfigBulletBornConfig')) {
      const base=path.replace(/\.get_bullets\[\d+\]$/,''),group=groups.get(id+':'+base);
      assert(group,`缺少发射器 ${id}/${path}`);
      const f=fields(text),delay=+f.get_delayTime,bullet=+f.get_bulletId;
      assert(Number.isSafeInteger(delay) && delay>=0 && bullet>0 && behavior.frame>0);
      group.shots.push(bullet);
      const entry=launches[id]??={player:rule[0],element:rule[1],shots:[]};
      entry.shots.push({frame:behavior.frame,delay,bullet});
    }
  }
  function finish(contacts) {
    for (const [key,g] of groups) assert.equal(g.shots.length,g.count,key);
    for (const [id,[player,element,count]] of Object.entries(volleys)) {
      const {shots}=launches[id];
      assert.equal(shots.length,count,id);
      assert(owners.get(id)?.has(element) && effects[id]?.includes(element),`弹道元素归属变化 ${id}`);
      assert.deepEqual(effects[id].filter(el=>owners.get(id).has(el)),[element],`多种攻击元素 ${id}`);
      const {fps,frames,players}=timings[id];
      const ms=shot=>shot.frame*1000/fps+shot.delay;
      shots.sort((a,b)=>ms(a)-ms(b));
      assert(ms(shots.at(-1))<(players?.[player]??frames)*1000/fps,id);
      if (id!=='31096301') assert(!contacts[id]?.[element],`存在直接攻击 ${id}`);
    }
    assert.deepEqual(contacts['31096301'][310963001],{player:0,frames:[54]});
    assert.deepEqual(launches['31096303'].shots.map(s=>s.delay),[0,120,240,360,480]);
    assert.deepEqual(petEvents,{50013801:{buff:45},50013901:{buff:59,mark:20},50051601:{mark:5}});
    assert.deepEqual(coffin,{10101412:5,10101413:252,buff:191,buffMs:24000,cancel:60,end:305});
    assert.equal(timings['10101412'].fps,60);
    assert.equal(timings['10101413'].fps,60);
    for (const [id,el,frames] of [[48014101,480141008,[16]],[48014101,480141009,[21,26,31]],
      [48014102,480141018,[23]],[48014102,480141019,[30,37,44]],[48014107,480141031,[77,88]],[48014108,480141037,[123,134]]]) {
      assert.deepEqual(contacts[id][el],{player:0,frames});
      assert.equal(timings[id].fps,60);
    }
    return {launches,coffin,petEvents};
  }
  return {read,finish};
}

// 行为树通过敌人 propertyId → unit_property.behavior 找到，不能直接把召唤单位编号当树编号。
export function summonBehavior(cn,table) {
  const enemy=table('enemy').find(r=>r.get_id==='310963');
  const reference=cn.table('enemy').rows.find(r=>r.id===310963);
  assert.equal(+enemy.get_propertyId,reference.propertyId);
  assert.equal(enemy.get_skillList,`{${reference.skillList.replaceAll('#','=').replaceAll('|',',')}}`);
  const unit=cn.table('unit_property').rows.find(r=>r.id===reference.propertyId);
  const tree=cn.table('battle_behaviortree').rows.find(r=>r.id===unit.behavior);
  assert.equal(tree.behaviorTree,'Config/Battle/BehaviorTree/ast_behavior_pet_4leg_luluka_310283.asset');
  const pc=table('battleBehaviortree').find(r=>+r.get_id===tree.id);
  const verify=(text,raw)=>{
    const parsed=Object.fromEntries(raw.slice(1,-1).split(',').map(s=>s.split('=')));
    const values=Object.fromEntries(text.split('|').map(s=>s.split('#')));
    for(const [k,v] of Object.entries(values)) assert(Math.abs(+v-Number(parsed[k]))<1e-5,`战场参数 ${k}`);
    return Object.fromEntries(Object.entries(values).map(([k,v])=>[k,+v]));
  };
  const params=verify(tree.paramFloat,pc.get_paramFloat);
  const items=table('battlefieldItem');
  const item=id=>{
    const source=cn.table('battlefield_item').rows.find(r=>r.id===id),row=items.find(r=>+r.get_id===id);
    assert.equal(row.get_skillList,`{${source.skillList.replaceAll('#','=').replaceAll('|',',')}}`);
    return verify(source.param,row.get_param);
  };
  const {IntervalTime}=item(480141);
  assert.equal(IntervalTime,3);
  const moves=cn.table('skillsub_logic').rows.filter(r=>[31096301,31096302,31096303,31096304].includes(r.skillId));
  return {tree:tree.id,params,coffinIntervalMs:IntervalTime*1000,vitalityDelay:item(480066).Delay,
    moves:Object.fromEntries(moves.map(r=>[r.skillId,{cooldown:r.coolDown,initial:r.coolDownDefault,priority:r.castPriority,weight:r.castPriorityWeight}]))};
}
