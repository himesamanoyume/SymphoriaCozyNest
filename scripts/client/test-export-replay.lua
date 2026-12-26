-- Lua 5.4: replay the shape of an existing skill-timing export. Historical
-- tostring placeholders have no identity; synthetic ids are deliberately unresolved.
package.path = 'tools/client-export/?.lua;' .. package.path
local precision = require('precision')
local path = assert(arg[1], 'expected a state directory')
local version = arg[2] or '4.1.1'
local function read(stem,fn)
  for i=1,9999 do
    local f = io.open(('%s/v%s-%s-%04d.tsv'):format(path,version,stem,i),'rb')
    if not f then assert(i>1,stem); break end
    f:read('l')
    for line in f:lines() do
      local fields={}
      for s in (line..'\t'):gmatch('([^\t]*)\t') do fields[#fields+1]=s end
      fn(fields)
    end
    f:close()
  end
end
local function list() return {get_Length=0} end
local function add(items,v) items[items.get_Length]=v; items.get_Length=items.get_Length+1 end
local function count(_,items) return items.get_Length end
local data,order,slots,levels,unique = {},{},0,0,{}
local uid = {__tostring=function() return 'Azur.Core.MMap.UObjectId' end}
local g = {find_classes=function() return {} end, get=function(x,k) return x[k] end}
function g.invoke(x,k,_,i)
  if k=='GetById' then
    local skill=data[i]
    data[i]=nil
    return skill
  end
  if k=='GetSkillControlConfig' then return nil end
  if k=='GetElement' then return nil end
  if k=='get_Item' then return x[i] end
  return x[k]
end
read('skill-timing',function(row)
  local id=tonumber(row[1]); order[#order+1]=id
  if row[2]=='MISSING' then return end
  local players=list()
  data[id]={get_isValidConfig=true,get_skillPlayers=players,get_skillId=id}
  for pi,sub in row[8]:gmatch('(%d+):(%-?%d+):%-?%d+:%d+') do
    local index=tonumber(pi)
    players.get_Length=math.max(players.get_Length,index+1)
    players[index]={get_skillId=tonumber(sub),get_skillTrackDatas=list()}
  end
  for i=0,players.get_Length-1 do players[i]=players[i] or {get_skillId=-1,get_skillTrackDatas=list()} end
  for pi,slot in row[10]:gmatch('(%d+):(%d+):[^|]+') do
    local tracks=players[tonumber(pi)].get_skillTrackDatas
    assert(tracks.get_Length==tonumber(slot))
    slots=slots+1
    add(tracks,setmetatable({get_isValid=true,localId=slots,assetPath={get_value='fixture',get_key=1},ToString='fixture.'..slots},uid))
  end
end)
local p=precision.new()
read('skill-element-values',function(row)
  local element=tonumber(row[3]); unique[element]=true; levels=levels+1
  precision.seed(p,{kind='element-values',stem='skill-element-values'},row[1],nil,{get_elementId=element},g)
end)
local worker=precision.start(p,{game=g,count=count},order)
-- The fixture prebuilds 115k objects unlike the client. Collect fixture setup
-- garbage before measuring any of the worker's time slices.
collectgarbage('collect')
collectgarbage('generational')
local rows,ticks,peak=0,0,0
while coroutine.status(worker)~='dead' do
  local now=os.clock()
  ticks=ticks+1
  for _=1,64 do
    local ok,text=coroutine.resume(worker)
    assert(ok,text)
    if not text then break end
    assert(#text<65536)
    rows=rows+1
  end
  peak=math.max(peak,os.clock()-now)
end
local n=0
for _ in pairs(unique) do n=n+1 end
assert(p.counts['track skill OK']==slots and p.counts['ref skill UNRESOLVED']==slots)
assert(p.counts['endSkill skill OK']==#order and p.counts['link skill-element-values OK']==levels)
assert(p.counts['request element MISSING']==n)
print(('skills=%d slots=%d levels=%d unique=%d rows=%d slices=%d peak=%.3fms'):format(#order,slots,levels,n,rows,ticks,peak*1000))
