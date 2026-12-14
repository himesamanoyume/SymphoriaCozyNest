// 紧凑表的窗口没有形态标识。保留同级同元素的形态、播放器和轨道，避免把两种动作的接触次数相加。
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function collectFormTracks(tracks, detail, version) {
  for (const skill of detail.skills) for (const level of skill.levels) {
    for (const group of level.breakInfo?.damageDetails?.groups ?? []) {
      const evidence = group.nativeEvidence;
      if (!group.damagePercent || !evidence?.formWindows?.length) continue;
      const key = `${skill.id}:${group.actionSkillId}:${group.sourceIds[0]}`;
      if (evidence.sourceVersion !== version || !Number.isInteger(level.level) || level.level < 1 || level.level > 30) {
        throw Error(`形态证据版本或等级错误 ${key}@${level.level}`);
      }
      const frames = evidence.formWindows.map(w => [w.startFrame, w.formIndex, w.playerSkillId, w.trackGroup]);
      const track = tracks[key] ??= { levels: 0, frames };
      if (JSON.stringify(track.frames) !== JSON.stringify(frames)) throw Error(`形态窗口跨级变化 ${key}@${level.level}`);
      track.levels |= 1 << level.level;
    }
  }
}

export function writeFormTracks(tracks, version) {
  const rows = Object.keys(tracks).sort().map(k => `  "${k}": ${JSON.stringify(tracks[k])}`);
  const meta = { wiki: version, fields: ['startFrame', 'formIndex', 'playerSkillId', 'trackGroup'] };
  writeFileSync('data-wiki/form-tracks.json', `${JSON.stringify(meta).slice(0, -1)},"tracks":{\n${rows.join(',\n')}\n}}\n`, 'utf8');
}

// 离线重建：node scripts/wiki/form-tracks.mjs tmp/wiki-heroes
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.argv[2];
  if (!dir) throw Error('请指定原始 Wiki 详情目录');
  const wiki = JSON.parse(readFileSync('data-wiki/hero-damage.json', 'utf8'));
  const tracks = {};
  for (const id of Object.keys(wiki.heroes)) {
    const detail = JSON.parse(readFileSync(join(dir, `${id}.json`), 'utf8'));
    if (String(detail.id) !== id) throw Error(`角色详情 ID 不一致 ${id}`);
    collectFormTracks(tracks, detail, wiki.resourceVersion);
  }
  writeFormTracks(tracks, wiki.resourceVersion);
  console.log(`形态窗口 ${Object.keys(tracks).length} 组`);
}
