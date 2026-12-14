// 同一个目录里可能同时留着几次导出的文件（v3.0.0 / v4.0.0 …）。
// 读导出文件的脚本都先问这里：默认取最高版本，绝不把两批混在一起。
import { readdirSync } from 'node:fs';

// 已知本地导出只保留历史游戏版本兜底。以后换批次必须显式传入客户端版本，不能复制旧标签。
export function clientVersion(version, supplied = process.env.SYMPHORIA_CLIENT_VERSION) {
  const game = supplied ?? (version === '4.0.0' ? '1.0.1.1' : undefined);
  if (!game || !/^\d+(?:\.\d+)+$/.test(game)) throw Error(`请为导出批次 ${version} 指定客户端版本`);
  return game;
}

export function pagesFor(files, version, stem) {
  const prefix = `v${version}-${stem}-`;
  const number = file => Number.parseInt(file.slice(prefix.length), 10);
  const pages = files.filter(file => file.startsWith(prefix) && /^\d+\.tsv$/.test(file.slice(prefix.length)))
    .sort((a, b) => number(a) - number(b));
  if (!pages.length) throw Error(`缺少 ${prefix}*.tsv`);
  for (const [i, file] of pages.entries()) if (number(file) !== i + 1) throw Error(`缺页或重复页：${file}，预期第 ${i + 1} 页`);
  return pages;
}

export function versionsIn(dir) {
  const found = new Set();
  for (const name of readdirSync(dir)) {
    const match = /^v(\d+(?:\.\d+)*)-/.exec(name);
    if (match) found.add(match[1]);
  }
  return [...found];
}

function compare(left, right) {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

export function pickVersion(dir, wanted) {
  const versions = versionsIn(dir);
  if (!versions.length) throw new Error(`no v<version>-*.tsv in ${dir}`);
  if (wanted) {
    if (!versions.includes(wanted)) {
      throw new Error(`version ${wanted} not found in ${dir} (have ${versions.join(', ')})`);
    }
    return wanted;
  }
  versions.sort(compare);
  return versions[versions.length - 1];
}
