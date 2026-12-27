-- Lua 5.4, run at repository root. Optional argument: existing empty directory for the all-scope fixture.
package.path = 'tools/client-export/?.lua;' .. package.path
local mod = require('main')
local ns = 'Azur.Core.MMap.'
local function obj(name, props)
  return setmetatable(props or {}, {__tostring=function() return name end})
end
local function list(items,name)
  return obj(name or 'Azur.Core.Collection.ConfigArray`1',{items=items,get_Length=#items})
end
local function enumerator(items) return obj('Enumerator',{items=items,at=0}) end
local function dict(key,v)
  return obj('Dictionary',{get_Count=1,GetEnumerator=function() return enumerator({obj('Pair',{get_Key=key,get_Value=v})}) end})
end
local function str(s) return obj(ns..'VString',{get_value=s,get_key=562611}) end
local function ref(n)
  return obj(ns..'UObjectId',{localId=n,assetPath=str('3259325f962c53b7b8f6973edcc4a9c0'),
    ToString='3259325f962c53b7b8f6973edcc4a9c0.' .. string.format('%X',n),get_isValid=n~=0})
end
local function wrapper(kind,offset)
  return obj(ns..'ConfigObject',{pointerOffset=offset,get_isValid=true,
    type=obj(ns..'VType',{get_typeName=str(ns..kind..', Assembly-CSharp')}),
    get_runtimeType=obj('System.RuntimeType',{get_FullName=ns..kind})})
end
local function run(mode)
  local all = mode == 'all'
  local repair = mode=='repair' or mode=='timeout'
  local g, files, classes, counts = {}, {}, {}, {}
  local state, ticks, stopped, resolving, ready = 'running',0,false,0,false
  local manager = obj('Lens.Gameplay.Modules.BigWorld.SkillConfigManager')
  local function class(name)
    if not classes[name] then classes[name] = obj(name,{class=true}) end
    return classes[name]
  end
  local function row(props) return obj('TableRow',props) end
  local rows = {
    TDPetTable = {[500004]=row({get_id=500004}),[500005]=row({get_id=500005}),[500006]=row({get_id=500006})},
    TDSkillsubEleValueTable = {}, TDSkillTable = {[550929]=row({get_id=550929}),[11]=row({get_id=11})},
    TDSkillLevelTable = {[1]=row({get_id=1,get_skillId=550929,get_subSkillId=12,get_level=1,get_coolDown=0,get_spCost=0,get_value=list({0})})},
    TDEnemyTable = {[400121]=row({get_id=400121,get_passiveSkillList=list({550929}),get_switchControlRemoveElements=list({})})},
    TDEnemyPackTable = {[20002019]=row({get_enemyId=400121,get_bornElement=list({600046,400065102})})},
    TDBattleBehaviortreeTable = {[400121]=row({get_behaviorTree=list({'boss.asset','a\tb\nc'},'System.String[]'),
      get_kiboBehaviorTree=list({}),get_kiboArenaBehaviorTree=list({}),get_subTrees=dict('stage',list({'second.asset'},'System.String[]')),
      get_paramStr=dict(str('limit'),'value'),get_paramBool=dict('enabled',false),get_paramFloat=dict('threshold',0.25),get_paramInt=dict('zero',0)})},
    TDWorldMonsterActionMapTable = {[1]=row({get_id=1})}, TDSkillTuningPerformanceTable = {[1]=row({get_id=1})},
    TDWorldBuffTable = {[1]=row({get_id=1})},
  }
  for i=1,259 do rows.TDSkillsubEleValueTable[i]=row({get_id=i,get_skillId=550929,get_elementId=i==1 and 7 or 8,
    get_level=i,get_overrideDuration=0,get_valueParam=dict(1,i)}) end
  local tracks = {ref(-1214574044936151804),ref(0),ref(2),ref(3)}
  for i=5,157 do tracks[i]=ref(i) end
  tracks[6]=ref(5)
  local player = obj(ns..'ConfigSkillPlayerData',{get_skillId=12,get_frameCountDict=list({obj('Frame',{get_frameCount=210,get_key=0})}),
    get_skillTrackDataPaths=list({'normal.asset'},'System.String[]'),get_skillTrackDatas=list(tracks)})
  local data = obj(ns..'ConfigSkillControlData',{get_skillId=550929,get_isValidConfig=true,get_framePerSecond=60,
    get_switchByMoveType=false,get_skillPlayers=list({player})})
  local function meta(name,isStatic,params,returns)
    return {name=name,static=isStatic or false,params=params or {},returns=returns or 'System.Int32'}
  end
  local methods = {
    [ns..'ConfigStore']={meta('ChangeObject',true,{ns..'UObjectId'},ns..'ConfigObject'),
      meta('GetObject',true,{ns..'UObjectId'},ns..'ConfigObject')},
    [ns..'ConfigBehaviorlineTrackControlData']={'get_behaviorlineControl','get_trackGroupIndex'},
    [ns..'ConfigBehaviorlineControlData']={'get_eventFrame','get_behaviorList','get_startFrame','get_endFrame'},
    [ns..'ConfigSkillBehaviorData']={'get_elementList','get_frameCount','get_bulletId','get_startFrame','get_bad',
      'get_offset','get_gravityCurve','get_animCurve','get_vectorArray'},
    ['Lens.Gameplay.Modules.BigWorld.MyVector3']={'get_normalized','get_magnitude','get_sqrMagnitude'},
    [ns..'ConfigAnimationCurve']={'get_Length','get_keys'},
    [ns..'ConfigMyCurve']={'get_Length','get_keys'},
    [ns..'ConfigTDamageElementParams']={'get_elementConfigId','get_elementName','get_damageType','get_formulaParams','get_isValidConfig'},
    [ns..'ConfigTBuffElementParams']={'get_duration','get_triggerElementId','get_maxStack','get_cycle','get_empty','get_large'},
    [ns..'ConfigFormulaParams']={'get_function_1','get_function_2'},
    [ns..'ConfigBulletConfig']={'get_elementList','get_bulletId','get_isValidConfig'},
    [ns..'ConfigResourceMap']={'get_elements','get_bulletElements','get_bullets','get_allSummonInfos','get_extraSkills','get_allSkillAnimations'},
    [ns..'ConfigSummonInfo']={'get_summonUnitID','get_inheritType'},
    ['Dictionary']={'get_Count',meta('ContainsKey',false,{'System.String'})},
    ['Azur.Core.Collection.ConfigArray`1']={'get_Length',meta('get_Item',false,{'System.Int32'})},
  }
  function g.find(space,name)
    if name=='SkillConfigManager' then return manager end
    if space=='Azur.Gameplay.Table' then
      local c=class(space..'.'..name)
      local t=rows[name] or {}
      local keys={}
      for k in pairs(t) do keys[#keys+1]=k end
      table.sort(keys)
      c.s_Instance=ready and obj('TableInstance',{m_KeyIsInt=true,get_count=#keys,GetKeysEnumerator=enumerator(keys)}) or nil
      c.GetData=function(k) return t[k] end
      return c
    end
    return class(space..'.'..name)
  end
  function g.find_classes(pattern)
    if pattern=='Table' then
      local out={}
      for name in pairs(rows) do out[#out+1]=class('Azur.Gameplay.Table.'..name) end
      for i=1,50 do out[#out+1]=class('Azur.Gameplay.Table.TDBattleSample'..i..'Table') end
      return out
    end
    if pattern=='Azur.Core.' and mode~='unsupported' then return {class(ns..'ConfigStore')} end
    return {}
  end
  function g.typeof(v)
    if tostring(v)==ns..'ConfigMyCurve' and not counts.curveTimeout then
      counts.curveTimeout=true; error('Lua callback exceeded its 100 ms execution budget')
    end
    return class(tostring(v))
  end
  function g.fields(c)
    if tostring(c)==ns..'ConfigKeyframe' then return {{name='time'},{name='value'}} end
    return {}
  end
  function g.methods(c)
    local name=tostring(c)
    if name:match('^Azur%.Gameplay%.Table') then return {meta('GetData',true,{'System.Int32'}),meta('HasKey',true,{'System.Int32'})} end
    local result={}
    for i,m in ipairs(methods[name] or {}) do result[i]=type(m)=='table' and m or meta(m) end
    if name=='TableRow' then
      for _,key in ipairs({'id','enemyId','bornElement','passiveSkillList','behaviorTree','subTrees','paramFloat','paramBool','paramStr'}) do
        result[#result+1]=meta('get_'..key)
      end
    end
    return result
  end
  function g.get(v,k)
    assert(v~=g,'game API passed instead of managed object')
    if k=='s_Instance' then return v[k] end; assert(v[k]~=nil,k); return v[k]
  end
  function g.new(c) return obj(tostring(c),{fresh=true}) end
  function g.invoke(v,k,sig,arg1)
    if repair and k=='get_id' and v.get_id==500005 then
      assert(counts.lastTick~=ticks,'retry must wait for next frame')
      counts.lastTick=ticks
      counts.failed=(counts.failed or 0)+1
      if mode=='timeout' or counts.failed==1 then error('Lua callback exceeded its 100 ms execution budget') end
    end
    if k=='MoveNext' then v.at=v.at+1; return v.at<=#v.items end
    if k=='get_Current' then return v.items[v.at] end
    if k=='get_Item' or k=='GetValue' then
      if v.fail then error('simulated field error') end
      assert(sig[1]=='System.Int32' and (k=='GetValue')==(tostring(v)=='System.String[]'))
      return v.items[arg1+1]
    end
    if k=='GetById' then if arg1==550929 then return data end; return nil end
    if k=='GetSkillControlConfig' then
      if arg1==12 then
        local map=obj(ns..'ConfigResourceMap',{get_elements=list({ref(65)}),get_bulletElements=list({720,8}),
          get_bullets=list({str('Config/Battle/BulletList/ast_bullet_107001011.asset')}),get_extraSkills=list({}),
          get_allSkillAnimations=list({}),get_allSummonInfos=list({obj(ns..'ConfigSummonInfo',{get_summonUnitID=99,get_inheritType=3})})})
        return obj('Control',{get_isValidConfig=true,get_skillControlData=obj('Empty',{
          get_skillPlayers=list({}),get_framePerSecond=60,get_skillId=12,get_isValidConfig=true,get_switchByMoveType=false}),
          get_skillResourceMaps=list({map}),get_skillResourceMap=map})
      end
      return nil
    end
    if k=='GetObject' then
      resolving=resolving+1
      assert(sig[1]==ns..'UObjectId')
      if arg1.localId==-1214574044936151804 then return wrapper('ConfigBehaviorlineTrackControlData',100) end
      if arg1.localId==999 then return wrapper('ConfigSkillBehaviorData',101) end
      if arg1.localId==5 then return wrapper('ConfigBehaviorlineTrackControlData',105) end
      if arg1.localId==2 then error('unavailable') end
      if arg1.localId==3 then local w=wrapper('ConfigSkillBehaviorData',102); w.get_runtimeType.get_FullName=ns..'ConfigUnknown'; return w end
      return nil
    end
    if k=='GetElement' then
      counts[arg1]=(counts[arg1] or 0)+1
      if arg1==600046 then return nil end
      return wrapper(arg1==7 and 'ConfigTDamageElementParams' or 'ConfigTBuffElementParams',arg1)
    end
    if k=='GetBulletConfig' then assert(sig[1]=='System.UInt32'); return obj(ns..'ConfigBulletConfig',{get_bulletId=arg1,get_isValidConfig=true,get_elementList=list({8})}) end
    if k=='set_pointerOffset' then
      assert(v.fresh and arg1~=102,'only fresh typed views may be bound')
      v.get_pointerOffset,v.get_isValidConfig=arg1,true
      if arg1==100 then
        v.get_trackGroupIndex=0
        v.get_behaviorlineControl=list({obj(ns..'ConfigBehaviorlineControlData',{get_eventFrame=list({0,7}),get_startFrame=0,get_endFrame=60,get_behaviorList=list({ref(999)})})})
      elseif arg1==105 then v.get_trackGroupIndex=2; v.get_behaviorlineControl=list({})
      elseif arg1==101 then
        v.get_elementList=list({8,7}); v.get_startFrame=7; v.get_frameCount=4; v.get_bulletId=55
        local function fixed(x) return obj('Lens.Gameplay.Modules.BigWorld.MyFloat',{_serializedValue=x}) end
        v.get_offset=obj('Lens.Gameplay.Modules.BigWorld.MyVector3',{x=fixed(-100),y=fixed(0),z=fixed(23)})
        v.get_vectorArray=list({v.get_offset,obj('UnityEngine.Vector3',{x=0,y=1,z=2})})
        local frames=list({obj(ns..'ConfigKeyframe',{time=0.25,value=4})})
        v.get_gravityCurve=obj(ns..'ConfigMyCurve',{get_Length=fixed(12),get_keys=frames})
        v.get_animCurve=obj(ns..'ConfigAnimationCurve',{get_Length=1.5,get_keys=frames})
      elseif arg1==7 then
        v.get_elementConfigId=7; v.get_elementName='test'; v.get_damageType=2
        v.get_formulaParams=obj(ns..'ConfigFormulaParams',{get_function_1=1,get_function_2=2053})
      else
        v.get_duration=0; v.get_maxStack=3; v.get_triggerElementId=9; v.get_cycle=v; v.get_empty=list({})
        v.get_large=list({}); v.get_large.get_Length=1025
        if mode=='guard' then v.get_large.fail=true end
      end
      return
    end
    if k=='get_normalized' or k=='get_magnitude' or k=='get_sqrMagnitude' then counts.derived=true; error('derived vector') end
    if k=='get_bad' then error('isolated getter') end
    local value=v[k]
    if type(value)=='function' then return value(arg1) end
    assert(value~=nil,k); return value
  end
  local ctx={game=g,setting=function() return repair and 'repair-pet' or all and 'all' or 'skills' end,
    report=function(s,msg)
      if msg:find('precision skills',1,true) then counts.progress=msg end
      state=s; if s=='failed' and mode~='disk' and mode~='guard' and mode~='timeout' then error(msg) end
    end,
    write_state=function(name,text)
      assert(#text<=4*1024*1024)
      if mode=='disk' and name:match('precision%-data') then return false end
      files[name]=text
    end}
  mod.on_start(ctx)
  for _=1,10 do mod.on_tick(ctx) end
  assert(files['waiting.txt']:match('STATUS WAITING') and not files['waiting.txt']:find('WORLD'))
  ready=true
  while state=='running' and ticks<3000 do
    ticks=ticks+1
    local before=resolving
    mod.on_tick(ctx)
    assert(resolving-before<40,'unbounded reference work')
    if mode=='stop' and resolving>2 then stopped=true; break end
  end
  if not stopped then mod.on_tick(ctx) end
  assert(mod.on_stop(ctx))
  if repair then
    local report=assert(files['repair-4.2.2.txt'])
    assert(not files['export-4.2.2.txt'] and resolving==0)
    for key in pairs(files) do assert(not key:match('^v')) end
    if mode=='timeout' then
      assert(state=='failed' and counts.failed==4 and report:find('pet PARTIAL expected=3 seen=3 written=2 pages=1 errors=1',1,true))
    else
      assert(state=='active' and counts.failed==2 and report:find('RETRIES pet 1',1,true))
      assert(files['repair-4.2.2-pet-0001.tsv']=='rowId\tfields\n500004\tget_id=500004\n500005\tget_id=500005\n500006\tget_id=500006\n')
    end
    return
  end
  local report=assert(files['export-4.2.2.txt'])
  if mode=='stop' then assert(stopped and report:find('STATUS STOPPED')); return end
  if mode=='disk' then assert(state=='failed' and report:find('STATUS PARTIAL')); return end
  if mode=='guard' then assert(state=='failed' and report:find('precision safety stop',1,true)); return end
  assert(state=='active' and report:find('STATUS COMPLETE'),report)
  assert(counts.progress:find('/3 |',1,true) and counts.progress:find('errors=',1,true))
  assert(report:find('TIMING ok=1 missing=1 empty=1 errors=0 limited=0 incompleteMetadata=2'),report)
  assert(files['v4.2.2-skill-timing-0001.tsv']:find('0:0:normal.asset',1,true))
  assert(files['v4.2.2-element-config-0001.tsv']:find('damageView=UNSUPPORTED',1,true))
  local pages={}
  for i=1,100 do local page=files[('v4.2.2-precision-data-%04d.tsv'):format(i)]; if not page then break end; pages[i]=page end
  assert(#pages>=2)
  local text=table.concat(pages)
  local function has(s) assert(text:find(s,1,true),s) end
  has('localId=-1214574044936151804'); has('get_duration=0'); has('get_maxStack=3'); has('get_function_2=2053')
  has('CYCLE'); has('LIMIT'); has('EMPTY'); has('request\telement\t9\troot\tOK'); assert(counts[9]==1)
  has('resources.get_skillResourceMaps[0].get_bullets[0]'); has('resources.get_skillResourceMap.get_elements[0]')
  has('get_summonUnitID=99'); has('get_inheritType=3'); has('ast_bullet_107001011.asset'); assert(counts[720]==1 and not counts[107001011])
  if mode=='unsupported' then has('UNRESOLVED'); assert(resolving==0)
  else
    has('get_eventFrame\tOK'); has('0=0;1=7'); has('get_startFrame=7'); has('get_bad\tERROR'); has('CONFLICT'); has('request\tbullet\t55')
    has('get_offset.x=_serializedValue:-100'); has('get_offset.y=_serializedValue:0'); has('get_Length._serializedValue=12')
    has('get_Length=1.5'); has('time=0.25;value=4'); has('components\tx=0;y=1;z=2'); has('\trow:')
    assert(counts.curveTimeout and report:find('RETRIES precision-data 1',1,true))
    assert(not counts.derived and not text:find('get_normalized',1,true))
    assert(report:find('PRECISION field skill ERROR 1\n',1,true),report)
  end
  if all then
    has('request\telement\t400065102'); has('request\telement\t600046\troot\tMISSING'); has('second.asset'); has('550929')
    local tree=files['v4.2.2-battleBehaviortree-0001.tsv']
    for _,s in ipairs({'get_behaviorTree=[boss.asset|a\\tb\\nc]','{stage=[second.asset]}','{enabled=false}','{limit=value}'}) do assert(tree:find(s,1,true),tree) end
    assert(files['v4.2.2-worldMonsterActionMap-0001.tsv'] and files['v4.2.2-skillTuningPerformance-0001.tsv'] and files['v4.2.2-worldBuff-0001.tsv'])
    if arg[1] then for name,content in pairs(files) do local file=assert(io.open(arg[1]..'/'..name,'wb')); file:write(content); file:close() end end
  end
  print(mode,ticks,#pages,'pages')
end
for _,mode in ipairs({'repair','timeout','stop','disk','guard','unsupported','skills','all'}) do run(mode) end
print('export tests passed')
