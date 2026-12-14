// 默认只校验；--against=<旧版仓库根目录> 按字段比较；确认更新后 --write 刷新批次锁。
import { readFileSync, writeFileSync } from 'node:fs';
import { readBatch, inspectBatch, diffBatch } from './combat-data.mjs';

const output = 'src/data/combat-manifest.json';
const args = process.argv.slice(2);
const against = args.find(a => a.startsWith('--against='))?.slice(10);
if (args.some(a => a !== '--write' && a !== '--details' && !a.startsWith('--against='))) throw Error('未知参数');
const current = readBatch();
const { manifest, errors } = inspectBatch(current);
console.log(`战斗批次 ${manifest.batch.slice(0, 16)}：客户端 ${manifest.client.gameVersion}（导出 ${manifest.client.exportVersion}），Wiki ${manifest.wiki.gameVersion}/${manifest.wiki.resourceVersion}`);
console.log(`来源行 ${manifest.client.rows}，待复核 ${manifest.review.length}，交叉校验错误 ${errors.length}`);
if (args.includes('--details')) for (const item of manifest.review) console.log(item);
if (against) {
  const changes = diffBatch(readBatch(against), current);
  console.log(`与 ${against} 相比，字段变动 ${changes.length} 项`);
  for (const change of args.includes('--details') ? changes : changes.slice(0, 40)) console.log(JSON.stringify(change));
}
if (errors.length) {
  for (const message of args.includes('--details') ? errors : errors.slice(0, 40)) console.error(message);
  process.exitCode = 1;
} else if (args.includes('--write')) {
  writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
} else {
  const changes = diffBatch(JSON.parse(readFileSync(output, 'utf8')), manifest);
  if (changes.length) {
    for (const { path, before, after } of changes) console.error(`${path}: ${before} → ${after}`);
    console.error('战斗数据与批次锁不一致。先用 --against=<旧版仓库目录> 复核，再用 --write 更新。');
    process.exitCode = 1;
  }
}
