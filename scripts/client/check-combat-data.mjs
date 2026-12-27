// 默认只校验；--against=<旧版仓库根目录> 按字段比较；确认更新后 --write 刷新批次锁。
import { readFileSync, writeFileSync } from 'node:fs';
import { readBatch, inspectBatch, diffBatch } from './combat-data.mjs';
import { ruleSources, ruleLock, ruleChanges } from './rule-sources.mjs';
import {readMechanismLock,formatMechanismLock} from './mechanism-lock.mjs';
import {combatSource} from './combat-source.mjs';

const rulesPath = 'scripts/client/rules.lock.json';
const tracksPath='scripts/client/mechanisms.lock.json';

const output = 'src/data/combat-manifest.json';
const args = process.argv.slice(2);
const against = args.find(a => a.startsWith('--against='))?.slice(10);
const accept = args.find(a => a.startsWith('--reviewed='))?.slice(11);
if (args.some(a => !['--write', '--details'].includes(a) && !a.startsWith('--against=') && !a.startsWith('--reviewed='))) throw Error('未知参数');
if (accept && !args.includes('--write')) throw Error('--reviewed 只能与 --write 一起使用');
const current = readBatch();
const { manifest, errors } = inspectBatch(current);
console.log(`战斗批次 ${manifest.batch.slice(0, 16)}：客户端 ${manifest.client.gameVersion}（导出 ${manifest.client.exportVersion}），国服资源 ${manifest.cn.version}`);
console.log(`来源行 ${manifest.client.rows}，待复核 ${manifest.review.length}，交叉校验错误 ${errors.length}`);
if (args.includes('--details')) for (const item of manifest.review) console.log(item);
if (against) {
  const changes = diffBatch(readBatch(against), current);
  console.log(`与 ${against} 相比，字段变动 ${changes.length} 项`);
  for (const change of args.includes('--details') ? changes : changes.slice(0, 40)) console.log(JSON.stringify(change));
}
const sources = ruleSources(current);
const lock = ruleLock(sources);
const changes = ruleChanges(JSON.parse(readFileSync(rulesPath, 'utf8')), lock);
const tracks=JSON.parse(readFileSync(tracksPath,'utf8'));
const changedOrigin=tracks.digest!==current.shared.precision.digest;
if(changedOrigin&&accept!==manifest.batch)errors.push(`原始轨道来源已变，先检查隔离报告的 extension.mechanisms，再用 --write --reviewed=${manifest.batch}`);
console.log(`规则来源 ${sources.size} 档，变化 ${changes.length} 档`);
for (const { key, kind } of args.includes('--details') ? changes : changes.slice(0, 40)) console.log(`${kind} ${key}`);
if (changes.length && accept !== manifest.batch) errors.push(`规则已变，请逐档复核后使用 --write --reviewed=${manifest.batch}`);
if (accept && accept !== manifest.batch) errors.push('复核指纹与当前批次不符');
if (errors.length) {
  for (const message of args.includes('--details') ? errors : errors.slice(0, 40)) console.error(message);
  process.exitCode = 1;
} else if (args.includes('--write')) {
  if(changedOrigin)writeFileSync(tracksPath,formatMechanismLock(readMechanismLock(combatSource.directory,current)),'utf8');
  if (changes.length) writeFileSync(rulesPath, '{\n' + Object.entries(lock).map(([key, levels]) =>
    `  ${JSON.stringify(key)}: ${JSON.stringify(levels)}`).join(',\n') + '\n}\n', 'utf8');
  writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
} else {
  const changes = diffBatch(JSON.parse(readFileSync(output, 'utf8')), manifest);
  if (changes.length) {
    for (const { path, before, after } of changes) console.error(`${path}: ${before} → ${after}`);
    console.error('战斗数据与批次锁不一致。先用 --against=<旧版仓库目录> 复核，再用 --write 更新。');
    process.exitCode = 1;
  }
}
