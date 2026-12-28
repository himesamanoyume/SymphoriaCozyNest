import { afterEach, expect, it, vi } from 'vitest';
import { readBatch, inspectBatch, diffBatch } from '../../scripts/client/combat-data.mjs';
import { ruleChanges, ruleLock, ruleSources } from '../../scripts/client/rule-sources.mjs';
import locked from '../../scripts/client/rules.lock.json';
import { clientVersion, pagesFor } from '../../scripts/client/pick-version.mjs';
import { pulseBonuses } from '../../scripts/client/build-pets.mjs';
import { masteryConstants } from '../../scripts/client/build-growth.mjs';
import { projectileAudit } from '../../scripts/client/check-precision-export.mjs';
import { jointTiming } from '../../scripts/client/joint-timing.mjs';
import { checkHeroBuffEvidence } from '../../scripts/client/hero-buff-evidence.mjs';
import manifest from '../../src/data/combat-manifest.json';
import { dataUrl, DataVersionError, fetchJSON } from '../../src/data/client';
import { resolveHeroFormula } from '../../src/combat/formulas/hero';

it('客户端分页按数字排序，拒绝跨批次补页、近似版本串和重复页', () => {
  const files = ['v4.0.0-skill-2.tsv', 'v4.0.0-skill-1.tsv', 'v4x0x0-skill-3.tsv', 'v4.0.0-skill-levels-3.tsv'];
  expect(pagesFor(files, '4.0.0', 'skill')).toEqual([files[1], files[0]]);
  expect(() => pagesFor([files[0], 'v3.0.0-skill-1.tsv'], '4.0.0', 'skill')).toThrow(/缺页/);
  expect(() => pagesFor([...files, 'v4.0.0-skill-0002.tsv'], '4.0.0', 'skill')).toThrow(/重复页/);
  expect(() => clientVersion('5.1.0', '')).toThrow(/客户端版本/);
  expect(clientVersion('5.1.0', '1.2.3.4')).toBe('1.2.3.4');
});

it('源脉必须逐节点核对增量和单位，末节点数值相同也不能掩盖中途漂移', () => {
  const nodes = [455,455,465].map((v,i) => ({ id: i+1, attrParam:`7#${v}`, attrSumParam:`7#${[455,910,1375][i]}` }));
  const run = () => pulseBonuses(nodes);
  expect(run()).toEqual({ 7: 13.75 });
  nodes[1].attrSumParam = '7#900';
  expect(run).toThrow(/源脉累计差异 2/);
  nodes[1].attrSumParam = '7#910';
  expect(pulseBonuses([{ id:1, attrParam:'231#3600|2001#450',attrSumParam:'231#3600|2001#450' }])).toEqual({231:36,2001:450});
  nodes[1].id = nodes[0].id;
  expect(run).toThrow(/重复/);
});

const batch = readBatch();
it('水岩卫只采纳同一对象的整轨引用，组一判定限于已核实的合击，不扩展到其他动作',()=>{
  const {contacts,joint}=batch.shared.precision;
  expect(contacts['50009804']).toEqual({500098000:{player:0,frames:[40]}});
  expect(contacts['50009802']).toBeUndefined();
  expect(joint.groups).toEqual({10100726:1,11200126:1});
  expect(contacts['10100726'][101007154].frames).toEqual([40]);
  expect(contacts['11200126'][112001251].frames).toEqual([40]);
  expect(contacts['10900226']).toBeUndefined();
  expect(contacts['50007204']).toEqual({500072007:{player:0,frames:[40]}});
  expect(Object.keys(joint.locks).sort()).toEqual(Object.keys(batch.rotation.joint.skills).sort());
  expect([50,69,70,72].map(n=>Object.values(joint.locks).filter(v=>v===n).length)).toEqual([203,6,3,2]);
  const audit=jointTiming(new Set(['50009804']),new Map(),{});
  const ref=(via:string,identity:string)=>audit.read(100,'ref','50009804','player[0].track[2]','UObjectId',via,identity);
  audit.read(10,'ref','50009802','player[0].track[3]','UObjectId','lookup','token=one;localId=15');
  expect(()=>ref('row:11','token=one;localId=15')).toThrow(/整轨引用冲突/);
  expect(()=>ref('row:10','token=one;localId=16')).toThrow(/整轨引用冲突/);
  ref('row:10','token=one;localId=15');
  expect(()=>ref('row:10','token=one;localId=15')).toThrow(/整轨引用冲突/);
});
it('恢复批次的二十类属性配置与攻击隔离，火光印记按消耗枚数和独立触发周期核对',()=>{
  const {profiles,marks,digest}=batch.shared.precision;
  expect(digest).toBe(batch.rotation.source.recoveryHash);
  expect(Object.keys(profiles)).toHaveLength(20);
  for (const [el,profile] of Object.entries(profiles) as [string,{levels:Record<string,number[]>}][]) {
    expect(Object.keys(profile.levels)).toHaveLength(12);
    expect(batch['hero-formulas'].elements[el]).toEqual({unresolved:true});
  }
  expect(profiles['107003263']).toMatchObject({attribute:22,formula:5,levels:{12:[-3150]}});
  expect(profiles['112001272']).toMatchObject({attribute:1,mode:2,formula:3,levels:{12:[3150]}});
  expect(profiles['101014142']).toMatchObject({attribute:21,mode:1,formula:5,levels:{12:[3150]}});
  expect(marks[197]).toEqual({formula:107205,pack:150,type:10,ratio:10});
  expect(marks[996]).toEqual({formula:107205,pack:950,type:6,ratio:30});
  expect(marks.burn).toEqual({interval:1000,duration:6100,immediate:false});
});
it('无效攻击的增益旁证逐档核验，不放过中间档、相反符号、上限或父技能漂移',()=>{
  const b=structuredClone(batch);
  expect(checkHeroBuffEvidence(b)).toEqual([]);
  const rows=b['hero-formulas'].overrides;
  rows['10700213:4:107002285'].params[2]=3200;
  rows['10700313:8:107003263'].params[1]*=-1;
  b['hero-skill-tree'].skills['48006601'][1]='10800222';
  const text=b['hero-skills']['112001'].skills.find((s:{id:string})=>s.id==='11200113').levels[11];
  text.description=text.description.replace('提高32%','提高31.5%');
  const errors=checkHeroBuffEvidence(b).join('\n');
  for(const key of ['10700213:4:107002285','10700313:8:107003263','48006601:12:108002071','11200113:12:112001272']) expect(errors).toContain(key);
});
it('弹道按对象身份验收，环形与普通发射只认相同技能和播放器的资源路径',()=>{
  const audit=projectileAudit(),type='Azur.Core.MMap.ConfigBulletConfig';
  for (const id of ['1','2','3','4','5']) {
    const slot=id==='2'?'get_ringShootDataConfig':'get_bullets[0]';
    audit.read(['link','skill','10',`player[1].track[2].resolved.view.get_bulletShootDataConfigs[0].${slot}.get_bulletId`,'OK','bullet','id',id]);
    audit.read(['field','skill',id==='3'?'11':'10',`resources.get_skillResourceMaps[${id==='4'?0:1}].get_bullets[0]`,'OK','string','value',`Config/Battle/BulletList/ast_bullet_${id}.asset`]);
    audit.read(['request','bullet',id,'root','OK',type,'GetBulletConfig','']);
    audit.read(['object','bullet',id,'root',id==='5'?'OK':'INVALID',type,'members',id==='5'?'get_bulletId=5;get_isValidConfig=true':'']);
  }
  expect(audit.finish()).toEqual({requested:5,valid:1,invalid:4,invalidWithPlayerAsset:2,invalidWithoutPlayerAsset:2,other:0});
  audit.read(['request','bullet','6','root','OK',type,'GetBulletConfig','']);
  expect(()=>audit.read(['object','bullet','6','root','OK',type,'members','get_bulletId=5;get_isValidConfig=true'])).toThrow(/身份冲突/);
  audit.read(['request','bullet','7','root','MISSING','','GetBulletConfig','']);
  expect(audit.finish()).toMatchObject({requested:7,other:2,valid:1});
});

it('强度常量按配置键取值，拒绝缺项、重复、反向和异常值',()=>{
  const rows=[{title:'MASTERY_CONSTANT_1',type:'float',value:'4000'},{title:'MASTERY_CONSTANT',type:'float',value:'100'}];
  const desc='超限伤害增幅越显著；同时，小幅提高非超限伤害。';
  expect(masteryConstants(rows,desc)).toEqual(batch.shared.mastery);
  for(const input of [[rows[0]],[...rows,rows[1]],...[0,5000,Infinity].map(value=>[rows[0],{...rows[1],value:String(value)}])])
    expect(()=>masteryConstants(input,desc)).toThrow(/强度常量/);
  expect(()=>masteryConstants(rows,'')).toThrow(/强度常量/);
});
it('敌人按基础难度生成 110 级，复用单位属性的巨刺凶鸟也有完整曲线', () => {
  expect(batch.enemies).toHaveLength(387);
  const byId = (id: string) => batch.enemies.find((e: {id:string}) => e.id === id);
  expect(byId('400094').levels).toEqual(byId('400084').levels);
  expect(batch.rotation.enemyPhases['400094']).toMatchObject({breakDurationMs:19000,joint:{points:[7000],toughnessRate:8000}});
  const next=structuredClone(batch);
  delete next.rotation.enemyPhases['400094'].joint;
  expect(inspectBatch(next).errors.join('\n')).toContain('400094: 合击节点');
  expect(byId('400121').levels[99]).toEqual([100, 1150, 1318776, 20000]);
  expect(byId('400121').levels[59][3]).toBe(12571);
  expect(byId('300082').levels[59][3]).toBe(8857);
  expect(byId('300032').levels[59][3]).toBe(0);
  expect(batch.enemies.filter((e:{levels:number[][]})=>e.levels[0][3]>0)).toHaveLength(164);
  expect(byId('400121')).toMatchObject({ name: '森彩灵蝶', category: 'Boss', element: '风/光' });
  expect(byId('320001')).toBeUndefined();
  expect(batch.enemies.every((e: {levels:number[][]}) => e.levels.length === 110 && e.levels.every(([lv,def,hp],i) => lv === i+1 && def>=0 && hp>0))).toBe(true);
});
afterEach(() => vi.unstubAllGlobals());

it('来源版本独立且运行数据指纹可复现，未归属与未解释的元素不冒充伤害', () => {
  expect(inspectBatch(batch)).toEqual({ manifest, errors: [] });
  expect(manifest.review).toContain('108002071: 离场星携召唤活力之灵已核实；公式 2053 来源面板索引及战场物启动延迟待核');
  expect(manifest.review.some(s=>s.startsWith('101003229:'))).toBe(false);
  const changed=structuredClone(batch);
  changed['hero-element-names'].elements['101003229'][0]='引爆伤害';
  expect(inspectBatch(changed).errors.join('\n')).toContain('擂台专用元素');
  expect(diffBatch(batch, readBatch())).toEqual([]);
});

it('牵绊档位和数值纳入批次，丢档或把固定加成写入百分比槽会拒绝构建', () => {
  const next = structuredClone(batch);
  next.bond.levels[0].bp++;
  expect(inspectBatch(next).manifest.batch).not.toBe(manifest.batch);
  next.bond.levels[2].hero['1001'] = 30;
  expect(inspectBatch(next).errors.join('\n')).toContain('牵绊 Lv3');
  next.bond.levels.pop();
  expect(inspectBatch(next).errors.join('\n')).toContain('牵绊配置缺少来源或档位');
});

it('模拟定弦参数更新：只改对应来源和档位，差异定位到具体技能、等级、元素和参数槽', () => {
  const updated = structuredClone(batch);
  const key = '10100312:12:101003033';
  updated['hero-formulas'].overrides[key].params[18] = 1000;
  const next = inspectBatch(updated);
  expect(next.errors).toEqual([]);
  expect(next.manifest.batch).not.toBe(manifest.batch);
  expect(diffBatch(batch, updated)).toEqual([{ path: `hero-formulas/overrides/${key}/params/18`, kind: 'changed', before: 800, after: 1000 }]);
  const ref = { skillId: '10100312', level: 12, elementId: 101003033 };
  expect(resolveHeroFormula(updated['hero-formulas'], ref, 1)?.ratio).toBe(31.5);
  expect(resolveHeroFormula(updated['hero-formulas'], ref, 2)?.ratio).toBe(34.65);
  expect(resolveHeroFormula(batch['hero-formulas'], ref, 2)?.ratio).toBe(34.02);
});

it('混批、跨表错位、孤儿、来源行冲突和未支持公式均能定位，不改生产文件', () => {
  const next = structuredClone(batch);
  next['hero-element-names'].source = 'AzurPromilia 9.0.0 · 测试';
  next['pet-builds'].version = 'other';
  next.effects.levels['1900790:5'][0] += 1;
  next.loadout.equipment[0].entries.push({ id: '999999', level: 1 });
  next['hero-skill-tree'].skills['10700110'][1] = '10700110';
  next['hero-formulas'].elements['107001081'].formulas[1] = 99999;
  next['hero-formulas'].overrides['10100312:12:101003033'].params[1] = 100;
  next['hero-formulas'].overrides['10100312:12:101003033'].rows.push(next['hero-formulas'].overrides['10100312:12:101003033'].rows[0]);
  delete next['hero-formulas'].overrides['10700213:12:107002290'];
  const { errors } = inspectBatch(next);
  for (const hint of ['hero-element-names', 'pet-builds', '缺少词条 999999:1', '1900790:5: 效果参数', '技能树缺失或循环 10700110', '107001081: 未映射', '10100312:12:101003033: 参数 1', '来源行号重复', '10700213:12:107002290: 缺少等级公式']) {
    expect(errors.join('\n')).toContain(hint);
  }
});

it('掉落池与学习因子分开，同版本正文和客户端因子参数也必须对齐', () => {
  const next = structuredClone(batch);
  next['pet-builds'].pets['500001'].drops[0] = null;
  next['pet-builds'].pets['500002'].drops.push(next['pet-builds'].pets['500002'].drops[0]);
  next['pet-builds'].factors.find(f => f.id === '533817').description = '自身造成伤害时，使敌方受到的全属性伤害提高25%，持续10秒。';
  next['hero-damage-local'].skills['533824'][1][0][1] = 55;
  const issues = inspectBatch(next).errors.join('\n');
  for (const hint of ['500001: 无效或重复掉落池', '500002: 无效或重复掉落池', '533817', '533824']) expect(issues).toContain(hint);
});

it('闪光池锁定到物种，禁止拿其他物种的闪光或全部六星兜底', () => {
  const next = structuredClone(batch);
  const profiles = next['pet-builds'].pets;
  const ids = Object.values<{ shiny: string[] }>(profiles).flatMap(p => p.shiny);
  expect(ids.length).toBeGreaterThan(1000);
  expect(new Set(ids).size).toBe(10);
  for (const id of ['500754', '500871', '500364', '500537']) expect(profiles[id].shiny).toEqual([]);
  profiles['500209'].shiny.push('533821');
  delete profiles['500185'].shiny;
  const errors = inspectBatch(next).errors.join('\n');
  for (const id of ['500209', '500185']) expect(errors).toContain(`${id}: 闪光池`);
});

it('奇波印记逐档校验能发现低等级丢行、重复、方向与数量错位', () => {
  const next = structuredClone(batch);
  const pets = next['pet-builds'].pets;
  pets['500079'].marks.shift();
  pets['500313'].marks.at(-1).count = 1;
  pets['500209'].marks.at(-1).action = '消耗';
  pets['500260'].marks.push(pets['500260'].marks.at(-1));
  pets['500751'].marks.at(-1).sentence = '获得3枚木印记';
  const issues = inspectBatch(next).errors.join('\n');
  for (const id of ['50007903@1', '50031302@5', '50020901@5', '50026001@5', '50075101@5']) expect(issues).toContain(id);
});

it('独立治疗禁止错用来源生命、过时默认值或重复来源行', () => {
  const next = structuredClone(batch);
  const passive = next['hero-formulas'].passiveRecovery;
  expect(passive['5101403']).toMatchObject({ el: 510140302, amount: 2700, formula: 2 });
  expect(passive['5101405']).toMatchObject({ el: 510140503, amount: 1500, formula: 108 });
  passive['532102'].amount = 200;
  expect(inspectBatch(next).errors.join(' ')).toContain('532102');
  passive['532102'].amount = 150;
  passive['532102'].formula = 104;
  expect(inspectBatch(next).errors.join(' ')).toContain('532102');
  passive['532102'].formula = 108;
  passive['532102'].row = passive['532101'].row;
  expect(inspectBatch(next).errors.join(' ')).toContain('独立治疗来源');
});

it('技能按 ID、等级对齐，插入新技能不会把原有技能判成改动', () => {
  const a = { id: 'a', levels: [{ level: 2, description: '原文' }] };
  const b = { id: 'b', levels: [] };
  expect(diffBatch([a], [b, a])).toEqual([{ path: 'b', kind: 'added', after: b, before: undefined }]);
  expect(diffBatch([a], [{ ...a, levels: [{ level: 2, description: '新值' }] }])[0].path).toBe('a/levels/2/description');
});

it('档位锁识别同数值触发条件替换、档位变动和新规则；重复来源不能按先到先得处理', () => {
  const next = structuredClone(batch);
  const sources = ruleSources(next);
  expect(ruleChanges(locked, ruleLock(sources))).toEqual([]);
  const skill = next['hero-skills']['101010'].skills[0];
  skill.levels[4].description = skill.levels[4].description.replace('每击命中', '首次命中');
  next['pet-builds'].factors.push({ ...next['pet-builds'].factors[0], id: '999999' });
  next.loadout.heroes.find(h => h.id === '108001').grades.pop();
  expect(ruleChanges(locked, ruleLock(ruleSources(next)))).toEqual(expect.arrayContaining([
    { key: 'skill:10101001:5', kind: '变化' }, { key: 'factor:999999:1', kind: '新增' }, { key: 'grade:108001:6', kind: '移除' },
  ]));
  const set = next.loadout.equipment.find(e => e.set).set.effects[0];
  set.description += '额外一次';
  expect(() => ruleSources(next)).toThrow(/同档规则来源冲突 set:/);
});

it('前置公式、条件阈值、未知参数槽和星临者外观漂移必须拦截', () => {
  const next = structuredClone(batch);
  const formulas = next['hero-formulas'];
  formulas.elements['101003111'].params[12]++;
  formulas.elements['109002422'].params[12]++;
  formulas.elements['107001147'].recovery[2] = -1;
  formulas.elements['107003263'].recovery = [1, 2, 3];
  formulas.elements['107001081'].formulas[0] = 1007;
  formulas.overrides['10700110:12:107001081'].params[22] = 1;
  next['hero-skills']['199002'].skills[1].levels[0].description += '新增被动';
  const issues = inspectBatch(next).errors.join('\n');
  for (const id of ['101003111', '109002422', '107001081', '未映射参数 22', '199001/199002', '107001147: 回能三元组', '107003263: 未解析元素不可携带回能']) expect(issues).toContain(id);
});

it('请求带对应资源指纹，旧 CDN 即便返回 200 也不能让错误版本进入战斗', async () => {
  const url = dataUrl('hero-formulas');
  expect(url).toContain(manifest.hashes['hero-formulas'].slice(0, 16));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(batch['hero-formulas']))
    .mockResolvedValueOnce(Response.json({ source: manifest.client, overrides: {} })));
  await expect(fetchJSON(url)).resolves.toMatchObject({ source: manifest.client });
  await expect(fetchJSON(url)).rejects.toBeInstanceOf(DataVersionError);
});
