import assert from 'node:assert/strict';

// 只接受同一播放器、独立发射行为、资源元素和技能等级行均能对上的组合。
// 帧和额外延迟记录发射时刻。目标距离未知，不能写入直接接触表。
const volleys={
  10700201:[0,107002137,2],10700202:[0,107002248,4],
  10700115:[0,107001147,3],10700142:[0,107001188,5],10700212:[0,107002252,6],
  50018502:[0,500185003,2],50000102:[0,500001032,3],
  10700215:[0,107002158,3],10800315:[0,108003130,3],11200225:[0,112002086,5],11200249:[1,112002100,4],
  11200210:[1,112002116,14],
  31096301:[0,310963001,3],31096303:[0,310963013,5],48014103:[0,480141023,3],48014104:[0,480141010,6],
  50013801:[0,500138007,3],50013901:[0,500139007,6],50051601:[0,500516001,8],50074801:[0,500748023,5],
  50014001:[0,500140012,12],50055701:[0,500557000,5],50075001:[0,500750000,5],
};
const fields=text=>Object.fromEntries(text.split(';').map(s=>s.split('=')));
const behaviorPath=/^player\[(\d+)\]\.track\[\d+\]\.resolved\.view\.get_behaviorlineControl\[\d+\]\.get_behaviorList\[\d+\]\.resolved\.view$/;

// 重击两个播放器共用伤害和状态包，必须保留两套独立时钟。按 row 引用验证授权和移除指向同一切换元素。
function misaEffects() {
  const heavy=[[],[]],packages=[],switches=[],refs=new Map(),gates=[],resistance=[];
  let injection;
  function read(kind,id,path,type,text,track,control,index,via) {
    if (!['10700204','10700210','10700213','10700249'].includes(id)) return;
    const player=+path.match(/^player\[(\d+)\]/)?.[1];
    if (kind==='object' && behaviorPath.test(path)) {
      injection=undefined;
      if (!/ConfigInjectTo(TargetKeyFrame|OwnElement)BehaviorData$/.test(type)) return;
      const f=fields(text);
      injection={id,path,frame:+f.get_startFrame,valid:track.id===id && track.get_mute==='false' && track.get_trackGroupIndex==='0' &&
        control.get_startFrame===f.get_startFrame && f.get_targetExecutionEnvironment==='3' && f.get_timelineGroupIndex==='0'};
    }
    if (kind==='ref') {
      const el=+text.match(/ast_(\d+)\.asset$/)?.[1];
      if (![107002224,107002256,107002296,107002279,107002276].includes(el)) return;
      if (via.startsWith('row:')) assert.equal(refs.get(+via.slice(4)),text);
      else refs.set(index,text);
      if (injection?.id!==id || !path.startsWith(injection.path+'.')) return;
      const {frame,valid}=injection;
      assert(valid,path);
      if (el===107002276) { switches.push([+id,player,frame]);return; }
      if (!/^\.get_elementBaseDatas\[\d+\]$/.test(path.slice(injection.path.length))) return;
      if (el===107002224) heavy[player].push(frame);
      else packages.push([+id,player,frame,el]);
    }
    if (kind==='object' && type.endsWith('ConfigTSwitchSkillIndexElementParams') && text.includes('get_elementConfigId=107002276;')) {
      const f=fields(text);
      assert.deepEqual([f.get_skillID,f.get_subSkillIndex,f.get_duration,f.get_pointerOffset],['10700210','1','-1','2106884']);
    }
    if (!path.startsWith('player[')) return;
    const root=id==='10700204' && path.startsWith('player[0].track[18]') && /get_elementBaseDatas\[[234]\]\.resolved\.view/.test(path);
    const toggle=id==='10700210' && path.startsWith('player[0].track[22]') && path.includes('.get_elementDataList[0].resolved.view.get_elementDataList[0].resolved.view');
    if (!root && !toggle) return;
    if (kind==='object' && (type.endsWith('ConfigTBuffElementParams') || type.endsWith('ConfigTSwitchSkillIndexElementParams') || type.endsWith('ConfigTChangePropertyElementParams'))) {
      const f=fields(text),el=+f.get_elementConfigId;
      if ([107002280,107002281].includes(el)) resistance.push({el,attr:+f.get_attributeID,mode:+f.get_calculateType});
      if (type.endsWith('ConfigTBuffElementParams') || toggle) gates.push({el,time:+(f.get_time??f.get_duration),max:+f.get_combineNumber});
    }
    const target=path.includes('.get_injectElementDataList[');
    if (target && !path.includes('.get_elementBaseDatas[2]')) return;
    const record=target?resistance.at(-1):gates.at(-1);
    if (kind==='object' && path.endsWith('.get_formulaParams')) record.formula=+fields(text)[target?'get_function_2':'get_function_1'];
    if (kind==='values' && path.endsWith('.get_functionParams')) record.param=+fields(text)[target?0:11];
  }
  function finish(contacts,timings) {
    assert.deepEqual(heavy,[[48,51,63,69,76,83,90],[17,20,32,38,45,52,59]]);
    assert.deepEqual([timings['10700210'].fps,timings['10700210'].frames],[60,330]);
    assert.deepEqual(switches,[[10700210,0,1],[10700210,1,1],[10700213,0,102]]);
    assert.deepEqual(packages,[[10700204,0,84,107002279],[10700204,0,84,107002256],[10700204,0,84,107002296],
      ...heavy.flatMap((frames,i)=>[107002256,107002296,107002279].map(el=>[10700210,i,frames[2],el])),[10700249,2,62,107002279]]);
    assert.deepEqual(contacts['10700249'][107002263],{player:2,frames:[62]});
    assert.deepEqual(gates.map(r=>[r.el,r.time,r.max,r.formula,r.param]),[[107002279,24000,-1,107214,2],[107002256,24000,1,107215,1],
      [107002296,24000,2,107214,1],[107002276,-1,0,107214,2]]);
    assert.deepEqual(resistance.map(r=>[r.el,r.attr,r.mode,r.formula,r.param]),[[107002281,65,1,5,-1500],[107002280,63,1,5,-1500]]);
    return {heavy,switches,packages,gates,resistance};
  }
  return {read,finish};
}

export function attackTiming(timings,owners) {
  const misa=misaEffects();
  const launches={}, effects={}, groups=new Map(), coffin={},petEvents={};
  const collision={},seeds=[],wind={},spend={},lumi=[];
  const basic=[],flowers=[];
  let animation,sharedAnimation=false;
  let behavior;
  function projectile(id,path,text) {
    if (!['107001151','107001153','107002007','107002008','107002012','107002013','500185021'].includes(id)) return;
    const item=collision[id]??={},f=fields(text);
    const logic='root.get_bulletLogicObjects[1]',action=logic+'.get_actionObjects[0]';
    if (path==='root') {
      assert.equal(f.get_bulletId,id);
      assert.equal(f.get_collision,'true');
      item.speed=+f.get_speed;
      if (id==='500185021') item.repeat=+f.get_repeatTime;
    }
    if (path===logic+'.get_conditionObjects[0]') item.condition=[+f.get_conditionType,+f.get_collisionEntityType,+f.get_delayTime];
    if (path===action) item.action=[+f.get_actionType,+f.get_doDelayActionTime,+f.get_doActionMaxCount];
    if (path===action+'.get_actionElementParameter.get_elementInfos[0]') item.element=+f.get_elementId;
    if (id==='107002012') {
      const trigger='root.get_bulletLogicObjects[3]',spawn=trigger+'.get_actionObjects[0]';
      const group=spawn+'.get_actionSummonBulletParameter.get_bulletShootDataConfigs[0]';
      if (path===trigger+'.get_conditionObjects[0]') item.trigger=[+f.get_conditionType,+f.get_collisionEntityType,+f.get_delayTime];
      if (path===spawn) item.spawn=[+f.get_actionType,+f.get_doDelayActionTime,+f.get_doActionMaxCount];
      if (path===group) item.count=+f.get_bulletCount;
      if (path===group+'.get_bullets[0]') item.child=[+f.get_bulletId,+f.get_delayTime];
    }
  }
  function read(kind,id,path,type,text,track,control,index,via) {
    if (id.startsWith('107002')) misa.read(kind,id,path,type,text,track,control,index,via);
    // 激浪旋冲仅复用了同源的纯动画轨道。检查身份与所有行为后才放行其余九个攻击框。
    if (id==='50018601' && path.startsWith('player[0].track[0]')) {
      if (path==='player[0].track[0]' && kind==='ref') animation={index,text,types:[]};
      if (kind==='object' && behaviorPath.test(path)) animation.types.push(type);
    }
    if (id==='50018602' && path==='player[0].track[0]' && kind==='ref') {
      assert.equal(via,`row:${animation.index}`);
      assert.equal(text,animation.text);
      assert.deepEqual(animation.types,['Azur.Core.MMap.ConfigAnimationBehaviorData']);
      sharedAnimation=true;
      return true;
    }
    const rule=volleys[id];
    if (!rule && !['10101412','10101413','50018602','10700113','10700162','10700203','10700213','48005603'].includes(id)) return;
    if (kind==='ref' && path.startsWith('player[0].') && control?.id===id && path.startsWith(control.path+'.get_behaviorList[')) {
      const el=+text.match(/ast_(\d+)\.asset$/)?.[1];
      const frame=+control.get_startFrame;
      if (id==='10700203' && el===107002220 && path.endsWith('.get_toOwnElementBaseDatas[0]')) flowers.push(frame);
      if (id==='10700212' && /\.get_toOwnElementBaseDatas\[\d+\]$/.test(path)) {
        if (el===107002214) seeds.push(frame);
        if (el===750) wind.misa=frame;
      }
      if (id==='48005603' && /\.get_elementBaseDatas\[0\]$/.test(path)) lumi.push([frame,el]);
      if (id==='10700162' && path.endsWith('.get_toOwnElementDatas[0].resolved.view.get_injectElementDataEffects[0].get_elements[0]')) assert.equal(el,599);
      if (id==='10700142' && path.startsWith('player[0].track[40].') && path.endsWith('.get_notDelElementDataList[0]') && el===750) {
        assert.deepEqual([track.get_mute,track.get_trackGroupIndex],['false','11']);
        wind.echo=frame;
      }
    }
    if (rule && kind==='link' && path.startsWith(`resources.get_skillResourceMaps[${rule[0]}].get_bulletElements[`)) {
      (effects[id]??=[]).push(+text);
    }
    if (kind!=='object' || !path.startsWith(`player[${rule?.[0]??0}].`)) return;
    if (/^1070020[123]$/.test(id) && type.endsWith('.ConfigEventBridgeBehaviorData') && control.get_trackName==='技能衔接') {
      const f=fields(text);
      assert.deepEqual([track.get_mute,track.get_trackGroupIndex,f.get_targetExecutionEnvironment,f.get_timelineGroupIndex,
        f.get_type,f.get_bridge,f.get_interruptBehavior,f.get_baseOnInput,f.get_skillIndex,+f.get_skillId],
      ['false','0','3','0','1','0','0','false','0',+id+1]);
      assert.equal(+control.get_endFrame,+f.get_startFrame + +f.get_frameCount);
      basic[+id-10700201]=+f.get_startFrame;
    }
    if (id==='10700142' && type.endsWith('.ConfigBoardCastBehaviorData') && control.get_trackName==='广播-露米响应技能') {
      const f=fields(text);
      assert.deepEqual([track.get_mute,track.get_trackGroupIndex,f.get_boardCastType,f.get_value,f.get_targetExecutionEnvironment],['false','0','0','3','3']);
      wind.response=+f.get_startFrame;
    }
    if (id==='10700162' && type.endsWith('.ConfigTConsumePackElementParams') && path.endsWith('.get_toOwnElementDatas[0].resolved.view')) {
      const f=fields(text);
      assert.deepEqual([track.id,track.get_mute,track.get_trackGroupIndex,f.get_elementConfigId,f.get_consume,f.get_consumeLayerMaxNum],
        [id,'false','0','107001288','true','1']);
      wind.extra=+control.get_startFrame;
    }
    if (id==='10700213' && type.endsWith('.ConfigSummonBehaviorData')) {
      const f=fields(text);
      if (['480041','480042'].includes(f.get_summonUnitId)) {
        assert.deepEqual([track.get_mute,track.get_trackGroupIndex,f.get_startFrame,f.get_summonDelayTime,f.get_summonLifeTime,f.get_summonCount,f.get_summonCountType],
          ['false','0','135','0','15000','3','1']);
        (wind.ultSeeds??=[]).push(+f.get_summonUnitId);
        wind.ultSpawn=+f.get_startFrame;
      }
    }
    if ((id==='10700212'||id==='10700203') && type.endsWith('.ConfigTSummonElementParams') && path.endsWith('get_toOwnElementBaseDatas[0].resolved.view')) {
      const f=fields(text);
      if (['107002214','107002220'].includes(f.get_elementConfigId)) assert.equal(f.get_summonCountType,'2');
      if (f.get_elementConfigId==='107002214') wind.seed=[+f.get_summonUnitId,+f.get_summonCount,+f.get_summonTotalMaxCount,+f.get_summonLifeTime,+f.get_summonDelayTime];
      if (f.get_elementConfigId==='107002220') wind.flower=[+f.get_summonUnitId,+f.get_summonCount,+f.get_summonTotalMaxCount,+f.get_summonLifeTime,+f.get_summonDelayTime];
    }
    if ((id==='10700113'||id==='10700142') && type.endsWith('.ConfigTConsumePackElementParams') && /\.get_toOwnElementBaseDatas\[\d+\]\.resolved\.view$/.test(path)) {
      const f=fields(text);
      assert.equal(track.get_mute,'false');
      assert.equal(track.get_trackGroupIndex,'0');
      if (f.get_elementConfigId==='107001283') assert.equal(f.get_skillId_2,'10700162');
      spend[f.get_elementConfigId]=[+control.get_startFrame,f.get_consume,+f.get_consumeLayerNum,+f.get_consumeLayerMaxNum];
    }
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
      if (path.endsWith('.get_elementDataList[0].resolved.view') && ['50018502','50018602'].includes(id)) {
        const key=f.get_elementConfigId;
        if (key==='500185021' || key==='540070' || key==='750') {
          assert.deepEqual([track.id,track.get_mute,track.get_trackGroupIndex,control.get_trackGroupIndex],[id,'false','0','0']);
          if (key!=='750') assert.deepEqual([+f.get_time,+f.get_attributeID],[16000,key==='540070'?222:229]);
          (petEvents[id]??={})[key==='750'?'mark':key==='540070'?'self':'buff']=+control.get_startFrame;
        }
      }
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
    assert.deepEqual(launches['11200210'].shots,[35,98].flatMap(frame=>Array.from({length:7},(_,i)=>({frame,delay:75*i,bullet:112002011}))));
    assert.deepEqual([timings['11200210'].players[1],timings['11200210'].players[3]],[242,242]);
    assert(sharedAnimation);
    assert.deepEqual(contacts['50018602'],{500186001:{player:0,frames:[25,27,30,32,34,36]},500186002:{player:0,frames:[49,53,57]}});
    assert.deepEqual(petEvents,{50013801:{buff:45},50013901:{buff:59,mark:20},50051601:{mark:5},50018502:{buff:68,mark:68},50018602:{self:13}});
    for (const [bullet,speed,element] of [[107001151,45,107001147],[107001153,40,107001188],[107002007,25,107002137],[107002008,25,107002248],[107002012,30,107002252],[107002013,35,107002252],[500185021,20,500185003]]) {
      const item=collision[bullet];
      assert.deepEqual([item.speed,item.element,item.condition,item.action],[speed,element,[12,7,0],[0,0,bullet===500185021?-1:1]]);
      if (bullet!==107002013) assert(Object.values(launches).some(t=>t.element===element && t.shots.every(s=>s.bullet===bullet)));
    }
    const split=collision[107002012];
    assert.deepEqual([split.trigger,split.spawn,split.count,split.child],[[12,7,0],[3,0,1],1,[107002013,0]]);
    assert.equal(collision[500185021].repeat,500);
    assert.deepEqual(launches['50000102'].shots.map(s=>s.delay),[0,30,60]);
    assert.deepEqual(launches['10700201'].shots.map(s=>[s.frame,s.delay]),[[7,50],[7,100]]);
    assert.deepEqual(launches['10700202'].shots.map(s=>[s.frame,s.delay]),[[29,0],[29,50],[57,0],[57,100]]);
    assert.deepEqual(launches['10700212'].shots.map(s=>s.frame),[20,25,29,33,37,42]);
    assert.deepEqual(contacts['10700212'][107002253],{player:0,frames:[74,82,90,99,107,114]});
    assert.deepEqual(seeds.sort((a,b)=>a-b),[74,82,90,99]);
    assert.deepEqual(wind,{misa:74,seed:[480041,1,6,15000,0],flower:[480042,1,6,15000,0],echo:0,response:53,extra:26,ultSeeds:[480042,480041],ultSpawn:135});
    assert.deepEqual(basic,[14,93,87]);
    assert.deepEqual(flowers,[40,46,52,58,64,70]);
    assert.deepEqual(contacts['10700203'][107002082].frames,[...flowers,76,82,88,94,100]);
    assert.deepEqual(contacts['10700204'],{107002212:{player:0,frames:[49,56,63,70,77,90,96,102]},107002242:{player:0,frames:[84]}});
    for (const id of ['10700201','10700202','10700203','10700204','10700212','10700213','10700142','10700113','10700162','48005603']) assert.equal(timings[id].fps,60);
    assert.deepEqual(spend,{107001276:[10,'true',1,1],107001277:[133,'true',1,2],107001287:[133,'false',1,2],107001283:[133,'true',1,2],107001278:[165,'true',1,2]});
    assert.deepEqual(lumi,[[80,107001138],[85,107001158],[90,107001158],[95,107001158],[100,107001158]]);
    assert.deepEqual(coffin,{10101412:5,10101413:252,buff:191,buffMs:24000,cancel:60,end:305});
    assert.equal(timings['10101412'].fps,60);
    assert.equal(timings['10101413'].fps,60);
    for (const [id,el,frames] of [[48014101,480141008,[16]],[48014101,480141009,[21,26,31]],
      [48014102,480141018,[23]],[48014102,480141019,[30,37,44]],[48014107,480141031,[77,88]],[48014108,480141037,[123,134]]]) {
      assert.deepEqual(contacts[id][el],{player:0,frames});
      assert.equal(timings[id].fps,60);
    }
    return {launches,coffin,petEvents,collision,misa:misa.finish(contacts,timings),wind:{...wind,seeds,basic,flowers,lumi:lumi.map(([frame])=>frame),
      echoWood:spend[107001276][0],ultWind:spend[107001277][0],ultWood:spend[107001278][0]}};
  }
  return {read,projectile,finish};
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
