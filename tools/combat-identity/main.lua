-- Only reflect on selected types. Never invoke the methods being catalogued.
local mod={manages_status=true}
local world='Lens.Gameplay.Modules.BigWorld'
local framework='Lens.Framework.Utility'
local targets={
  {world,'FormulaUtility'}, {framework,'CombatNumericalCalculationUtility'},
  {world,'DamageElement'}, {world,'DamageElementBase'}, {world,'DotDamageElement'},
  {world,'DamageIndex'}, {world,'DamageIndexSnapshot'}, {world,'SnapshotPropertyManager'},
  {world,'ElementSnapshot'}, {world,'BattlePropertyData'}, {world,'SkillSourceStruct'},
  {world,'TriggerElement'}, {world,'ChangePropertyElement'}, {world,'SkillPlayer'},
  {world,'SkillStartInfo'}, {world,'SkillStopInfo'}, {world,'SkillConfigManager'},
  {world,'CollisionInfo'}, {world,'AttackPointInfo'}, {world,'MyFloat'},
  {framework,'IDamageElement'}, {framework,'IDamageElementBase'}, {framework,'IDamageElementParams'},
  {world,'BaseElement'}, {world,'BuffElement'}, {world,'AreaElement'}, {world,'ElementMonitorManager'},
  {world,'CollisionFilter'}, {world,'CollisionUtility'}, {world,'BulletShootManager'}, {world,'RingBulletShoot'},
  {world,'DataPropertyUtility'}, {world,'AliveProperty'}, {world,'ElementEventInfo'}, {world,'AddElementStruct'},
  {world,'KiboSummonInitData'}, {world,'SummonCounterData'}, {world,'PreloadSkillComponent'}, {world,'NextSkillParam'}
}
local worker, ticks
local function export(ctx)
  local g=ctx.game
  local function get(o,k) return g.invoke(o,'get_'..k,{}) end
  local function array(a,limit,callback)
    local n=get(a,'Length')
    assert(n>=0 and n<=limit,'array size outside limit')
    for i=0,n-1 do callback(g.invoke(a,'GetValue',{'System.Int32'},i),i) end
    return n
  end
  local function full(t) return get(t,'FullName') or get(t,'Name') end
  local function assembly(t) return get(get(t,'Assembly'),'FullName'):match('^[^,]+') end
  local function line(...)
    local cells={...}
    for i=1,select('#',...) do cells[i]=tostring(cells[i] or ''):gsub('[\r\n\t]',' ') end
    return table.concat(cells,'\t')
  end
  local function write(file,text)
    assert(#text<3000000 and ctx.write_state(file,text)~=false,'state write failed')
  end
  local summary,issues,count={},0,0
  local versionOK,version=pcall(function()return get(g.find('UnityEngine','Application'),'version') end)
  if not versionOK or type(version)~='string' then version='unknown' end
  local function status(state)
    write('identity.tsv',line('IDENTITY',1,state,#targets,count,issues,version)..'\n'..table.concat(summary,'\n')..'\n')
  end
  status('RUNNING')
  local classes={}
  local waited=0
  while true do
    local ready=true
    for i=1,5 do
      classes[i]=classes[i] or g.find(targets[i][1],targets[i][2])
      if not classes[i] then ready=false end
    end
    if ready then break end
    if waited>=180 then error('combat assemblies unavailable after 180 seconds') end
    ctx.report('running','Waiting for combat assemblies: '..math.floor(waited)..'s')
    local nextTry=waited+1
    repeat waited=waited+math.min(coroutine.yield() or 0,1) until waited>=nextTry
  end
  for i,pair in ipairs(targets) do
    local name=pair[1]..'.'..pair[2]
    local rows,methods,missing={},0,0
    local function emit(...) rows[#rows+1]=line(...) end
    local function identity()
      local c=classes[i] or g.find(pair[1],pair[2])
      if not c then return 'ABSENT' end
      local fallback=g.methods(c)
      assert(#fallback<=4096,'signature limit')
      for _,m in ipairs(fallback) do emit('SIGNATURE',m.name,m.static and 'static' or 'instance',m.returns,table.concat(m.params,';')) end
      for _,f in ipairs(g.fields(c)) do emit('FIELD',f.name,f.type,f.static and 'static' or 'instance') end
      coroutine.yield()
      local t=g.reflection_type(c)
      assert(full(t)==name,'declaring type mismatch')
      local image=assembly(t)
      local base=get(t,'BaseType')
      emit('TYPE',image,name,base and full(base) or '')
      -- DeclaredOnly | Instance | Static | Public | NonPublic
      local methodsArray=g.invoke(t,'GetMethods',{'System.Reflection.BindingFlags'},62)
      array(methodsArray,2048,function(m,index)
        local ok,err=pcall(function()
          local owner=get(m,'DeclaringType')
          assert(full(owner)==name and assembly(owner)==image,'inherited or foreign method')
          local params={}
          array(g.invoke(m,'GetParameters',{}),64,function(p)
            params[#params+1]=full(get(p,'ParameterType'))
          end)
          local token=get(m,'MetadataToken')
          assert(type(token)=='number' and token>0x06000000 and token<0x07000000,'invalid method token')
          emit('METHOD',image,name,token,get(m,'Name'),get(m,'IsStatic') and 'static' or 'instance',full(get(m,'ReturnType')),#params,table.unpack(params))
          methods=methods+1
        end)
        if not ok then missing=missing+1;emit('UNRESOLVED',index,err) end
        if index%3==2 then coroutine.yield() end
      end)
      if missing>0 then return 'PARTIAL' end
      if methods==0 then
        if i>5 and ((base and full(base)=='System.ValueType') or get(t,'IsInterface')) then return 'EMPTY' end
        return 'PARTIAL'
      end
      return 'OK'
    end
    local ok,result=pcall(identity)
    if not ok then emit('ERROR',result);result='PARTIAL' end
    if result=='PARTIAL' or (i<=5 and result~='OK') then issues=issues+1 end
    count=count+methods
    local file=string.format('type-%02d.tsv',i)
    local page=line('PAGE',1,i,name,result,methods,missing)..'\n'..table.concat(rows,'\n')..'\n'
    write(file,page)
    summary[i]=line('FILE',file,name,result,methods,missing,#page)
    status('RUNNING')
    ctx.report('running',i..'/'..#targets..' '..name..' '..result)
    coroutine.yield()
  end
  status(issues==0 and 'COMPLETE' or 'PARTIAL')
  ctx.report(issues==0 and 'active' or 'failed',count..' methods; '..issues..' incomplete types')
end
function mod.on_start(ctx)
  ticks=0
  worker=coroutine.create(export)
  ctx.report('running','Waiting for combat types')
end
function mod.on_tick(ctx,dt)
  if not worker then return end
  ticks=ticks+1
  if ticks>90000 then worker=nil;error('identity timeout') end
  local ok,err=coroutine.resume(worker,ticks==1 and ctx or dt)
  if not ok or coroutine.status(worker)=='dead' then worker=nil end
  if not ok then error(err) end
end
function mod.on_stop() worker=nil end
return mod
