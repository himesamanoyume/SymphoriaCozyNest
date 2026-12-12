// 依次抓取全部维度，最后写 meta.json。
// 单独运行：node scripts/wiki/index.mjs [--accept-version]

import { guardVersion, writeMeta, parseFlags } from './common.mjs';

const flags = parseFlags();
const version = await guardVersion({ acceptVersion: flags.acceptVersion });

const dimensions = ['media', 'heroes', 'equipment', 'pets', 'soulessence', 'enemies'];
for (const dimension of dimensions) {
  console.log(`\n=== ${dimension} ===`);
  await import(`./${dimension}.mjs`);
}

// 抓取全部成功后，最后落 meta.json（版本号来自本次抓取，而不是手填）。
await writeMeta(version);
console.log(`\nmeta.json：国服公测 ${version.gameVersion}（资源 ${version.resourceVersion}）`);
