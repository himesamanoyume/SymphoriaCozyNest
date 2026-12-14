// node scripts/client/check-pet-pulse.mjs <Wiki 奇波详情目录> <客户端导出目录> [隔离批次根目录]
// 模板仅能证明等级表暴击率未包含源脉。源脉节点数值和单位来自 Wiki，不能声称客户端实测。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pagesFor } from './pick-version.mjs';

const [wiki, client, root = '.'] = process.argv.slice(2);
if (!wiki || !client) throw Error('请指定奇波详情目录和客户端导出目录');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const builds = json(join(root, 'public/data/pet-builds.json'));
const manifest = json(join(root, 'src/data/combat-manifest.json'));
if (builds.version !== manifest.wiki.resourceVersion || json(join(wiki, 'model.json')).sourcePackageVersion !== builds.version) throw Error('奇波属性版本不符');
const templates = new Map();
for (const page of pagesFor(readdirSync(client), manifest.client.exportVersion, 'template-value')) {
  for (const line of readFileSync(join(client, page), 'utf8').split(/\r?\n/)) {
    const [id, ...fields] = line.split('\t');
    if (!builds.pets[id]) continue;
    if (templates.has(id) || !fields.includes(`get_id=${id}`)) throw Error(`奇波模板 ID 异常 ${id}`);
    const attrs = fields.find(x => x.startsWith('get_baseAttribute=')).slice('get_baseAttribute='.length);
    templates.set(id, Object.fromEntries(attrs.split('|').map(x => x.split('#'))));
  }
}
let nodes = 0, critical = 0, overload = 0;
for (const [id, profile] of Object.entries(builds.pets)) {
  const detail = json(join(wiki, `${id}.json`)), attrs = templates.get(id);
  if (String(detail.id) !== id || detail.image.source !== `CN_PC_${builds.version}` || !attrs) throw Error(`版本或模板不符 ${id}`);
  const axis = profile.axes.find(a => a.id === '7');
  const precise = detail.petAttributeModel.preciseBaseAttributes.find(a => a.id === '7').values;
  if (attrs[8] !== '15000' || attrs[231] !== '0' || !isDeepStrictEqual(axis.levels, precise)
    || !precise.length || precise.some(x => x !== Number(attrs[7]))) throw Error(`暴击模板与等级表差异 ${id}`);
  const sum = {};
  for (const node of detail.petProgress.pulse.stages.flatMap(s => s.nodes)) {
    for (const b of node.bonuses) {
      if (b.isRatio !== ['7', '231'].includes(b.id) || !Number.isFinite(b.value)) throw Error(`源脉单位异常 ${id}/${node.id}/${b.id}`);
      sum[b.id] = Math.round(((sum[b.id] ?? 0) + b.value) * 100) / 100;
    }
    if (!isDeepStrictEqual(sum, Object.fromEntries(node.cumulativeBonuses.map(b => [b.id, b.value])))) throw Error(`源脉累计差异 ${id}/${node.id}`);
    nodes++;
  }
  if (!isDeepStrictEqual(sum, profile.pulse)) throw Error(`源脉产物差异 ${id}`);
  if (sum[7]) critical++;
  if (sum[231]) overload++;
}
console.log(`客户端模板 ${templates.size} 只，Wiki ${builds.version} 源脉 ${nodes} 节点，暴击率 ${critical} 只、超限会心率 ${overload} 只，差异 0`);
