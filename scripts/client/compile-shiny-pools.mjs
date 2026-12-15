// node scripts/client/compile-shiny-pools.mjs <AzurPromiliaData/CN/tables> [--write]
// --write 仅刷新独立来源及培养表；更新战斗指纹前仍须对照批次与检查规则变动。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { applyShinyPools, shinyPools } from './shiny-pools.mjs';

const [dir, mode] = process.argv.slice(2);
if (!dir || (mode && mode !== '--write')) throw Error('请指定国服客户端配置表目录，可选 --write');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const file = 'public/data/pet-builds.json', output = 'scripts/client/shiny-pools.json';
const builds = json(file), skills = json('public/data/pet-skills.json');
const originals = {
  pet: '494e36b9db37880a5b32f731e504797cf936a4714fc469901b7143565a12d029',
  pet_egg: 'f59f2ce9afa06d14c780d6a0087bcf5b4d8f7d0b00bb88cd3cf19534777d1d76',
};
const digest = createHash('sha256');
const pets = shinyPools(builds, skills, name => {
  const bytes = readFileSync(join(dir, `${name}.json`));
  if (createHash('sha256').update(bytes).digest('hex') !== originals[name]) throw Error(`请复核来源版本：${name}`);
  const table = JSON.parse(bytes.toString('utf8'));
  if (table.name !== name) throw Error(`错误表 ${name}`);
  digest.update(JSON.stringify(table));
  return table;
});
const catalog = { wiki: builds.version, source: { repository: 'X-Zero-L/AzurPromiliaData', revision: '9af959edb3',
  region: 'CN', resource: '3292500', sha256: digest.digest('hex') }, pets };
applyShinyPools(builds, catalog);
if (mode === '--write') {
  writeFileSync(output, JSON.stringify(catalog, null, 2) + '\n');
  writeFileSync(file, JSON.stringify(builds));
} else if (!isDeepStrictEqual(catalog, json(output)) || !isDeepStrictEqual(builds, json(file))) throw Error('闪光池与来源不符');
console.log(catalog.source, Object.keys(pets).length, new Set(Object.values(pets).flat()).size, Object.keys(pets).filter(id => !pets[id].length));
