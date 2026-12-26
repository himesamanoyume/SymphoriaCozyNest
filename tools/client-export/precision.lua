-- Append-only evidence rows. A reference, a resolved object and a frame field are
-- separate facts. No inferred delays, impacts, damage types or buff durations.
local config = require('config')
local M = { header = 'kind\tsource\tid\tpath\tstatus\ttype\tvia\tdata' }
local NS, UID, OBJ = 'Azur.Core.MMap.', 'Azur.Core.MMap.UObjectId', 'Azur.Core.MMap.ConfigObject'
local INT = { 'System.Int32' }
local MAX_IDS, MAX_ITEMS, MAX_DEPTH = 65536, 1024, 12
-- Only serialize stored components. E.g. normalized returns a NEW vector on
-- every call, so neither reference equality nor offset cycle detection helps.
local BIG = 'Lens.Gameplay.Modules.BigWorld.'
local components = {
  [BIG .. 'MyFloat'] = {'_serializedValue'}, [BIG .. 'MyVector3'] = {'x','y','z'},
  [BIG .. 'MyVector2'] = {'x','y'}, ['UnityEngine.Vector2'] = {'x','y'},
  ['UnityEngine.Vector3'] = {'x','y','z'}, ['UnityEngine.Vector4'] = {'x','y','z','w'},
  ['UnityEngine.Quaternion'] = {'x','y','z','w'}, ['UnityEngine.Color'] = {'r','g','b','a'},
}
local function component(g, value, name)
  local number = g.get(value,name)
  if type(number) ~= 'number' and tostring(number) == BIG .. 'MyFloat' then
    return '_serializedValue:' .. tostring(assert(g.get(number,'_serializedValue')))
  end
  assert(type(number) == 'number','non-numeric component: ' .. name)
  return tostring(number)
end
local roots = {
  enemyPack = { get_bornElement = 'element' },
  enemyPropertyskill = { get_elementId = 'element' },
  enemy = { get_switchControlRemoveElements = 'element', get_passiveSkillList = 'passive' },
  skillsubLogic = { get_cleanupElementsOnSkillEnd = 'element' },
  abbysBuff = { get_buffid = 'buff', get_monsterbuffid = 'buff' },
  battleBehaviortree = { get_behaviorTree = 'tree', get_kiboBehaviorTree = 'tree',
    get_kiboArenaBehaviorTree = 'tree', get_subTrees = 'tree', get_paramFloat = 'tree',
    get_paramStr = 'tree', get_paramInt = 'tree', get_paramBool = 'tree' },
}
local targets = {
  elementId = 'element', elementList = 'element', elementIds = 'element', elementIdList = 'element',
  triggerElementId = 'element', triggerElementList = 'element', addElementList = 'element',
  removeElementList = 'element', targetElementList = 'element', ownElementList = 'element',
  bulletElements = 'element',
  bulletId = 'bullet', bulletID = 'bullet', bulletIdList = 'bullet', bulletSourceId = 'bulletSource',
}
-- ConfigResourceMap has per-player and aggregate variants. Paths and preload
-- counts describe assets, not attack counts. Only bulletElements carries IDs.
local resources = {
  'get_elements','get_bulletElements','get_bullets','get_bulletExtraPreloadCounts',
  'get_allSummonInfos','get_summonItemUnitID','get_summonUnitID','get_extraSkills',
  'get_henShinInfos','get_graphs','get_timelines','get_allSkillAnimations',
}
local function getter(g, value, name) return g.invoke(value, name, {}) end
local function attempt(fn, ...)
  local ok, value = pcall(fn, ...)
  if ok then return value end
end
local function scalar(v) return type(v) ~= 'userdata' and type(v) ~= 'table' end
local function cell(v)
  if v == nil then return '' end
  return (tostring(v):gsub('[\\\t\r\n]', { ['\\']='\\\\', ['\t']='\\t', ['\r']='\\r', ['\n']='\\n' }))
end

-- Only primitive source keys survive the original table pass. Re-read optional
-- collections in the sliced task so a long list cannot stall a flat table row.
function M.new()
  return { seeds = {}, counts = {}, types = {}, lookups = {}, pending = {}, queued = {},
    phase='schema', done=0, total=0, errors=0, limits=0, rows=0, bytes=0 }
end
function M.seed(p, spec, label, key, row, g)
  if spec.kind == 'element-values' then
    p.seeds[#p.seeds+1] = {source=spec.stem, id=label, element=getter(g,row,'get_elementId')}
  elseif roots[spec.stem] then
    p.seeds[#p.seeds+1] = {source=spec.stem, id=label, name=spec.name, key=key}
  end
end

local function run(p, api, order)
  local g, manager = api.game, api.manager
  local source, id = 'schema', 'classes'
  local units = 0
  local function spend(n)
    units = units + (n or 1)
    if units >= 180 then units = 0; coroutine.yield() end
  end
  local function emit(kind, path, status, class, via, data)
    local text = table.concat({kind,cell(source),cell(id),cell(path),status,cell(class),cell(via),cell(data)}, '\t')
    if #text > 65536 then
      status = 'LIMIT'
      text = table.concat({kind,cell(source),cell(id),cell(path),status,cell(class),cell(via),'bytes=' .. #text}, '\t')
    end
    p.rows, p.bytes = p.rows+1, p.bytes+#text+1
    if status == 'ERROR' then p.errors = p.errors+1 end
    if status == 'LIMIT' then p.limits = p.limits+1 end
    if p.bytes > 2048 * 1024 * 1024 or (p.errors >= 1000 and p.errors*10 > p.rows) then
      p.abort = 'precision safety stop: rows=' .. p.rows .. ' errors=' .. p.errors .. ' bytes=' .. p.bytes
      coroutine.yield()
    end
    local key = kind .. ' ' .. source .. ' ' .. status
    p.counts[key] = (p.counts[key] or 0) + 1
    coroutine.yield(text)
  end
  local function link(path, target, number)
    if math.type(number) ~= 'integer' or number <= 0 then return end
    local key = target .. ':' .. number
    if not p.queued[key] then
      if #p.pending >= MAX_IDS then emit('link',path,'LIMIT',target,'queue',number); return end
      p.queued[key] = true
      p.pending[#p.pending+1] = {target,number}
    end
    emit('link',path,'OK',target,'id',number)
  end

  -- Discover only exact, read-only signatures. Never call generic methods,
  -- Load/Store/Change, or reinterpret the localId as an offset.
  local function schema(class)
    local name = tostring(class)
    if p.types[name] then return end
    p.types[name] = true
    spend(24)
    local methods, fields = attempt(g.methods,class), attempt(g.fields,class)
    if not methods or not fields then emit('schema',name,'ERROR',name,'reflection'); return end
    local parts = {}
    local mmap = name:match('^Azur%.Core%.') ~= nil
    for _,f in ipairs(fields) do
      if not f.static then parts[#parts+1] = f.name .. ':' .. f.type end
      if mmap and f.static and f.type:gsub(' ',''):find('Dictionary<' .. UID .. ',' .. OBJ .. '>',1,true) then
        p.lookups[#p.lookups+1] = {class=class,field=f.name,via=name .. '.' .. f.name}
        parts[#parts+1] = 'static ' .. f.name .. ':' .. f.type
      end
    end
    for _,m in ipairs(methods) do
      if not m.name:match('^op_') and m.name ~= '.ctor' and m.name ~= 'FieldSetter' then
        parts[#parts+1] = (m.static and 'static ' or '') .. m.name .. '(' .. table.concat(m.params,',') .. '):' .. m.returns
      end
      if mmap and m.returns == OBJ and (m.name:match('^Get') or m.name:match('^Resolve') or m.name:match('^get_')) then
        if m.static and #m.params == 1 and m.params[1] == UID then
          p.lookups[#p.lookups+1] = {class=class,method=m.name,via=name .. '.' .. m.name}
        elseif name == UID and not m.static and #m.params == 0 then
          p.lookups[#p.lookups+1] = {method=m.name,via=name .. '.' .. m.name}
        end
      end
    end
    emit('schema',name,'OK',name,'signatures',table.concat(parts,';'))
  end
  for _,pattern in ipairs({'Azur.Core.', 'Lens.Gameplay.Modules.BigWorld.'}) do
    coroutine.yield()
    local classes = attempt(g.find_classes,pattern)
    coroutine.yield()
    if not classes then emit('schema',pattern,'ERROR',pattern,'find_classes') end
    local scanned = 0
    for _,class in ipairs(classes or {}) do
      spend()
      local name = tostring(class)
      if name:sub(1,#pattern) == pattern and (name:sub(1,#NS) == NS or name:find('MMap') or name:find('Config') or name:find('Damage')
        or name:find('Formula') or name:find('Buff') or name:find('Break') or name:find('BehaviorTree')
        or name:find('UObject') or name:find('SkillState') or name:find('Summon')) then
        if scanned == 4096 then emit('schema',pattern,'LIMIT',pattern,'classes',#classes); break end
        schema(class)
        scanned = scanned + 1
      end
    end
  end
  table.sort(p.lookups,function(a,b) return a.via < b.via end)
  emit('schema','resolvers',#p.lookups > 0 and 'OK' or 'UNSUPPORTED',UID,'count',#p.lookups)
  local function resolve(ref)
    local failure, via = 'UNRESOLVED','no matching resolver'
    for _,route in ipairs(p.lookups) do
      spend(5)
      local ok, wrapper
      if route.field then
        local dict = attempt(g.get,route.class,route.field)
        if dict and attempt(g.invoke,dict,'ContainsKey',{UID},ref) then
          ok, wrapper = pcall(g.invoke,dict,'get_Item',{UID},ref)
        end
      elseif route.class then ok, wrapper = pcall(g.invoke,route.class,route.method,{UID},ref)
      else ok, wrapper = pcall(getter,g,ref,route.method) end
      if ok and wrapper and attempt(getter,g,wrapper,'get_isValid') == true then return wrapper,'OK',route.via end
      if ok == false then failure, via = 'ERROR',route.via .. ':' .. tostring(wrapper):sub(1,180)
      elseif failure ~= 'ERROR' then failure, via = 'MISSING',route.via end
    end
    return nil,failure,via
  end

  local walk, active, remaining
  local expanded, cached = {}, 0
  local function reset() active, remaining = {}, 24000 end
  local function visit(path, value, depth, target)
    -- Only retry before the first emitted row. Replaying a partially emitted
    -- subtree would duplicate edges and invalidate row references.
    local start, left = p.rows, remaining
    for attemptNo=1,3 do
      local ok, result = pcall(walk,path,value,depth,target)
      if ok then return result == true end
      if attemptNo==3 or p.rows~=start or not tostring(result):find('Lua callback exceeded its 100 ms execution budget',1,true) then
        emit('field',path,'ERROR',tostring(value),'read',result)
        return false
      end
      coroutine.yield()
      for key,ancestor in pairs(active) do if ancestor==path then active[key]=nil end end
      remaining,units = left,0
      p.retries = (p.retries or 0)+1
    end
  end
  local function reference(path, ref, depth)
    spend(9)
    local token = attempt(getter,g,ref,'ToString')
    local localId = attempt(g.get,ref,'localId')
    local asset = attempt(g.get,ref,'assetPath')
    local pathText = asset and attempt(getter,g,asset,'get_value')
    local key = asset and attempt(getter,g,asset,'get_key')
    local raw = table.concat({'token=' .. tostring(token),'localId=' .. tostring(localId),
      'assetKey=' .. tostring(key),'assetPath=' .. tostring(pathText)},';')
    if not localId or (not key and not pathText) then emit('field',path,'ERROR',UID,'identity',raw) end
    if attempt(getter,g,ref,'get_isValid') == false then emit('ref',path,'INVALID',UID,'validity',raw); return end
    -- Keep every source edge. Reuse only complete, shallower or equally deep
    -- expansions, identified by the full asset token and signed local id.
    local identity = localId and type(token)=='string' and (token:match('^%x+$') or token:match('^%x+%.%x+$')) and key and raw
    local first = identity and expanded[identity]
    if first and first.depth <= depth then emit('ref',path,'OK',UID,'row:' .. first.row,raw); return end
    local wrapper,status,via = resolve(ref)
    emit('ref',path,status,UID,via,raw)
    if wrapper then
      local row,errors,limits = p.rows,p.errors,p.limits
      local good = visit(path .. '.resolved',wrapper,depth)
      if good and identity and p.errors==errors and p.limits==limits then
        if cached >= 32768 then expanded,cached = {},0 end
        expanded[identity]={row=row,depth=depth}
        cached = cached+1
      end
    end
  end
  local function collection(path,value,depth,target,n)
    local class = tostring(value)
    local dict = api.hasMethod(g,value,'ContainsKey',1)
    local index = dict and getter(g,value,'GetEnumerator')
    emit('list',path,n == 0 and 'EMPTY' or n > MAX_ITEMS and 'LIMIT' or 'OK',class,dict and 'pairs' or 'items',n)
    local values = {}
    for i=0,math.min(n,MAX_ITEMS)-1 do
      spend(dict and 6 or 2)
      if remaining <= 0 then emit('field',path,'LIMIT',class,'nodes',n-i); break end
      local child = path .. '[' .. i .. ']'
      local item
      if dict then
        assert(getter(g,index,'MoveNext'),'short dictionary')
        local pair = getter(g,index,'get_Current')
        visit(child .. '.key',getter(g,pair,'get_Key'),depth+1)
        item = getter(g,pair,'get_Value')
      else
        local ok
        ok,item = pcall(config.item,g,value,i)
        if not ok then emit('field',child,'ERROR',class,'index',item) end
        if not ok then goto continue end
      end
      if type(item) == 'number' or type(item) == 'boolean' then
        values[#values+1] = i .. '=' .. tostring(item)
        if target then link(child,target,item) end
      else visit(child,item,depth+1,target) end
      ::continue::
    end
    if #values > 0 then emit('values',path,'OK',class,'index',table.concat(values,';')) end
  end
  local function object(path,value,depth,class)
    local offset = attempt(getter,g,value,'get_pointerOffset')
    local key = offset and (class .. ':' .. offset) or value
    if active[key] then emit('object',path,'CYCLE',class,'ancestor',active[key]); return end
    if api.hasMethod(g,value,'get_isValidConfig',0) and getter(g,value,'get_isValidConfig') ~= true then
      emit('object',path,'INVALID',class,'validity'); return
    end
    active[key] = path
    if class == NS .. 'ConfigResourceMap' then
      local empty = {}
      for _,name in ipairs(resources) do
        spend(3)
        if api.hasMethod(g,value,name,0) then
          local ok,items = pcall(getter,g,value,name)
          if not ok then emit('field',path .. '.' .. name,'ERROR',class,'getter',items)
          elseif not scalar(items) and attempt(api.count,g,items) == 0 then empty[#empty+1] = name
          else visit(path .. '.' .. name,items,depth+1,targets[name:sub(5)]) end
        end
      end
      emit('object',path,'OK',class,'emptyLists',table.concat(empty,';'))
      active[key] = nil
      return
    end
    local fields, children, seen = {}, {}, {}
    local function member(name,isField)
      spend(2)
      local ok,v
      if isField then ok,v = pcall(g.get,value,name) else ok,v = pcall(getter,g,value,name) end
      local sub = path .. '.' .. name
      local target = targets[name:gsub('^get_','')]
      if not ok then emit('field',sub,'ERROR',class,isField and 'field' or 'getter',v)
      elseif type(v) == 'number' or type(v) == 'boolean' then
        fields[#fields+1] = name .. '=' .. tostring(v)
        if target then link(sub,target,v) end
      elseif type(v) == 'string' then
        fields[#fields+1] = name .. '=' .. v:gsub('%%','%%25'):gsub(';','%%3B'):gsub('=','%%3D')
      elseif components[tostring(v)] then
        for _,axis in ipairs(components[tostring(v)]) do
          spend(2)
          local got,x = pcall(component,g,v,axis)
          if got then fields[#fields+1] = name .. '.' .. axis .. '=' .. x
          else emit('field',sub .. '.' .. axis,'ERROR',tostring(v),'component',x) end
        end
      else children[#children+1] = {sub,v,target} end
    end
    for _,m in ipairs(api.methods(g,value) or {}) do
      if not m.static and #m.params == 0 and m.name:match('^get_') and not seen[m.name]
        and not m.name:match('VS$') and m.name ~= 'get_fingerprint' and m.name ~= 'get_normalized'
        and m.name ~= 'get_magnitude' and m.name ~= 'get_sqrMagnitude' then
        seen[m.name] = true
        member(m.name,false)
      end
    end
    for _,f in ipairs(api.fields(g,value) or {}) do
      if not f.static and not seen['get_' .. f.name] and f.name ~= '_pointerOffset' then member(f.name,true) end
    end
    emit('object',path,#fields+#children > 0 and 'OK' or 'UNSUPPORTED',class,'members',table.concat(fields,';'))
    for _,child in ipairs(children) do visit(child[1],child[2],depth+1,child[3]) end
    active[key] = nil
    return #fields+#children > 0
  end
  walk = function(path,value,depth,target)
    spend(3)
    remaining = remaining - 1
    if remaining < 0 or depth > MAX_DEPTH then emit('field',path,'LIMIT',type(value),'depth/nodes'); return end
    if scalar(value) then
      emit('field',path,value == nil and 'NULL' or 'OK',type(value),'value',value)
      if target then link(path,target,value) end
      return
    end
    local class = tostring(value)
    if class == UID then reference(path,value,depth); return end
    if class == OBJ then
      spend(12)
      local view, status, name = config.view(g,value)
      if view and source == 'element' and path == 'root' and api.hasMethod(g,view,'get_elementConfigId',0)
        and getter(g,view,'get_elementConfigId') ~= id then
        view, status = nil, 'CONFLICT'
      end
      emit('view',path,status,name or class,'ConfigObject')
      if view then return visit(path .. '.view',view,depth) end
    elseif class == NS .. 'VString' then
      visit(path,getter(g,value,'get_value'),depth+1)
    elseif components[class] then
      local parts = {}
      for _,axis in ipairs(components[class]) do parts[#parts+1] = axis .. '=' .. component(g,value,axis) end
      emit('object',path,'OK',class,'components',table.concat(parts,';'))
    elseif class:match('%[%]$') or api.hasMethod(g,value,'ContainsKey',1) or (api.hasMethod(g,value,'get_Item',1)
      and (api.hasMethod(g,value,'get_Length',0) or api.hasMethod(g,value,'get_Count',0))) then
      collection(path,value,depth,target,api.count(g,value))
    elseif class:match('^Azur%.Core%.MMap%.Config') or class == BIG .. 'MyCurveKeyframe' or class == 'UnityEngine.Vector3Int' then
      return object(path,value,depth,class)
    else emit('field',path,'UNSUPPORTED',class,'type') end
  end

  local function resourceMaps()
    spend(6)
    local control = g.invoke(manager,'GetSkillControlConfig',INT,id)
    if not control or getter(g,control,'get_isValidConfig') ~= true then
      emit('field','resources','MISSING','','GetSkillControlConfig'); return
    end
    for _,name in ipairs({'get_skillResourceMaps','get_skillResourceMap'}) do
      reset()
      local ok,value = pcall(getter,g,control,name)
      if ok then visit('resources.' .. name,value,0)
      else emit('field','resources.' .. name,'ERROR',tostring(control),'getter',value) end
    end
  end
  local function skill()
    local direct,data = pcall(g.invoke,manager,'GetById',INT,id)
    if not direct then emit('field','direct','ERROR','','GetById',data); data=nil end
    if not data or attempt(getter,g,data,'get_isValidConfig') ~= true then
      local control = g.invoke(manager,'GetSkillControlConfig',INT,id)
      if not control or getter(g,control,'get_isValidConfig') ~= true then emit('skill','players','MISSING'); return end
      data = getter(g,control,'get_skillControlData')
    end
    assert(getter(g,data,'get_isValidConfig') and getter(g,data,'get_skillId') == id,'invalid skill control')
    local players = getter(g,data,'get_skillPlayers')
    local n = api.count(g,players)
    emit('skill','players',n > MAX_ITEMS and 'LIMIT' or n == 0 and 'EMPTY' or 'OK',tostring(data),'count',n)
    for i=0,math.min(n,MAX_ITEMS)-1 do
      spend(9)
      local player = config.item(g,players,i)
      local path = 'player[' .. i .. ']'
      local tracks = getter(g,player,'get_skillTrackDatas')
      local size = api.count(g,tracks)
      emit('player',path,size > MAX_ITEMS and 'LIMIT' or size == 0 and 'EMPTY' or 'OK',getter(g,player,'get_skillId'),'tracks',size)
      local hide = attempt(getter,g,player,'get_TrackGroupHideData')
      if hide then reset(); visit(path .. '.hide',hide,0) end
      for slot=0,math.min(size,MAX_ITEMS)-1 do
        reset()
        local ok,track = pcall(config.item,g,tracks,slot)
        local sub = path .. '.track[' .. slot .. ']'
        emit('track',sub,not ok and 'ERROR' or not track and 'NULL' or 'OK',ok and tostring(track) or '', 'slot',slot)
        if ok and track then visit(sub,track,0) end
      end
    end
  end
  p.phase,p.done,p.total = 'skills',0,#order
  for index,skillId in ipairs(order) do
    spend(12)
    source,id = 'skill',skillId
    local ok,err = pcall(skill)
    if not ok then emit('field','players','ERROR','','skill',err) end
    local found,message = pcall(resourceMaps)
    if not found then emit('field','resources','ERROR','','GetSkillControlConfig',message) end
    emit('endSkill','players',ok and 'OK' or 'ERROR')
    p.done = index
  end
  local tables = {}
  p.phase,p.done,p.total = 'sources',0,#p.seeds
  for i,seed in ipairs(p.seeds) do
    spend(4)
    source,id = seed.source,seed.id
    if seed.element then link('get_elementId','element',seed.element)
    else
      reset()
      if not tables[source] then tables[source] = attempt(g.find,'Azur.Gameplay.Table',seed.name); coroutine.yield() end
      local row = attempt(g.invoke,tables[source],'GetData',{seed.key},id)
      for name,target in pairs(roots[source]) do
        spend(2)
        local ok,v = pcall(getter,g,row,name)
        if ok then visit(name,v,0,target == 'element' and target or nil)
        else emit('field',name,'ERROR',seed.name,'table',v) end
      end
    end
    p.seeds[i] = nil
    p.done = i
  end
  -- Numeric references are deduplicated globally, including back edges. Every
  -- source link is retained even when several levels point to the same object.
  local requests = {element={'GetElement',INT},bullet={'GetBulletConfig',{'System.UInt32'}},
    bulletSource={'GetBulletConfigBySourceId',{'System.Int64'}}}
  p.phase,p.done,p.total = 'effects',0,#p.pending
  for i,entry in ipairs(p.pending) do
    reset()
    spend(4)
    source,id = entry[1],entry[2]
    local request = requests[source]
    local ok,value = pcall(g.invoke,manager,request[1],request[2],id)
    emit('request','root',not ok and 'ERROR' or not value and 'MISSING' or 'OK',ok and tostring(value) or '',request[1],not ok and value or '')
    if ok and value then visit('root',value,0) end
    p.done,p.total = i,#p.pending
  end
end

function M.start(p,api,order)
  return coroutine.create(function() run(p,api,order) end)
end
return M
