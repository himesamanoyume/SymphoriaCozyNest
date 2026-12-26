-- One read-only exporter for skills, equipment and pets.
-- Every table is listed in TABLES with a row kind; adding a table on a game
-- update means adding one line here. No scene objects or writes to existing objects.
local mod = { manages_status = true }
local config = require('config')
local precision = require('precision')
-- 4.0.0：元素配置里 4 个嵌套键（baseEffectParams / formulaParams / baseIntParams /
-- collectionDamageConfigs1）展开成「字段=值」，其余键仍按 3.0.0 的方式取标量；
-- 表发现增加 Enemy / Monster / Hit 关键词，把敌人（弱点、架势）和命中相关的表一起推出来。
local VERSION = "4.2.2"
local NS = "Azur.Gameplay.Table"
local EMPTY = {}
local TABLES = {
  { name = "TDSkillsubEleValueTable", stem = "skill-element-values", kind = "element-values",
    header = "rowId\tskillId\telementId\tlevel\toverrideDuration\tparameterStatus\tparameters\telementName\tdescribe\tdamageElementalType\ttypes" },
  { name = "TDSkillTable", stem = "skill", kind = "flat" },
  { name = "TDSkillLevelTable", stem = "skill-levels", kind = "skill-levels",
    header = "rowId\tskillId\tsubSkillId\tlevel\tcoolDown\tspCost\tdisplayStatus\tdisplayValues..." },
  -- 鍏冪礌閰嶇疆瀵硅薄鐨勫叏閮ㄥ瓧娈碉紙鍙嶅皠鏋氫妇 getter锛夈€傚厓绱犺〃琛屾湰韬病鏈夊睘鎬?鍒嗙粍淇℃伅锛?
  -- 涓€娆℃€ф妸閰嶇疆瀵硅薄 dump 骞插噣锛岄伩鍏嶄互鍚庝负浜嗘煇涓瓧娈靛啀璺戜竴杞鍑恒€?
  { name = "TDSkillsubEleValueTable", stem = "element-config", kind = "element-config",
    header = "rowId\telementId\tfields" },
  { name = "TDAccessoryLevelTable", stem = "accessory-level", kind = "flat" },
  { name = "TDAccessorySkillEntryTable", stem = "accessory-entry", kind = "flat" },
  { name = "TDWeaponLevelTable", stem = "weapon-level", kind = "flat" },
  { name = "TDWeaponValueTable", stem = "weapon-value", kind = "flat" },
  { name = "TDHeroClothingTable", stem = "hero-clothing", kind = "flat" },
  { name = "TDIconographyLevelTable", stem = "iconography-level", kind = "flat" },
  { name = "TDSoulessenceLevelTable", stem = "soulessence-level", kind = "flat" },
  { name = "TDSoulessenceValueTable", stem = "soulessence-value", kind = "flat" },
  { name = "TDTemplateValueTable", stem = "template-value", kind = "flat" },
  { name = "TDTemplateHeroTable", stem = "template-hero", kind = "flat" },
  { name = "TDTemplateHerolevelTable", stem = "template-hero-level", kind = "flat" },
  { name = "TDHeroLevelTable", stem = "hero-level", kind = "flat" },
  { name = "TDHeroGradeTable", stem = "hero-grade", kind = "flat" },
  { name = "TDHeroRankTable", stem = "hero-rank", kind = "flat" },
  { name = "TDPetSkillTable", stem = "pet-skill", kind = "flat" },
  { name = "TDPetLevelTable", stem = "pet-level", kind = "flat" },
  { name = "TDPetAttrlevelTable", stem = "pet-attr-level", kind = "flat" },
  { name = "TDPetSkillTypeTable", stem = "pet-skill-type", kind = "flat" },
  { name = "TDPetLevelDecayTable", stem = "pet-level-decay", kind = "flat" },
  { name = "TDPetAttributeinheritanceTable", stem = "pet-attr-inherit", kind = "flat" },
  { name = "TDHeropetInterimGroupTable", stem = "heropet-group", kind = "flat" },
  { name = "TDKiboDuelAreaLevelTable", stem = "kibo-area-level", kind = "flat" },
  { name = "TDKiboDuelNpcLevelGroupTable", stem = "kibo-npc-group", kind = "flat" },
  -- 2.2.1 鑷姩鍙戠幇纭瀛樺湪鐨勮澶囧畾涔夎〃锛涘啓杩涙竻鍗曞悗涓嬫杩愯涓嶅啀渚濊禆鍙戠幇椤哄簭銆?
  { name = "TDAccessoryTable", stem = "accessory", kind = "flat" },
  { name = "TDAccessoryMainTable", stem = "accessoryMain", kind = "flat" },
  { name = "TDAccessorySubTable", stem = "accessorySub", kind = "flat" },
  { name = "TDAccessorySubParameterTable", stem = "accessorySubParameter", kind = "flat" },
  { name = "TDAccessorySetTable", stem = "accessorySet", kind = "flat" },
  { name = "TDAccessoryQualityTable", stem = "accessoryQuality", kind = "flat" },
  { name = "TDAccessoryUpgradeTable", stem = "accessoryUpgrade", kind = "flat" },
  -- 4.1.0 的发现队列在这些表之前已满。显式列出，避免它们再与普通物品争用配额。
  { name = "TDPetTable", stem = "pet", kind = "flat" },
  { name = "TDPetDnaTable", stem = "petDna", kind = "flat" },
  { name = "TDPetFeatureTable", stem = "petFeature", kind = "flat" },
  { name = "TDPetGradeTable", stem = "petGrade", kind = "flat" },
  { name = "TDPetFavorabilityTable", stem = "petFavorability", kind = "flat" },
  { name = "TDWeaponTable", stem = "weapon", kind = "flat" },
  { name = "TDSoulessenceTable", stem = "soulessence", kind = "flat" },
  { name = "TDSoulessenceGradeTable", stem = "soulessenceGrade", kind = "flat" },
  { name = "TDSoulessenceRankTable", stem = "soulessenceRank", kind = "flat" },
}

-- 鎸夊悕瀛楀彂鐜伴澶栫殑琛細瑁呭/濂囨尝鐨勫畾涔夎〃锛堢墿鍝併€佽瘝鏉°€佸睘鎬э級涓嶅湪涓婇潰鐨勫浐瀹氭竻鍗曢噷锛?
-- 闈犺繖缁勫叧閿瘝浠庡叏閮ㄨ〃绠＄悊鍣ㄩ噷鎸戯紝閬垮厤姣忔鐚滆〃鍚嶃€?
local DISCOVER_TOKENS = { "Enemy", "Monster", "Hit", "Item", "Accessory", "Weapon", "Equip", "Clothing", "Soul", "Kibo", "Pet" }
local DISCOVER_SKIP = { "Enumerator", "BaseTable", "MetaData", "TableKey", "TableData", "Level", "Skill" }
-- Separate quota: combat candidates must not displace the existing equipment/enemy tables.
local ROTATION_TOKENS = { "Break", "Stagger", "Tough", "Poise", "Enrage", "Berserk", "Anger",
  "SkillPriority", "ElementFormula", "ElementType", "Battle", "Damage", "Energy", "Switch", "Cooldown",
  "SkillModule", "SkillEntry", "Skillsub", "Buff", "Abyss", "DungeonWave", "Fight", "Action", "Combo",
  "Skill", "DungeonEnemy", "MonsterLevel", "EnemyLevel" }
local DISCOVER_MAX = 40
-- 4.1.1 有 62 张候选表，最后 14 张（含世界怪物动作、增益、技能调试表现）未排入。
local ROTATION_MAX = 96

local PAGE_ROWS = 256
local ROWS_PER_TICK = 6
local MAX_ITEMS = 40
local MAX_ERRORS_SHOWN = 24
local MAX_PAGE_BYTES = 1024 * 1024
local function timedOut(err)
  return type(err)=='string' and err:find('Lua callback exceeded its 100 ms execution budget',1,true) ~= nil
end

-- Optional fields may be absent; a deadline must instead retry the entire row.
local function optionalRead(fn,...)
  local ok,value = pcall(fn,...)
  if not ok and timedOut(value) then error(value,0) end
  return ok,value
end

local function invoke(g, target, name, signature, ...)
  return g.invoke(target, name, signature, ...)
end

local function read(g, target, name)
  return invoke(g, target, name, EMPTY)
end

local function integer(value)
  assert(math.type(value) == "integer", "expected integer, got " .. type(value))
  return value
end

local function escape(text)
  return (tostring(text):gsub("[\\\t\r\n]", { ["\\"] = "\\\\", ["\t"] = "\\t", ["\r"] = "\\r", ["\n"] = "\\n" }))
end

local function add(out, text)
  out[#out + 1] = tostring(text)
end

local function count(g, object)
  local ok, value = optionalRead(read, g, object, "get_Length")
  if not ok then value = read(g, object, "get_Count") end
  local n = integer(value)
  assert(n >= 0, "negative count")
  return n
end

local methodCache, fieldCache = {}, {}

local function classOf(g, value)
  local ok, class = optionalRead(g.typeof, value)
  if ok then return class end
  return nil
end

local function methodsOf(g, value)
  local class = classOf(g, value)
  if not class then return nil end
  local key = tostring(class)
  if methodCache[key] ~= nil then return methodCache[key] or nil end
  local ok, list = optionalRead(g.methods, class)
  if ok and type(list) == "table" then
    methodCache[key] = list
    return list
  end
  methodCache[key] = false
  return nil
end

local function fieldsOf(g, value)
  local class = classOf(g, value)
  if not class then return nil end
  local key = tostring(class)
  if fieldCache[key] ~= nil then return fieldCache[key] or nil end
  local ok, list = optionalRead(g.fields, class)
  if ok and type(list) == "table" then
    fieldCache[key] = list
    return list
  end
  fieldCache[key] = false
  return nil
end

local function hasMethod(g, object, name, nargs)
  local list = methodsOf(g, object)
  if not list then return false end
  for _, m in ipairs(list) do
    if m.name == name and #m.params == nargs then return true end
  end
  return false
end

-- Dictionaries carry their real keys; never treat them as positional arrays.
local function dictPairs(g, dict, size, flexible)
  local entries = assert(read(g, dict, "GetEnumerator"), "dictionary enumerator missing")
  local keys, values = {}, {}
  for _ = 1, size do
    assert(read(g, entries, "MoveNext") == true, "dictionary ended before Count")
    local item = assert(read(g, entries, "get_Current"), "dictionary entry missing")
    local key = read(g, item, "get_Key")
    if not flexible then key = integer(key)
    elseif type(key) ~= 'number' and type(key) ~= 'string' and type(key) ~= 'boolean' then
      key = assert(read(g, key, 'get_value'), 'unsupported dictionary key')
    end
    assert(values[key] == nil, "duplicate dictionary key: " .. key)
    keys[#keys + 1] = key
    values[key] = read(g, item, "get_Value")
  end
  assert(read(g, entries, "MoveNext") == false, "dictionary exceeded Count")
  return keys, values
end

local function dictPairsByKeys(g, dict, size)
  local collection = assert(read(g, dict, "get_Keys"), "dictionary keys missing")
  local entries = assert(read(g, collection, "GetEnumerator"), "dictionary key enumerator missing")
  local keys, values = {}, {}
  for _ = 1, size do
    assert(read(g, entries, "MoveNext") == true, "dictionary keys ended before Count")
    local key = integer(read(g, entries, "get_Current"))
    assert(values[key] == nil, "duplicate dictionary key: " .. key)
    keys[#keys + 1] = key
    values[key] = invoke(g, dict, "get_Item", { "System.Int32" }, key)
  end
  assert(read(g, entries, "MoveNext") == false, "dictionary keys exceeded Count")
  return keys, values
end

local function parameterText(g, row)
  local dict = read(g, row, "get_valueParam")
  if dict == nil then return "NULL", "" end
  local size = count(g, dict)
  assert(size <= MAX_ITEMS, "parameter count exceeds limit: " .. size)
  if size == 0 then return "EMPTY", "" end
  local ok, keys, values = pcall(dictPairs, g, dict, size)
  if not ok then
    local first = tostring(keys)
    ok, keys, values = pcall(dictPairsByKeys, g, dict, size)
    if not ok then error(tostring(dict) .. " pairs: " .. first .. "; keys: " .. tostring(keys)) end
  end
  table.sort(keys)
  for i, key in ipairs(keys) do keys[i] = tostring(key) .. "=" .. escape(values[key]) end
  return "OK", table.concat(keys, ";")
end

local function displayText(g, row)
  local values = read(g, row, "get_value")
  if values == nil then return "NULL", "" end
  local size = count(g, values)
  assert(size <= MAX_ITEMS, "display count exceeds limit: " .. size)
  local out = {}
  for i = 0, size - 1 do out[i + 1] = escape(config.item(g, values, i)) end
  return (size == 0 and "EMPTY" or "OK"), table.concat(out, "\t")
end

-- Numbers, strings, bools, scalar lists and scalar dictionaries become text;
-- anything deeper is recorded by class name so a later pass can decide.
local function flatten(g, value, depth)
  local kind = type(value)
  if kind == "string" then return escape(value) end
  if kind == "number" or kind == "boolean" then return tostring(value) end
  if kind ~= "userdata" and kind ~= "table" then return "<" .. kind .. ">" end

  local okValue, text = optionalRead(read, g, value, "get_value")
  if okValue and type(text) == "string" then return escape(text) end

  local okCount, size = optionalRead(count, g, value)
  if okCount and size <= MAX_ITEMS then
    if hasMethod(g, value, "ContainsKey", 1) then
      local ok, keys, values = pcall(dictPairs, g, value, size, true)
      if not ok and timedOut(keys) then error(keys,0) end
      if ok then
        local parts = {}
        for i, key in ipairs(keys) do
          local member = values[key]
          local nested = type(member) == 'userdata' or type(member) == 'table'
          parts[i] = escape(key) .. '=' .. (depth >= 2 and nested and '<LIMIT>' or flatten(g, member, depth + 1))
        end
        return "{" .. table.concat(parts, ",") .. "}"
      end
    elseif tostring(value):match('%[%]$') or hasMethod(g, value, "get_Item", 1) then
      local items = {}
      for i = 0, size - 1 do
        local okItem, item = optionalRead(config.item, g, value, i)
        if not okItem then item = '<ERROR>' end
        -- 保留两层列表内的标量（属性克制、定弦、技能资源路径）；不递归展开第三层对象。
        local scalar = type(item) == "number" or type(item) == "boolean" or type(item) == "string"
        if depth >= 2 and not scalar then
          local okText, str = optionalRead(read, g, item, "get_value")
          items[#items + 1] = okText and type(str) == "string" and escape(str) or "<item>"
        else
          items[#items + 1] = flatten(g, item, depth + 1)
        end
      end
      return "[" .. table.concat(items, "|") .. "]"
    end
  elseif okCount then
    return "<" .. tostring(value) .. ":" .. tostring(size) .. ">"
  end
  return "<" .. tostring(value) .. ">"
end

-- 鍙€夊垪锛氬瓧娈典笉瀛樺湪鏃惰繑鍥炵┖涓诧紝鑰屼笉鏄鏁磋澶辫触锛堣〃琛屽瓧娈甸殢鐗堟湰鍙樺寲锛夈€?
-- v4：嵌套结构展开器。3.0.0 遇到对象只写 <类名>，等于没导出；
-- 这里按「字段=值」展开到两层，并且展开过程有硬预算（最多读多少次），
-- 免得某个大对象把一帧吃光。任何读取失败都退化成 <类名>，不影响整行。
-- 键名不带 get_ 前缀：字段循环拿到的是 baseEffectParams，getter 循环拿到的是
-- get_baseEffectParams，两种写法都要认。
local DEEP_KEYS = {
  baseEffectParams = true,
  formulaParams = true,
  baseIntParams = true,
  collectionDamageConfigs1 = true,
  collectionDamageConfigs2 = true,
  knockBackParams = true,
}

local function deepKey(name)
  local bare = name:sub(1, 4) == "get_" and name:sub(5) or name
  return DEEP_KEYS[bare] == true
end
local DEEP_DEPTH = 2
local DEEP_BUDGET = 40
local DEEP_MEMBERS = 16

-- 单个对象再奇怪也不能让整行失败：展开抛错就退回 <类名>。
local detail

local function deepText(g, name, value)
  if not deepKey(name) then return flatten(g, value, 1) end
  local ok, text = pcall(detail, g, value, DEEP_DEPTH, { left = DEEP_BUDGET })
  if ok and type(text) == "string" then return text end
  return "<" .. tostring(value) .. ">"
end

detail = function(g, value, depth, budget)
  local kind = type(value)
  if kind == "string" then return escape(value) end
  if kind == "number" or kind == "boolean" then return tostring(value) end
  if kind ~= "userdata" and kind ~= "table" then return "<" .. kind .. ">" end
  if depth <= 0 or budget.left <= 0 then return "<" .. tostring(value) .. ">" end

  local okValue, text = pcall(read, g, value, "get_value")
  if okValue and type(text) == "string" then return escape(text) end

  local okCount, size = pcall(count, g, value)
  if okCount and size <= MAX_ITEMS then
    if hasMethod(g, value, "ContainsKey", 1) then
      local ok, keys, values = pcall(dictPairs, g, value, size, true)
      if ok then
        local parts = {}
        for i, key in ipairs(keys) do
          if budget.left <= 0 then break end
          budget.left = budget.left - 1
          parts[i] = escape(key) .. "=" .. detail(g, values[key], depth - 1, budget)
        end
        return "{" .. table.concat(parts, ",") .. "}"
      end
    elseif tostring(value):match('%[%]$') or hasMethod(g, value, "get_Item", 1) then
      local items = {}
      for i = 0, size - 1 do
        if budget.left <= 0 then break end
        budget.left = budget.left - 1
        local okItem, item = pcall(config.item, g, value, i)
        if not okItem then item = '<ERROR>' end
        items[#items + 1] = detail(g, item, depth - 1, budget)
      end
      return "[" .. table.concat(items, "|") .. "]"
    end
  end

  local parts, seen, shown = {}, {}, 0
  local fields = fieldsOf(g, value)
  if fields then
    for _, field in ipairs(fields) do
      if shown >= DEEP_MEMBERS or budget.left <= 0 then break end
      if not field.static and not seen[field.name] then
        seen[field.name] = true
        local ok, member = pcall(g.get, value, field.name)
        if ok then
          shown = shown + 1
          budget.left = budget.left - 1
          parts[#parts + 1] = field.name .. "=" .. detail(g, member, depth - 1, budget)
        end
      end
    end
  end
  local list = methodsOf(g, value)
  if list then
    for _, method in ipairs(list) do
      if shown >= DEEP_MEMBERS or budget.left <= 0 then break end
      if #method.params == 0 and not method.static and method.name:sub(1, 4) == "get_"
        and not seen[method.name] and not seen[method.name:sub(5)] then
        seen[method.name] = true
        local ok, member = pcall(read, g, value, method.name)
        if ok then
          shown = shown + 1
          budget.left = budget.left - 1
          parts[#parts + 1] = method.name .. "=" .. detail(g, member, depth - 1, budget)
        end
      end
    end
  end
  if #parts == 0 then return "<" .. tostring(value) .. ">" end
  return "(" .. table.concat(parts, ",") .. ")"
end

local function optional(g, row, name)
  local ok, value = pcall(read, g, row, name)
  if not ok or value == nil then return "" end
  return flatten(g, value, 1)
end

local function flatRow(g, row, label)
  -- 涓嶆槸姣忓紶琛ㄧ殑琛岄兘鏈?get_id锛坵eapon-level銆乭ero-clothing 灏辨病鏈夛級锛?
  -- flat 琛屼竴寰嬬敤鏋氫妇鍒扮殑閿綋 rowId锛屼笉鍐嶅己姹?get_id銆?
  local parts, seen = {}, {}
  local fields = fieldsOf(g, row)
  if fields then
    for _, field in ipairs(fields) do
      if not field.static and not seen[field.name] then
        seen[field.name] = true
        local ok, value = optionalRead(g.get, row, field.name)
        if ok then parts[#parts + 1] = field.name .. "=" .. flatten(g, value, 1) end
      end
    end
  end
  local list = methodsOf(g, row)
  if list then
    local taken = 0
    for _, m in ipairs(list) do
      if #m.params == 0 and not m.static and m.name:sub(1, 4) == "get_" and not seen[m.name] then
        taken = taken + 1
        if taken > 160 then break end
        local ok, value = optionalRead(read, g, row, m.name)
        if ok then parts[#parts + 1] = m.name .. "=" .. flatten(g, value, 1) end
      end
    end
  end
  return escape(label) .. "\t" .. table.concat(parts, "\t")
end

local skillManagerClass = nil

local function skillManager(g)
  if skillManagerClass ~= nil then return skillManagerClass or nil end
  local ok, class = pcall(g.find, "Lens.Gameplay.Modules.BigWorld", "SkillConfigManager")
  if ok and class ~= nil then skillManagerClass = class; return class end
  skillManagerClass = false
  return nil
end

-- Legacy damage columns are only valid for the declared damage type.
local function viewFields(g, view)
  local parts, seen = {}, {}
  local fields = fieldsOf(g, view)
  if fields then
    for _, field in ipairs(fields) do
      if not field.static and not seen[field.name] then
        seen[field.name] = true
        local ok, value = pcall(g.get, view, field.name)
        if ok then
          parts[#parts + 1] = field.name .. "=" .. deepText(g, field.name, value)
        end
      end
    end
  end
  local list = methodsOf(g, view)
  if list then
    local taken = 0
    for _, method in ipairs(list) do
      if #method.params == 0 and not method.static and method.name:sub(1, 4) == "get_" and not seen[method.name] then
        seen[method.name] = true
        taken = taken + 1
        if taken > 160 then break end
        local ok, value = pcall(read, g, view, method.name)
        if ok then
          parts[#parts + 1] = method.name .. "=" .. deepText(g, method.name, value)
        end
      end
    end
  end
  return table.concat(parts, "\t")
end

local elementConfigCache = {}

local function elementConfigRow(g, row, label)
  local elementId = tostring(integer(read(g, row, "get_elementId")))
  local cached = elementConfigCache[elementId]
  if cached == nil then
    local ok, view, status, name = pcall(function()
      local wrapper = invoke(g, skillManager(g), "GetElement", { "System.Int32" }, tonumber(elementId))
      return config.view(g, wrapper, 'Azur.Core.MMap.ConfigTDamageElementParams')
    end)
    if ok and view and read(g, view, 'get_elementConfigId') == tonumber(elementId) then
      cached = viewFields(g, view)
    else
      -- Keep the level row joinable. Actual non-damage fields go to precision-data.
      cached = 'damageView=' .. (not ok and 'ERROR' or view and 'CONFLICT' or status)
        .. '\tconfigType=' .. escape(name or '')
    end
    elementConfigCache[elementId] = cached
  end
  return escape(label) .. "\t" .. elementId .. "\t" .. cached
end

local function elementRow(g, row, label)
  local ok, status, detail = pcall(parameterText, g, row)
  if not ok then status, detail = "ERROR", ""; error(status) end
  return table.concat({
    escape(label),
    tostring(integer(read(g, row, "get_skillId"))),
    tostring(integer(read(g, row, "get_elementId"))),
    tostring(integer(read(g, row, "get_level"))),
    tostring(integer(read(g, row, "get_overrideDuration"))),
    status,
    detail,
    optional(g, row, "get_elementName"),
    optional(g, row, "get_describe"),
    optional(g, row, "get_damageElementalType"),
    optional(g, row, "get_types"),
  }, "\t")
end

local function skillLevelRow(g, row, label)
  local ok, status, detail = pcall(displayText, g, row)
  if not ok then status, detail = "ERROR", ""; error(status) end
  return table.concat({
    escape(label),
    tostring(integer(read(g, row, "get_skillId"))),
    tostring(integer(read(g, row, "get_subSkillId"))),
    tostring(integer(read(g, row, "get_level"))),
    escape(read(g, row, "get_coolDown")),
    escape(read(g, row, "get_spCost")),
    status,
    detail,
  }, "\t")
end

-- Keep the raw player/key pairs. A clip's frame count is not a cancel or impact frame.
local function timingRow(g, id, stats)
  local class = skillManager(g)
  local function lookup(name)
    local ok, value = pcall(invoke, g, class, name, { "System.Int32" }, id)
    if not ok then return nil, "ERROR" end
    if not value then return nil, "MISSING" end
    local valid, flag = pcall(read, g, value, "get_isValidConfig")
    if not valid or flag ~= true then return nil, "INVALID" end
    return value, "OK"
  end
  local data, direct = lookup("GetById")
  local cfg, control = lookup("GetSkillControlConfig")
  local source = data and "direct" or "none"
  if not data and cfg then
    local ok, nested = pcall(read, g, cfg, "get_skillControlData")
    if ok and nested then data, source = nested, "control" end
  end
  local frames, refs, animations, paths = {}, {}, {}, {}
  local limited, budget = false, 160
  local function each(obj, key, fn)
    local items = read(g, obj, key)
    local n = count(g, items)
    for i = 0, n - 1 do
      if budget == 0 then limited = true; break end
      budget = budget - 1
      fn(assert(config.item(g, items, i)), i)
    end
  end
  local fps, actual, switched = "", "", ""
  local ok, err = pcall(function()
    if not data then return end
    assert(read(g, data, "get_isValidConfig") == true, "invalid control data")
    actual = integer(read(g, data, "get_skillId"))
    assert(actual == id, "skill id mismatch")
    fps = integer(read(g, data, "get_framePerSecond"))
    assert(fps > 0, "invalid fps")
    each(data, "get_skillPlayers", function(player, index)
      local sub = integer(read(g, player, "get_skillId"))
      each(player, "get_frameCountDict", function(entry)
        local n = integer(read(g, entry, "get_frameCount"))
        assert(n >= 0, "negative frame count")
        frames[#frames + 1] = table.concat({index, sub, integer(read(g, entry, "get_key")), n}, ":")
      end)
    end)
  end)
  local state = (not ok or (not data and (direct == "ERROR" or control == "ERROR"))) and "ERROR"
    or not data and "MISSING" or limited and "LIMIT" or #frames == 0 and "EMPTY" or "OK"
  stats[state] = stats[state] + 1
  local function extra(fn)
    local success, message = pcall(fn)
    if not success and not err then err = message end
  end
  if ok and data then extra(function()
    switched = read(g, data, "get_switchByMoveType")
    each(data, "get_skillPlayers", function(player, index)
      each(player, "get_skillTrackDatas", function(track, slot)
        refs[#refs + 1] = index .. ":" .. slot .. ":" .. escape(track)
      end)
    end)
  end) end
  if cfg then extra(function()
    each(cfg, "get_skillResourceMaps", function(map, index)
      each(map, "get_allSkillAnimations", function(anim)
        animations[#animations + 1] = table.concat({index, integer(read(g, anim, "get_skillId")),
          integer(read(g, anim, "get_subSkillId")), escape(read(g, anim, "get_stateName"))}, ":")
      end)
    end)
  end) end
  if actual == "" or limited or err or control ~= "OK" then stats.incomplete = stats.incomplete + 1 end
  -- 使用独立预算，路径缺失不会覆盖原时间记录或把路径误作命中帧。
  if ok and data then
    local pathOk = pcall(function()
      local players = read(g, data, "get_skillPlayers")
      for i = 0, math.min(count(g, players), 16) - 1 do
        local player = config.item(g, players, i)
        local tracks = read(g, player, "get_skillTrackDataPaths")
        for slot = 0, count(g, tracks) - 1 do
          if #paths >= 160 then paths[#paths + 1] = "LIMIT"; return end
          local path = config.item(g, tracks, slot)
          paths[#paths + 1] = i .. ":" .. slot .. ":" .. flatten(g, path, 1)
        end
      end
      if count(g, players) > 16 then paths[#paths + 1] = "LIMIT" end
    end)
    if not pathOk then paths[#paths + 1] = "UNAVAILABLE" end
  end
  return table.concat({id, state, direct, control, source, actual, fps, table.concat(frames, "|"),
    tostring(switched), table.concat(refs, "|"), table.concat(animations, "|"), tostring(limited), escape(err or ""):sub(1,240), table.concat(paths, "|")}, "\t")
end

local function rowText(g, job, rawKey, label)
  local row = assert(invoke(g, job.class, "GetData", { job.key }, rawKey), "row missing")
  -- Global settings also contain unrelated values. Only read combat keys.
  if job.spec.name == "TDGameTable" then
    local key = type(label) == "string" and label or tostring(read(g, row, "get_title"))
    if not (key:match("^BATTLE_") or key:match("^SKILL_") or key:match("^PET_ENERGY")
      or key:match("^PET_BREAKSKILL") or key:match("^HERO_SP") or key == "PET_INITENERGY"
      or key == "PET_MAXENERGY") then return nil end
  end
  if job.ids then
    local function include(id) if math.type(id) == "integer" and id > 0 then job.ids[id] = true end end
    if job.spec.stem == "skill" then include(label) else include(read(g, row, "get_skillId")) end
    if job.spec.kind == "skill-levels" then include(read(g, row, "get_subSkillId")) end
  end
  if job.spec.kind=='element-values' then precision.seed(job.precision, job.spec, label, job.key, row, g) end
  if job.spec.kind == "element-config" then return elementConfigRow(g, row, label) end
  if job.spec.kind == "element-values" then
    assert(tostring(read(g, row, "get_id")) == tostring(label), "enumerated key does not match get_id")
    return elementRow(g, row, label)
  end
  if job.spec.kind == "skill-levels" then
    assert(tostring(read(g, row, "get_id")) == tostring(label), "enumerated key does not match get_id")
    return skillLevelRow(g, row, label)
  end
  local text = flatRow(g, row, label)
  precision.seed(job.precision, job.spec, label, job.key, row, g)
  return text
end

local function problem(job, label, message)
  job.errors = job.errors + 1
  if #job.details < MAX_ERRORS_SHOWN then
    job.details[#job.details + 1] = job.spec.stem .. " " .. tostring(label) .. ": "
      .. tostring(message):gsub("[\r\n]", " "):sub(1, 480)
  end
end

local function keyKind(g, instance)
  for _, flag in ipairs({ { "m_KeyIsInt", "System.Int32" }, { "m_KeyIsLong", "System.Int64" },
    { "m_KeyIsVString", "Azur.Core.MMap.VString" } }) do
    local ok, value = pcall(g.get, instance, flag[1])
    if ok and value == true then return flag[2] end
  end
  error("unknown key kind")
end

local function open(g, job)
  job.class = assert(g.find(job.spec.ns or NS, job.spec.name), "class not found")
  -- 琛ㄦ槸鎯版€цВ鏋愮殑锛歴_Instance 鍙兘杩樻病寤猴紝鍐嶇敤 GetInstance 鎷匡紙蹇呰鏃惰瀹冭В鏋愶級銆?
  local found, instance = pcall(g.get, job.class, "s_Instance")
  if not found then instance = nil end
  if instance == nil then
    for _, flag in ipairs({ false, true }) do
      local ok, value = pcall(invoke, g, job.class, "GetInstance", { "System.Boolean" }, flag)
      if ok and value ~= nil then instance = value; break end
    end
  end
  job.instance = assert(instance, "table instance is not loaded")
  job.key = keyKind(g, instance)
  job.expected = integer(read(g, instance, "get_count"))
  if job.expected == 0 then
    -- 绌鸿〃鏄悎娉曠姸鎬侊紙鏈増鏌愪簺琛ㄥ氨鏄?0 琛岋級锛屼笉褰撲綔澶辫触銆?
    job.empty = true
    job.exhausted = true
    return
  end
  job.enum = assert(read(g, instance, "GetKeysEnumerator"), "key enumerator missing")
end

local function page(ctx, job)
  if #job.lines == 0 then return true end
  local name = string.format("%s%s-%s-%04d.tsv", job.prefix or 'v', VERSION, job.spec.stem, job.pages + 1)
  local text = (job.spec.header or "rowId\tfields") .. "\n" .. table.concat(job.lines, "\n") .. "\n"
  local ok, result = pcall(ctx.write_state, name, text)
  if not ok or result == false then
    problem(job, name, ok and "write_state returned false" or result)
    return false
  end
  job.pages = job.pages + 1
  job.written = job.written + #job.lines
  job.lines, job.bytes = {}, 1
  return true
end

local function keyLabel(g, job, key)
  if job.key == "Azur.Core.MMap.VString" then
    local label = read(g, key, "get_value")
    assert(type(label) == "string" and label ~= "", "invalid VString key")
    return label, key
  end
  return integer(key), key
end

local function collect(g, job)
  if job.spec.kind == 'precision' then
    local ok, text = coroutine.resume(job.worker)
    if not ok then error(text) end
    if job.precision.abort then error(job.precision.abort) end
    if coroutine.status(job.worker) == 'dead' then job.exhausted = true; return end
    if not text then return true end -- slice exhausted, resume on the next tick
    job.seen = job.seen + 1
    job.expected = job.seen
    job.lines[#job.lines + 1] = text
    job.bytes = job.bytes + #text + 1
    return
  end
  if job.spec.kind == "timing" then
    local id = job.order[job.seen + 1]
    if not id then job.exhausted = true; return end
    job.seen = job.seen + 1
    local text = timingRow(g, id, job.stats)
    job.lines[#job.lines + 1] = text
    job.bytes = job.bytes + #text + 1
    return
  end
  local label,key
  if job.retry then
    label,key = job.retry.label,job.retry.key
  else
    local moved = read(g, job.enum, "MoveNext")
    assert(type(moved) == "boolean", "MoveNext did not return a boolean")
    if not moved then job.exhausted = true; return end
    assert(job.seen < job.expected, "enumerator exceeded count")
    job.seen = job.seen + 1
    label,key = keyLabel(g, job, read(g, job.enum, "get_Current"))
    assert(not job.keys[label], "duplicate key: " .. tostring(label))
    job.keys[label] = true
  end
  local ok, text = pcall(rowText, g, job, key, label)
  if not ok and job.spec.kind=='flat' and timedOut(text) and (not job.retry or job.retry.attempts < 3) then
    job.retry = {label=label,key=key,attempts=(job.retry and job.retry.attempts or 0)+1}
    job.retries = (job.retries or 0)+1
    return true
  end
  job.retry = nil
  if not ok then problem(job, label, text); return end
  if not text then job.filtered = (job.filtered or 0) + 1; return end
  job.lines[#job.lines + 1] = text
  job.bytes = job.bytes + #text + 1
  job.decoded = job.decoded + 1
end

local function status(ctx, s, kind)
  local out = { "SYM DATA EXPORT " .. VERSION, "SCOPE " .. tostring(s.scope or "all"), "STATUS " .. kind }
  for _, line in ipairs(s.summary or {}) do
    if line:find("PRELOAD") or line:find("INFO") then out[#out + 1] = line end
  end
  if s.discoverNote then out[#out + 1] = s.discoverNote end
  local t = s.stats
  out[#out + 1] = string.format("TIMING ok=%d missing=%d empty=%d errors=%d limited=%d incompleteMetadata=%d",
    t.OK, t.MISSING, t.EMPTY, t.ERROR, t.LIMIT, t.incomplete)
  local totals = {}
  local p = s.precision
  if p.retries then out[#out+1] = 'RETRIES precision-data ' .. p.retries end
  out[#out+1] = string.format('PROGRESS %s done=%d total=%d rows=%d errors=%d limits=%d',
    p.phase,p.done,p.total,p.rows,p.errors,p.limits)
  for key, n in pairs(s.precision.counts) do totals[#totals+1] = 'PRECISION ' .. key .. ' ' .. n end
  table.sort(totals)
  for _, text in ipairs(totals) do out[#out+1] = text end
  if s.partialReason then out[#out + 1] = "PARTIAL_REASON " .. s.partialReason end
  for _, job in ipairs(s.jobs) do
    local result
    if job.empty then
      result = "EMPTY"
    elseif job.filtered and job.exhausted and job.errors == 0 and job.written + job.filtered == job.expected then
      result = "FILTERED"
    elseif job.exhausted and job.errors == 0 and job.written == job.expected then
      result = "COMPLETE"
    elseif job.spec.discovered then
      -- 鑷姩鍙戠幇鐨勮〃鏄敖鍔涜€屼负锛氭病鍔犺浇/璇讳笉鍑烘潵涓嶇畻鏁磋疆澶辫触銆?
      result = "SKIPPED"
    else
      result = "PARTIAL"
    end
    out[#out + 1] = string.format("TABLE %s %s expected=%d seen=%d written=%d pages=%d errors=%d",
      job.spec.stem, result, job.expected or 0, job.seen, job.written, job.pages, job.errors)
    for _, line in ipairs(job.details) do out[#out + 1] = "ERROR " .. line end
    if job.retries then out[#out+1] = 'RETRIES ' .. job.spec.stem .. ' ' .. job.retries end
  end
  local ok, result = pcall(ctx.write_state, (s.repair and 'repair-' or 'export-') .. VERSION .. ".txt", table.concat(out, "\n") .. "\n")
  return ok and result ~= false
end

local function newJob(spec)
  return { spec = spec, seen = 0, written = 0, decoded = 0, pages = 0, errors = 0,
    details = {}, keys = {}, lines = {}, bytes = 1 }
end

local function progress(ctx, s, job, suffix)
  -- host.report 鍙啓鍐呭瓨锛坰tatus.json 鏈€澶氭瘡 500 ms 钀戒竴娆＄洏锛夛紝鎵€浠ユ瘡涓?tick 閮借兘鍒枫€?
  local total = #s.jobs
  local index = math.min(s.index, total)
  if job.worker then
    local p = s.precision
    ctx.report('running',string.format('%d/%d precision %s %d/%d | %d rows | errors=%d limits=%d',
      index,total,p.phase,p.done,p.total,job.seen,p.errors,p.limits))
    return
  end
  ctx.report("running", string.format("%d/%d %s %d/%s%s", index, total,
    job.spec.stem, job.seen, tostring(job.expected or 0), suffix or ""))
end

-- 鍚嶅瓧鍙戠幇锛氬厛鍒楀嚭鍏ㄩ儴琛ㄧ被鍚嶏紙涓€娆¤皟鐢級锛屽啀鎶婂懡涓殑绫婚€愪釜纭鏄笉鏄〃绠＄悊鍣ㄣ€?
local function stemOf(name)
  local stem = name:gsub("^TD", ""):gsub("Table$", "")
  return stem:sub(1, 1):lower() .. stem:sub(2)
end

-- tostring(class) 鏄€屽懡鍚嶇┖闂?绫诲悕銆嶏紱g.find 瑕佸垎寮€浼犮€?
local function splitName(full)
  local ns, name = full:match("^(.*)%.([^%.]+)$")
  if ns and name then return ns, name end
  return NS, full
end

local function skippedName(name)
  for _, token in ipairs(DISCOVER_SKIP) do
    if name:find(token, 1, true) then return true end
  end
  return false
end

local function rotationPriority(ns, name)
  if ns ~= NS or not name:match("^TD%w+Table$") then return end
  if name == "TDHeroTable" or name == "TDHeroFavorabilityTable" or name == "TDSkillDescTable"
    or name == "TDSkillDisplayTable" or name == "TDHeroSkillTable" then return 0 end
  if name == "TDGameTable" or name == "TDBattleInfoTable" or name == "TDEnemyPropertyskillTable"
    or name == "TDDungeonEnemyTable" or name:find("Rage", 1, true) then return 0 end
  local lower = name:lower()
  for i, token in ipairs(ROTATION_TOKENS) do
    if lower:find(token:lower(), 1, true) then return i end
  end
end

local function taskDiscoverNames(g, s)
  add(s.summary, "===== DISCOVER")
  local ok, list = pcall(g.find_classes, "Table")
  if not ok or type(list) ~= "table" then
    add(s.summary, "  FIND_CLASSES_ERROR " .. tostring(list))
    add(s.summary, "DISCOVER ERROR " .. tostring(list))
    s.partial = true
    s.partialReason = "discover: " .. tostring(list)
    return
  end
  local known = {}
  for _, job in ipairs(s.jobs) do
    if job.spec.name then known[job.spec.name] = true end
  end
  -- 鍙亶鍘嗕竴娆＄被鍚嶏紱鍐嶆寜鍏抽敭璇嶄紭鍏堢骇鎺掗槦锛岄伩鍏嶆妸 40 涓悕棰濈粰鍒版棤鍏崇殑琛ㄣ€?
  local buckets, rotation = {}, {}
  for _, token in ipairs(DISCOVER_TOKENS) do buckets[token] = {} end
  for _, class in ipairs(list) do
    local full = tostring(class)
    local ns, name = splitName(full)
    local priority = rotationPriority(ns, name)
    if not known[name] and priority then
      rotation[#rotation + 1] = { full = full, ns = ns, name = name, class = class, priority = priority }
    elseif not known[name] and not skippedName(name) then
      for _, token in ipairs(DISCOVER_TOKENS) do
        if name:find(token, 1, true) then
          buckets[token][#buckets[token] + 1] = { full = full, ns = ns, name = name, class = class }
          break
        end
      end
    end
  end
  table.sort(rotation, function(a,b)
    if a.priority == b.priority then return a.name < b.name end
    return a.priority < b.priority
  end)
  s.pending = rotation
  s.counts = { rotation = 0, legacy = 0 }
  s.catalog = { "class\tstatus\tstem" }
  s.stems = {}
  for _, job in ipairs(s.jobs) do s.stems[job.spec.stem:lower()] = true end
  for _, token in ipairs(DISCOVER_TOKENS) do
    for _, entry in ipairs(buckets[token]) do s.pending[#s.pending + 1] = entry end
  end
  add(s.summary, "  classes=" .. tostring(#list) .. " candidates=" .. tostring(#s.pending))
  add(s.summary, string.format("DISCOVER classes=%d candidates=%d", #list, #s.pending))
  s.discoverNote = string.format("DISCOVER classes=%d candidates=%d", #list, #s.pending)
  s.tasks[#s.tasks + 1] = { kind = "discoverCheck" }
end

local function taskDiscoverCheck(ctx, s)
  local g = ctx.game
  local budget = 4
  local added = 0
  while budget > 0 and #s.pending > 0 do
    local entry = table.remove(s.pending, 1)
    budget = budget - 1
    local group = entry.priority and "rotation" or "legacy"
    local stem = stemOf(entry.name)
    local reason = "NOT_TABLE"
    if s.stems[stem:lower()] then reason = "DUPLICATE"
    elseif s.counts[group] >= (entry.priority and ROTATION_MAX or DISCOVER_MAX) then reason = "LIMIT"
    elseif hasMethod(g, entry.class, "GetData", 1) and hasMethod(g, entry.class, "HasKey", 1) then
      reason = "QUEUED"
      s.stems[stem:lower()] = true
      s.counts[group] = s.counts[group] + 1
      s.jobs[#s.jobs + 1] = newJob({
        name = entry.name, ns = entry.ns, stem = stem, kind = "flat", discovered = true,
      })
      added = added + 1
      add(s.summary, "  + " .. entry.full)
    end
    s.catalog[#s.catalog + 1] = escape(entry.full) .. "\t" .. reason .. "\t" .. escape(stem)
  end
  if added > 0 then add(s.summary, "DISCOVER added " .. tostring(added)) end
  if #s.pending > 0 then
    s.tasks[#s.tasks + 1] = { kind = "discoverCheck" }
  else
    assert(ctx.write_state("rotation-catalog-" .. VERSION .. ".tsv", table.concat(s.catalog, "\n") .. "\n") ~= false, "catalog write failed")
    s.discoverNote = s.discoverNote .. " rotation=" .. s.counts.rotation .. " legacy=" .. s.counts.legacy
    s.catalog = nil
  end
end

local function step(ctx, s)
  local task = s.tasks and s.tasks[s.taskIndex]
  if task then
    s.taskIndex = s.taskIndex + 1
    local ok, err = pcall(function()
      if task.kind == "discoverNames" then taskDiscoverNames(ctx.game, s)
      elseif task.kind == "discoverCheck" then taskDiscoverCheck(ctx, s) end
    end)
    if not ok then
      s.partial = true
      s.partialReason = "discover " .. tostring(err)
      add(s.summary, "DISCOVER TASK_ERROR " .. tostring(err))
    end
    ctx.report("running", string.format("discovering tables (pending %d, added %d)",
      #(s.pending or {}), math.max(0, #s.jobs - #TABLES)))
    return
  end

  if not s.jobs[s.index] and not s.evidence and not s.repair then
    s.evidence = newJob({ stem='precision-data', kind='precision', header=precision.header })
    s.jobs[s.index] = s.evidence
  end
  local job = s.jobs[s.index]
  if not job then
    local outcome = s.partial and "PARTIAL" or "COMPLETE"
    if not status(ctx, s, outcome) then outcome = "PARTIAL" end
    local complete, empty, partial, skipped = 0, 0, 0, 0
    for _, job in ipairs(s.jobs) do
      if job.empty then empty = empty + 1
      elseif job.exhausted and job.errors == 0 and job.written + (job.filtered or 0) == job.expected then complete = complete + 1
      elseif job.spec.discovered then skipped = skipped + 1
      else partial = partial + 1 end
    end
    local summary = s.repair and string.format('%s: pet repair %d/%d',outcome,s.jobs[1].written,s.jobs[1].expected or 0)
      or string.format("%s: %d complete, %d empty, %d partially skipped, %d partial; timing %d/%d; field errors=%d",
        outcome, complete, empty, skipped, partial, s.stats.OK, s.timing.expected or 0,s.precision.errors)
    ctx.report(outcome == "COMPLETE" and "active" or "failed",summary .. (s.partialReason and '; ' .. s.partialReason or ''))
    s.done = true
    return
  end
  if not job.opened then
    job.opened = true
    job.precision = s.precision
    if job == s.evidence then
      job.expected = 0
      job.worker = precision.start(s.precision, {game=ctx.game, manager=skillManager(ctx.game),
        methods=methodsOf, fields=fieldsOf, hasMethod=hasMethod, count=count}, s.order or {})
      return
    end
    if job.spec.kind == "timing" then
      job.order, job.stats = {}, s.stats
      for id in pairs(s.ids) do job.order[#job.order + 1] = id end
      table.sort(job.order)
      s.order = job.order
      job.expected = #job.order
      progress(ctx, s, job)
      return
    end
    local ok, err = pcall(open, ctx.game, job)
    if not ok then problem(job, "open", err); job.stopped = true end
    progress(ctx, s, job, job.stopped and " open failed" or "")
    return
  end
  local pageRows = job.worker and 2048 or PAGE_ROWS
  if #job.lines >= pageRows or job.bytes >= MAX_PAGE_BYTES or job.exhausted or job.stopped then
    local flushed = page(ctx, job)
    if job.worker and flushed and job.pages % 8 == 0 and not job.exhausted and not job.stopped then
      if not status(ctx,s,'RUNNING') then problem(job,'status','checkpoint failed'); job.stopped=true end
    end
    if not flushed or job.exhausted or job.stopped then
      if not job.exhausted or job.seen ~= job.expected or job.written + (job.filtered or 0) ~= job.expected or job.errors > 0 then
        if job.spec.discovered and flushed then
          add(s.summary, "SKIP discovered " .. job.spec.stem)
        else
          s.partial = true
          s.partialReason = string.format("%s exhausted=%s seen=%d/%d written=%d/%d errors=%d",
            job.spec.stem, tostring(job.exhausted), job.seen, job.expected or 0,
            job.written, job.expected or 0, job.errors)
        end
      end
      if job == s.timing and s.stats.OK == 0 then
        s.partial, s.partialReason = true, "no usable skill timing; check skill configuration readiness"
      end
      job.class, job.instance, job.enum, job.keys, job.order, job.lines = nil, nil, nil, nil, nil, nil
      job.worker, job.precision = nil, nil
      s.index = s.index + 1
      if not status(ctx, s, "RUNNING") then s.partial, s.partialReason = true, 'status write failed' end
      if s.index <= #s.jobs then progress(ctx, s, s.jobs[s.index], "") end
    end
    return
  end
  local rowsBudget = job.worker and 48 or (job.retry or job.spec.stem=='pet') and 1 or job.spec.kind == "timing" and 2 or ROWS_PER_TICK
  for _ = 1, rowsBudget do
    local ok, err = pcall(collect, ctx.game, job)
    if not ok then problem(job, "enumeration", err); job.stopped = true end
    if err or job.stopped or job.exhausted or #job.lines >= pageRows or job.bytes >= MAX_PAGE_BYTES then break end
  end
  progress(ctx, s, job, job.errors > 0 and (" errors=" .. job.errors) or "")
end

local state
local waitTicks = 0

-- 鍙緷璧栬璁¤〃锛氳〃宸茶В鏋愬氨寮€宸ワ紝涓嶅啀瑕佹眰鐜╁绔欏湪寮€鏀句笘鐣岄噷銆?
local READY_TABLE = "TDSkillLevelTable"

local function tablesReady(g)
  local okClass, class = pcall(g.find, NS, READY_TABLE)
  if not okClass or class == nil then return false, "table class missing" end
  local okInstance, instance = pcall(g.get, class, "s_Instance")
  if not okInstance or instance == nil then return false, "table instance not loaded" end
  local okCount, rows = pcall(read, g, instance, "get_count")
  if not okCount then return false, "get_count failed: " .. tostring(rows) end
  if math.type(rows) ~= "integer" or rows <= 0 then return false, "rows=" .. tostring(rows) end
  return true, "rows=" .. tostring(rows)
end

local function release()
  config.release()
  methodCache, fieldCache, elementConfigCache = {}, {}, {}
  skillManagerClass = nil
  state = nil
end

function mod.on_start(ctx)
  release()
  waitTicks = 0
  ctx.report("running", "waiting for design tables")
end

function mod.on_tick(ctx)
  if state and state.done then return end
  if not state then
    local ready, how = tablesReady(ctx.game)
    if not ready then
      waitTicks = waitTicks + 1
      if waitTicks % 10 == 0 then
        pcall(ctx.write_state, "waiting.txt",
          "STATUS WAITING\nTABLES " .. tostring(how) .. "\n")
        ctx.report("running", "waiting " .. tostring(waitTicks) .. " ticks: " .. tostring(how))
      end
      return
    end
    local scope = "all"
    if type(ctx.setting) == "function" then
      local ok, value = pcall(ctx.setting, "scope", "all")
      if ok and type(value) == "string" and value ~= "" then scope = value end
    end
    assert(scope=='all' or scope=='skills' or scope=='repair-pet','unknown export scope')
    local s = { jobs = {}, index = 1, summary = {}, scope = scope, repair=scope=='repair-pet', ids = {}, precision=precision.new(),
      stats = { OK = 0, EMPTY = 0, MISSING = 0, ERROR = 0, LIMIT = 0, incomplete = 0 },
      tasks = scope == "all" and { { kind = "discoverNames" } } or {}, taskIndex = 1 }
    for _, spec in ipairs(TABLES) do
      local wanted
      if s.repair then wanted = spec.stem == 'pet'
      elseif scope == "skills" then
        wanted = spec.kind == "element-config" or spec.kind == "element-values"
          or spec.kind == "skill-levels" or spec.stem == "skill"
      else
        wanted = true
      end
      if wanted then
        local job = newJob(spec)
        if s.repair then job.prefix = 'repair-' end
        if spec.stem == "skill" or spec.kind == "skill-levels" or spec.kind == "element-values" then job.ids = s.ids end
        s.jobs[#s.jobs + 1] = job
      end
    end
    s.timing = newJob({ stem = "skill-timing", kind = "timing",
      header = "skillId\tstatus\tdirect\tcontrol\tsource\tactualId\tfps\tframes(player:subSkill:key:count)\tswitchByMoveType\ttracks(player:slot:ref)\tanimations(map:skill:subSkill:state)\tlimited\tdetail\ttrackPaths(player:slot:path)" })
    if not s.repair then s.jobs[#s.jobs + 1] = s.timing end
    state = s
    if not status(ctx, s, "RUNNING") then
      release(); state = {done=true}
      ctx.report('failed','cannot initialize export report')
    end
    return
  end
  step(ctx, state)
  if state.done then release(); state = { done = true } end
end

function mod.on_stop(ctx)
  if ctx and state and not state.done then status(ctx,state,'STOPPED') end
  release()
  return true
end

return mod
