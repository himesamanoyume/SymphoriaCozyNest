import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function isVersionBump(previous, current) {
  if (!stableVersion.test(previous) || !stableVersion.test(current)) {
    throw new Error(`版本必须是纯数字 X.Y.Z：${previous} → ${current}`);
  }
  const before = previous.split('.').map(BigInt);
  for (const [index, part] of current.split('.').map(BigInt).entries()) {
    if (part !== before[index]) return part > before[index];
  }
  return false;
}

if (process.env.GITHUB_OUTPUT && (process.env.BEFORE || process.env.RETRY_VERSION)) {
  const { BEFORE: before, RETRY_VERSION: retry } = process.env;
  const current = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  if (!stableVersion.test(current)) throw new Error(`版本必须是纯数字 X.Y.Z：${current}`);
  let publish;
  if (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch') {
    if (process.env.GITHUB_REF !== 'refs/heads/main' || retry !== current) {
      throw new Error(`只允许手动补发 main 当前版本 ${current}`);
    }
    publish = true;
    console.log(`手动补发 ${current}`);
  } else {
    if (!/^[0-9a-f]{40}$/.test(before)) throw new Error(`推送前提交格式不对：${before}`);
    // 新分支第一次推送没有可比较的父提交；这是一次真正的首版发布。
    const firstPush = /^0+$/.test(before);
    const previous = firstPush ? null : JSON.parse(execFileSync('git', ['show', `${before}:package.json`], { encoding: 'utf8' })).version;
    publish = firstPush || isVersionBump(previous, current);
    console.log(firstPush ? `首版 ${current}：构建并发布` : `${previous} → ${current}：${publish ? '构建并发布' : '未升版，跳过构建'}`);
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${current}\npublish=${publish}\n`);
}
