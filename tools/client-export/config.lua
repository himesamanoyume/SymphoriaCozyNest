-- 只给新建的只读视图绑定配置偏移。类型来自包装自身，不用编号、名称或布局猜测。
local config = {}
local NS = 'Azur.Core.MMap'
local I32 = { 'System.Int32' }
local classes = {}
function config.release() classes = {} end
local function read(g, obj, name) return g.invoke(obj, name, {}) end

function config.item(g, items, i)
  -- System.String[] 等普通一维数组继承 Array.GetValue，没有 IList 的公开索引器。
  return g.invoke(items, tostring(items):match('%[%]$') and 'GetValue' or 'get_Item', I32, i)
end

local function typeName(g, wrapper)
  local value = g.get(wrapper, 'type')
  local name = read(g, value, 'get_typeName')
  return read(g, name, 'get_value'):match('^([^,]+)')
end

function config.view(g, wrapper, required)
  if not wrapper then return nil, 'MISSING' end
  if tostring(wrapper) ~= NS .. '.ConfigObject' then return nil, 'UNSUPPORTED', tostring(wrapper) end
  if read(g, wrapper, 'get_isValid') ~= true then return nil, 'INVALID' end
  local ok, name = pcall(typeName, g, wrapper)
  local runtimeOk, runtime = pcall(function()
    return read(g, read(g, wrapper, 'get_runtimeType'), 'get_FullName')
  end)
  if not ok then name = nil end
  if runtimeOk and type(runtime) == 'string' then
    if name and name ~= runtime then return nil, 'CONFLICT', name .. ' / ' .. runtime end
    name = runtime
  end
  local short = name and name:match('^Azur%.Core%.MMap%.(Config%w+)$')
  if not short or (required and name ~= required) then return nil, 'UNSUPPORTED', name end
  local offset = g.get(wrapper, 'pointerOffset')
  if math.type(offset) ~= 'integer' or offset <= 0 then return nil, 'INVALID', name end
  -- Host lookup can fall back to enumerating every assembly. Cache for one run.
  if classes[name] == nil then classes[name] = g.find(NS, short) or false end
  local class = classes[name]
  if not class then return nil, 'UNSUPPORTED', name end
  local view = g.new(class, {})
  if not view or tostring(view) ~= name then return nil, 'CONFLICT', name end
  g.invoke(view, 'set_pointerOffset', I32, offset)
  if read(g, view, 'get_pointerOffset') ~= offset or read(g, view, 'get_isValidConfig') ~= true then
    return nil, 'INVALID', name
  end
  return view, 'OK', name
end

return config
