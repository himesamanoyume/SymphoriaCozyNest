// node scripts/client/check-rotation-export.mjs <state directory> [version]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { pagesFor, pickVersion } from './pick-version.mjs';

const dir = process.argv[2];
const version = pickVersion(dir, process.argv[3]);
const files = readdirSync(dir);
const read = name => readFileSync(join(dir, name), 'utf8').replace(/\r/g, '');
const status = read(`export-${version}.txt`);
assert(status.startsWith(`SYM DATA EXPORT ${version}\n`) && /^STATUS COMPLETE$/m.test(status), '导出未完成');
function* rows(stem) {
  const summary = new RegExp(`^TABLE ${stem} COMPLETE expected=(\\d+) seen=(\\d+) written=(\\d+) pages=(\\d+) errors=0$`, 'm').exec(status);
  assert(summary, `缺少完整表 ${stem}`);
  const pages = pagesFor(files, version, stem);
  assert.equal(pages.length, Number(summary[4]), `${stem} 页数不符，检查残留旧页`);
  let count = 0;
  for (const file of pages) {
    const lines = read(file).replace(/\n$/, '').split('\n');
    if (stem === 'precision-data') {
      assert.equal(lines[0], 'kind\tsource\tid\tpath\tstatus\ttype\tvia\tdata', `精度表头异常 ${file}`);
      assert(lines.length > 1 && lines.length <= (version === '4.2.0' ? 257 : 2049), `精度分页大小异常 ${file}`);
    }
    for (const line of lines.slice(1)) {
      count++;
      yield line.split('\t');
    }
  }
  for (const n of summary.slice(1, 4)) assert.equal(count, Number(n), `${stem} 行数不符`);
}
const ids = new Set(), levels = new Map(), timing = new Map();
function include(id) {
  assert(/^\d+$/.test(id), `无效技能编号 ${id}`);
  if (+id > 0) ids.add(id);
}
for (const [id] of rows('skill')) include(id);
for (const [, id, sub] of rows('skill-levels')) { include(id); include(sub); }
for (const [row, id, element] of rows('skill-element-values')) {
  include(id);
  assert(!levels.has(row), `重复等级行 ${row}`);
  levels.set(row, element);
}
const expected = ids.size;
const counts = { OK: 0, MISSING: 0, EMPTY: 0, ERROR: 0, LIMIT: 0 };
let incompleteMetadata = 0;
for (const [id, state, , control, , actual, fps, frames, , tracks, , limited, detail] of rows('skill-timing')) {
  assert(ids.delete(id), `意外或重复的技能 ${id}`);
  timing.set(id, tracks ? tracks.split('|').map(t => t.split(':', 2).join(':')) : []);
  assert(Object.hasOwn(counts, state) && ['true','false'].includes(limited), `无效时间记录 ${id}`);
  counts[state]++;
  if (limited === 'true' || detail || control !== 'OK' || !actual) incompleteMetadata++;
  if (state !== 'OK') continue;
  assert(actual === id && Number.isInteger(+fps) && +fps > 0, `技能或帧率异常 ${id}`);
  assert(frames.split('|').every(f => /^\d+:-?\d+:-?\d+:\d+$/.test(f)), `动作帧数格式异常 ${id}`);
}
assert.equal(ids.size, 0, `漏导技能 ${[...ids].slice(0, 10)}`);
assert(counts.OK > 0, '没有有效帧数');
const totals = `TIMING ok=${counts.OK} missing=${counts.MISSING} empty=${counts.EMPTY} errors=${counts.ERROR} limited=${counts.LIMIT} incompleteMetadata=${incompleteMetadata}`;
assert(status.split('\n').includes(totals), '时间表覆盖率汇总不符');
if (/^SCOPE all$/m.test(status)) {
  assert(read(`rotation-catalog-${version}.tsv`).startsWith('class\tstatus\tstem\n'));
  assert([...rows('enemy')].length, '缺少敌人表');
}
if (/^4\.2\./.test(version) || /^PRECISION /m.test(status)) {
  const { checkPrecision } = await import('./check-precision-export.mjs');
  console.log(checkPrecision({ rows, status, levels, timing }));
}
console.log({ version, expected, ...counts, incompleteMetadata });
