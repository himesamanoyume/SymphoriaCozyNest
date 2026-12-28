// node scripts/client/check-catalog.mjs <PC 导出目录> [国服资源目录或其 tables 子目录]
// 独立校验本次导出与当前产物，拒绝有差异的隔离重建。不会覆盖运行数据。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readBatch, inspectBatch } from './combat-data.mjs';
import { cnTables, giftCatalog } from './cn-tables.mjs';
import { pulseBonuses } from './build-pets.mjs';
import {combatSource} from './combat-source.mjs';

const [pc,folder=process.env.SYMPHORIA_CN_DIR??`tmp/cn-${combatSource.cn}`]=process.argv.slice(2);
if (!pc) throw Error('请指定 PC 客户端导出目录');
const dir=resolve(basename(resolve(folder))==='tables'?dirname(resolve(folder)):folder);
const current=readBatch();
const version=readFileSync('src/rotation/version.ts','utf8');
for(const key of ['rotation','shared']) {
  const digest=createHash('sha256').update(JSON.stringify(current[key])).digest('hex');
  if(!version.split(/\r?\n/).includes(`export const ${key}Hash = '${digest}';`))
    throw Error(`排轴页面校验指纹未同步：${key}，请同步生成 src/rotation/version.ts`);
}
const {manifest,errors}=inspectBatch(current);
if (errors.length) throw Error(errors.join('\n'));
const cn=cnTables(dir,new Map());
// 同编号的显示记录仅作旁证。保留与当前技能正文冲突的标签，任意一端变化都应重新判读。
const buffs=cn.table('buff_info'), labels=buffs.texts['zh-CN'];
const buffIds=new Map(buffs.rows.map(r=>[r.id,r]));
for (const [id,name,desc] of [
  [107002266,'森之祈愿','木属性伤害提高'],[107002267,'森之祈愿','风属性伤害提高'],
  [107002284,'森之祈愿','木属性伤害提高'],[107002285,'森之祈愿','风属性伤害提高'],
  [101014153,'鼓起勇气','全队冰属性提高'],[101014154,'鼓起勇气','全队暗属性提高'],
  [112001272,'女仆的逐客令','击破后暴击率提高'],
]) {
  const row=buffIds.get(id);
  if (labels[row?.name]!==name || labels[row?.desc]!==desc) throw Error(`增益显示归属变化 ${id}`);
}
console.log(`双端复建核对增益 ${buffs.rows.length} 条；森之祈愿 4 条，木棺与破架势标签冲突 3 条`);
// 元素编号的前六位不保证是施放者。擂台元素仅由独立技能引用，不可补给寒悠悠。
const arena=cn.table('skillsub_ele_value').rows.filter(r=>r.elementId===101003229);
if (arena.length!==1 || arena[0].skillId!==510200295 || arena[0].level!==1 ||
    !current['hero-element-names'].elements['101003229']?.[0].startsWith('【擂台】')) throw Error('擂台引爆元素归属变化，请复核角色伤害目录');
const json=file=>JSON.parse(readFileSync(file,'utf8'));
if (!isDeepStrictEqual(giftCatalog(cn,current.shared.heroProfiles),json('src/data/gifts.json'))) throw Error('礼物偏好与角色主表不符');
const roster=new Map(cn.table('pet').rows.map(r=>[String(r.id),r]));
const nodes=cn.table('pet_starsoul').rows;
let checked=0;
for (const [id,profile] of Object.entries(current['pet-builds'].pets)) {
  const template=roster.get(id)?.starsoulId;
  const list=nodes.filter(n=>n.templateId===template).sort((a,b)=>a.id-b.id);
  if (!list.length || !isDeepStrictEqual(pulseBonuses(list),profile.pulse)) throw Error(`源脉节点或累计值变化 ${id}`);
  checked+=list.length;
}
let recoveries=0;
for (const key of Object.keys(current['hero-formulas'].overrides)) {
  const el=key.split(':')[2],config=current['hero-formulas'].elements[el];
  if (config.unresolved) continue;
  if (!isDeepStrictEqual(config.recovery,current.rotation.recovery[el]??[0,0,0])) throw Error(`技能回能或间隔不一致 ${key}`);
  recoveries++;
}
console.log(`逐级回能 ${recoveries} 组，物种源脉节点 ${checked} 个，礼物与角色关联一致`);
const {gameVersion,exportVersion}=manifest.client;
const run=(script,...args)=>execFileSync(process.execPath,[join('scripts/client',`${script}.mjs`),...args],{
  windowsHide:true,stdio:'inherit',env:{...process.env,SYMPHORIA_CN_DIR:dir},
});
run('check-combat-data');
run('check-rotation-export',pc,exportVersion);
run('stage-combat',pc,gameVersion,exportVersion,'--strict');
