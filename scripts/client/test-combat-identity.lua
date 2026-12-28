-- Run under the installed bootstrap, replacing only the managed reflection objects and host I/O.
local bootstrap,root,out=arg[1],arg[2],arg[3]
local function read(file)
  local f=assert(io.open(file,'rb'));local s=f:read('a');f:close();return s
end
local function test(mode)
  local state,report,writes={},nil,0
  local host={registry=function()return {{id='sym.combat.identity',enabled=true,entry='main.lua',depends={}}} end,
    log=function()end,report=function(_,s)report=s end,read=function(_,file)return read(root..'/'..file) end,
    write_state=function(_,file,s)
      if mode=='write' and file=='type-02.tsv' then error('write failed') end
      state[file]=s;writes=writes+1
    end}
  local game,frame={},0
  function game.find(ns,name)
    if mode=='absent' or mode=='late' and frame<700 then return end
    local image=ns=='Lens.Framework.Utility' and 'AzurFramework' or 'Assembly-CSharp'
    return {FullName=ns..'.'..name,Assembly={FullName=image..', Version=1.0.0.0'}}
  end
  function game.reflection_type(c) if mode=='legacy' then error('unavailable') end;return c end
  function game.methods()return {{name='Sample',returns='System.Int32',static=true,params={'System.Single'}},{name='Inherited',returns='System.Void',params={}}} end
  function game.fields()return {{name='f',type='System.Single'}} end
  local nextToken={['Assembly-CSharp']=500,AzurFramework=100}
  function game.invoke(obj,k,sig,v)
    if obj.FullName=='Lens.Gameplay.Modules.BigWorld.DamageIndex' and mode=='empty' then
      if k=='get_BaseType' then return {FullName='System.ValueType'} end
      if k=='GetMethods' then return {Length=0} end
    end
    if k=='GetMethods' then
      assert(sig[1]=='System.Reflection.BindingFlags' and v==62)
      local image=obj.Assembly.FullName:match('^[^,]+');nextToken[image]=nextToken[image]+1
      local m={DeclaringType=obj,Name='Sample',MetadataToken=0x06000000+nextToken[image],IsStatic=true,ReturnType={FullName='System.Int32'}}
      if mode=='invalid' then m.MetadataToken=42 end
      return {Length=1,m}
    end
    if k=='GetValue' then assert(sig[1]=='System.Int32');return obj[v+1] end
    if k=='GetParameters' then return {Length=1,{ParameterType={FullName='System.Single'}}} end
    assert(k:sub(1,4)=='get_');return obj[k:sub(5)]
  end
  local env=setmetatable({__SYMPHORIA_HOST=host,__SYMPHORIA_GAME=game},{__index=_G})
  assert(load(read(bootstrap),'bootstrap','t',env))()
  for i=1,10000 do frame=i;env.__SYMPHORIA_TICK(0.02) end
  local before=writes
  for _=1,50 do env.__SYMPHORIA_TICK(0.02) end
  assert(before==writes and state['identity.tsv'],mode)
  if mode=='ok' then
    assert(report=='active' and state['identity.tsv']:find('COMPLETE\t39\t39\t0'))
    assert(state['type-01.tsv']:find('SIGNATURE\tInherited') and not state['type-01.tsv']:find('METHOD[^\n]*Inherited'))
    for file,s in pairs(state) do local f=assert(io.open(out..'/'..file,'wb'));f:write(s);f:close() end
  elseif mode=='late' or mode=='empty' then assert(report=='active' and state['identity.tsv']:find('COMPLETE'))
  elseif mode=='write' or mode=='absent' then assert(state['identity.tsv']:find('RUNNING') and report=='failed')
  else assert(state['identity.tsv']:find('PARTIAL') and report=='failed',mode) end
  print(mode,writes,report)
end
for _,mode in ipairs({'ok','invalid','legacy','absent','write','late','empty'}) do test(mode) end
