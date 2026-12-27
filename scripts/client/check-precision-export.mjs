import assert from 'node:assert/strict';

/** GetBulletConfig 返回了包装对象不代表配置有效。逐个核验对象身份，
 * 资源清单只作路径旁证；不将其他技能、聚合清单或环形布局当作直接命中。 */
export function projectileAudit() {
  const requested=new Map(), roots=new Map(), assets=new Map(), sources=new Map();
  const add=(map,id,player)=>{
    if (!map.has(id)) map.set(id,new Set());
    map.get(id).add(player);
  };
  function read([kind,source,id,path,state,type,,data]) {
    if (source==='skill' && state==='OK') {
      if (kind==='link' && type==='bullet') {
        const m=/^player\[(\d+)\]\.track\[\d+\].*\.get_bulletShootDataConfigs\[\d+\]\.(?:get_ringShootDataConfig|get_bullets\[\d+\])\.get_bulletId$/.exec(path);
        if (m) add(sources,data,`${id}:${m[1]}`);
      } else if (kind==='field' && path.startsWith('resources.get_skillResourceMaps[')) {
        const m=/^resources\.get_skillResourceMaps\[(\d+)\]\.get_bullets\[\d+\]$/.exec(path);
        const file=m && /\/ast_bullet_(\d+)\.asset$/.exec(data);
        if (file) add(assets,file[1],`${id}:${m[1]}`);
      }
    }
    if (source!=='bullet' || path!=='root') return;
    if (kind==='request') requested.set(id,state);
    if (kind!=='object') return;
    assert(requested.get(id)==='OK' && !roots.has(id),`重复或孤立的弹道对象 ${id}`);
    assert.equal(type,'Azur.Core.MMap.ConfigBulletConfig',`弹道类型不符 ${id}`);
    if (state==='OK') {
      const f=Object.fromEntries(data.split(';').map(pair=>pair.split('=')));
      assert(f.get_bulletId===id && f.get_isValidConfig==='true',`弹道身份冲突 ${id}`);
    }
    roots.set(id,state);
  }
  function finish() {
    const counts={requested:requested.size,valid:0,invalid:0,invalidWithPlayerAsset:0,invalidWithoutPlayerAsset:0,other:0};
    for (const id of requested.keys()) {
      const state=roots.get(id);
      if (state==='OK') counts.valid++;
      else if (state==='INVALID') {
        counts.invalid++;
        if ([...sources.get(id)??[]].some(key=>assets.get(id)?.has(key))) counts.invalidWithPlayerAsset++;
        else counts.invalidWithoutPlayerAsset++;
      } else counts.other++;
    }
    return counts;
  }
  return {read,finish};
}

// Validate the evidence graph independently of the producer's status. Empty,
// unresolved and failed lookups are observable results, never successful hits.
export function checkPrecision({ rows, status, levels, timing }) {
  const projectiles=projectileAudit();
  const totals = new Map(), requests = new Set(), links = new Set(), born = new Set();
  const diagnostics = {}, references = {}, states = new Set([
    'OK', 'ERROR', 'NULL', 'INVALID', 'CONFLICT', 'MISSING', 'UNRESOLVED', 'EMPTY', 'CYCLE', 'UNSUPPORTED', 'LIMIT',
  ]);
  const kinds = new Set(['schema','skill','player','track','ref','view','list','object','values','field','link','request','endSkill']);
  const legacy = new Map(levels);
  for (const [row, element] of rows('element-config')) {
    assert(legacy.get(row) === element && legacy.delete(row), `元素等级关联错误 ${row}/${element}`);
  }
  assert.equal(legacy.size, 0, '缺少元素等级行');
  if (/^SCOPE all$/m.test(status)) {
    for (const [pack, ...fields] of rows('enemyPack')) {
      const raw = fields.find(s => s.startsWith('get_bornElement='));
      assert(raw, `缺少出生效果字段 ${pack}`);
      const match = /^get_bornElement=\[([\d|-]*)\]$/.exec(raw);
      if (match) for (const [i, el] of match[1].split('|').entries()) if (+el > 0) born.add(`${pack}:${i}:${el}`);
    }
  }
  let current, player, players, count = 0, tracks = 0, resolver = false;
  let slots = new Set(), refs = new Set();
  const resolved = new Map();
  function finishPlayer() {
    if (player) assert.equal(player.next, player.size, `技能 ${current} 播放器 ${player.index} 漏导轨道`);
    player = undefined;
  }
  for (const row of rows('precision-data')) {
    count++;
    const [kind, source, id, path, state, type, via, data] = row;
    if (source==='bullet' || source==='skill' && (kind==='link'||kind==='field')) projectiles.read(row);
    assert(row.length === 8 && kinds.has(kind) && source && id && path && states.has(state), `无效精度行 ${count}`);
    assert(!path.includes('.get_normalized') && !data.includes('SYMPHORIA.Managed expected, got table'), `值类型异常展开 ${count}`);
    const key = `PRECISION ${kind} ${source} ${state}`;
    totals.set(key, (totals.get(key) ?? 0) + 1);
    if (state !== 'OK') diagnostics[state] = (diagnostics[state] ?? 0) + 1;
    if (kind === 'schema' && path === 'resolvers') {
      assert(!resolver && /^\d+$/.test(data), '查找接口统计异常');
      resolver = true;
    }
    if (source === 'skill') {
      current ??= id;
      assert(current === id && timing.has(id), `技能证据分组错误 ${id}`);
      if (kind === 'skill') {
        assert(!players && (state === 'MISSING' || /^\d+$/.test(data)), `重复或无效技能根 ${id}`);
        players = { size: Math.min(1024, Number(data)), next: 0 };
      } else if (kind === 'player') {
        finishPlayer();
        assert(players && path === `player[${players.next}]` && /^-?\d+$/.test(type) && /^\d+$/.test(data), `意外播放器 ${id}/${path}`);
        player = { index: players.next++, next: 0, size: Math.min(1024, Number(data)) };
      } else if (kind === 'track') {
        assert(player && path === `player[${player.index}].track[${player.next}]` && +data === player.next, `意外轨道 ${id}/${path}`);
        slots.add(`${player.index}:${player.next++}`);
        if (type === 'Azur.Core.MMap.UObjectId' && state === 'OK') refs.add(path);
        tracks++;
      } else if (kind === 'endSkill') {
        finishPlayer();
        if (state === 'OK') assert(players && players.next === players.size, `漏导播放器 ${id}`);
        assert.equal(refs.size, 0, `技能 ${id} 缺少轨道引用`);
        for (const slot of timing.get(id)) assert(slots.has(slot), `技能 ${id} 缺少原始轨道 ${slot}`);
        timing.delete(id);
        current = players = undefined;
        slots = new Set(); refs = new Set();
      }
    }
    if (kind === 'ref') {
      references[state] = (references[state] ?? 0) + 1;
      assert(via && data.includes(';localId=') && data.includes(';assetPath='), `引用缺少身份字段 ${id}/${path}`);
      if (via.startsWith('row:')) {
        assert(state === 'OK' && resolved.get(Number(via.slice(4))) === data, `重复引用目标错误 ${count}`);
      } else if (state === 'OK') resolved.set(count, data);
      if (source === 'skill' && /^player\[\d+\]\.track\[\d+\]$/.test(path)) assert(refs.delete(path), `重复或孤立轨道引用 ${id}/${path}`);
    }
    if (kind === 'link') {
      assert(['element','bullet','bulletSource'].includes(type) && /^\d+$/.test(data), `无效目标 ${id}/${path}`);
      if (state === 'OK') links.add(`${type}:${data}`);
      if (source === 'skill-element-values') assert(levels.get(id) === data && levels.delete(id), `等级效果关联错误 ${id}/${data}`);
      if (source === 'enemyPack') born.delete(`${id}:${/^get_bornElement\[(\d+)\]$/.exec(path)?.[1]}:${data}`);
    }
    if (kind === 'request') {
      const target = `${source}:${id}`;
      assert(!requests.has(target) && links.has(target), `重复或孤立查找 ${target}`);
      requests.add(target);
    }
  }
  assert(resolver, '缺少轨道查找接口清单');
  assert.equal(levels.size, 0, '存在未关联的等级元素');
  assert.equal(born.size, 0, '存在未关联的出生效果');
  assert.equal(timing.size, 0, '存在未覆盖的技能');
  assert.equal(requests.size, links.size, '存在未查找的效果或弹道');
  const actual = Array.from(totals, ([key,n]) => `${key} ${n}`).sort();
  assert.deepEqual(status.split('\n').filter(s => s.startsWith('PRECISION ')).sort(), actual, '精度覆盖统计不符');
  return { evidenceRows: count, tracks, references, uniqueLookups: requests.size, projectiles:projectiles.finish(), diagnostics };
}
