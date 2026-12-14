// 保留轴首特技的逐级原生证据。附带动作和并列形态也保留，不在采集时按倍率筛选。
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function collectPetTracks(records, detail, version) {
  const techniques = detail.petSkills.battle.filter(s => s.category === '特技');
  if (techniques.length !== 1 || techniques[0].variants.length !== 1) throw Error(`奇波特技轨道数量变化 ${detail.id}`);
  const skill = techniques[0];
  const rows = {};
  for (const level of skill.variants[0].levels) {
    const groups = level.breakInfo?.damageDetails?.groups ?? [];
    rows[level.level] = groups.filter(g => g.damagePercent > 0 && [1, 2, 5, 6, 7].includes(g.damageType)).map(g => {
      const e = g.nativeEvidence;
      if (e?.sourceVersion !== version || g.sourceIds.length !== 1) throw Error(`奇波版本或元素引用变化 ${skill.id}/${level.level}`);
      return { owner: g.actionSkillId, level: g.parameterLevel, el: Number(g.sourceIds[0]), ratio: g.damagePercent,
        type: g.damageType, element: g.damageElementalType, basis: g.basis, formulas: e.formula.ids, rows: e.level.overrideIds,
        // 同帧多个窗口必须能回溯至不同的行为，不能把同一条导出记录的重复当作额外命中。
        ...(['50009801', '50021601', '50075503'].includes(skill.id)
          ? { behaviors: e.formWindows.map(w => w.behaviorKey.split('|').at(-1)) } : {}),
        frames: e.formWindows.map(w => [w.formIndex, w.playerSkillId, w.trackGroup, w.startFrame, w.frameCount, w.hitCount]) };
    });
  }
  const prior = records[skill.id];
  if (prior && JSON.stringify(prior) !== JSON.stringify(rows)) throw Error(`同一奇波特技有不同轨道 ${skill.id}`);
  records[skill.id] = rows;
}
export function writePetTracks(records, version) {
  const fields = ['formIndex', 'playerSkillId', 'trackGroup', 'startFrame', 'frameCount', 'hitCount'];
  const lines = Object.entries(records).map(([id, levels]) => `  "${id}": ${JSON.stringify(levels)}`);
  writeFileSync('data-wiki/pet-tracks.json', `{"wiki":"${version}","fields":${JSON.stringify(fields)},"skills":{\n${lines.join(',\n')}\n}}\n`, 'utf8');
}
// 离线重建：node scripts/wiki/pet-tracks.mjs tmp/pet-pools-3217420
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.argv[2];
  if (!root) throw Error('请指定 Wiki 奇波详情目录');
  const builds = JSON.parse(readFileSync('public/data/pet-builds.json', 'utf8'));
  const records = {};
  for (const id of Object.keys(builds.pets)) {
    const detail = JSON.parse(readFileSync(join(root, `${id}.json`), 'utf8'));
    if (String(detail.id) !== id) throw Error(`奇波详情 ID 不一致 ${id}`);
    collectPetTracks(records, detail, builds.version);
  }
  writePetTracks(records, builds.version);
  console.log(`奇波特技轨道 ${Object.keys(records).length} 套`);
}
