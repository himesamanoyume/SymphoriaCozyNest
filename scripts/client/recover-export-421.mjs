// One-time recovery of the 4.2.1 capture. Never edit the loader's raw files.
// node scripts/client/recover-export-421.mjs <state directory> <new output directory>
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = resolve(process.argv[2]), out = resolve(process.argv[3]);
const read = name => readFileSync(join(dir, name));
const sha = data => createHash('sha256').update(data).digest('hex');
const report = 'export-4.2.1.txt', supplement = 'repair-4.2.2.txt';
const raw = read(report), repair = read(supplement).toString();
assert.equal(sha(raw), 'cd30504965b8288160bbec31351ea12eadf3b50c0cf4a4980506bc3759376237', '仅适用于已核实的 4.2.1 超时批次');
assert(repair.startsWith('SYM DATA EXPORT 4.2.2\nSCOPE repair-pet\nSTATUS COMPLETE\n'));
assert(repair.includes('TABLE pet COMPLETE expected=259 seen=259 written=259 pages=2 errors=0\n'));
const name = (stem, page) => `v4.2.1-${stem}-${String(page).padStart(4,'0')}.tsv`;
const pets = [1,2].map(i => name('pet',i));
const additions = pets.map(p => p.replace('v4.2.1-', 'repair-4.2.2-'));
function petRows(files) {
  return files.flatMap(f => {
    const [header,...lines] = read(f).toString().trimEnd().split('\n');
    assert.equal(header,'rowId\tfields');
    return lines;
  });
}
const original = petRows(pets), full = petRows(additions);
assert.equal(original.length,258);
assert.equal(full.length,259);
assert.equal(new Set(full.map(row => row.split('\t',1)[0])).size,259);
assert.deepEqual(full.filter(row => !row.startsWith('500005\t')),original);
const missing = full.find(row => row.startsWith('500005\t'));
assert(missing.includes('\tget_id=500005\tget_name=火灵仔\t') && !missing.includes('<ERROR>'));
assert.equal(sha(full.join('\n')), '7203edffa24c9eca4da75e8b362540f68ab5b83ea8dc4704b98831c150f877cd');

// All three copies have the same full parent, array length, index, concrete
// type and payload. Replace a single row in place so row:N links stay stable.
const page = name('precision-data',764);
const suffix = '.get_baseEffectParams[1]';
const effect = 'Azur.Core.MMap.ConfigElementEffect';
const copies = [];
let failed;
for (const n of [764,765,1447]) {
  const file = name('precision-data',n);
  const rows = read(file).toString().split('\n').map(l => l.split('\t'));
  for (const [index, row] of rows.entries()) {
    const [kind,source,id,path,state,type,,payload] = row;
    if (type !== effect || !path.endsWith(suffix)) continue;
    const parent = rows[index-3];
    if (!parent?.[7]?.startsWith('get_pointerOffset=72017078;')) continue;
    const base = path.slice(0,-suffix.length);
    assert.deepEqual(parent.slice(0,6), ['object',source,id,base,'OK','Azur.Core.MMap.ConfigTDamageElementParams']);
    assert(parent[7].includes(';get_elementConfigId=199001013;'));
    assert.deepEqual(rows[index-2].slice(0,5),['list',source,id,`${base}.get_baseEffectParams`,'OK']);
    assert.equal(rows[index-2][7],'2');
    const proof = {file,line:index+1,parent:sha(parent[7]),path};
    if (state==='ERROR') {
      assert(!failed && file===page && kind==='field' && id==='19900112' && payload.endsWith('Lua callback exceeded its 100 ms execution budget'));
      failed = {...proof,row};
    } else {
      assert(kind==='object' && state==='OK' && payload.includes(';get_pointerOffset=72017558;'));
      copies.push({...proof,payload});
    }
  }
}
assert(failed && copies.length===3 && copies.every(c => c.parent===failed.parent && c.payload===copies[0].payload));
const changed = read(page).toString().split('\n');
changed[failed.line-1] = ['object',...failed.row.slice(1,4),'OK',effect,'members',copies[0].payload].join('\t');
const updates = new Map([[page,Buffer.from(changed.join('\n'))],...pets.map((f,i) => [f,read(additions[i])])]);
const manifest = {
  originalReport:sha(raw), supplement:sha(repair), scope:'4.2.1 + same-session 4.2.2 pet-only repair',
  pet:{id:500005,source:additions,unchanged:original.length,row:sha(missing)},
  effect:{failed,copies:copies.map(({payload,...c})=>({...c,sha256:sha(payload)}))}, files:{},
};
const result = raw.toString().replace('STATUS PARTIAL','STATUS COMPLETE\nRECOVERY recovery.json (derived; original status PARTIAL)')
  .replace('rows=3026641 errors=1 limits=', 'rows=3026641 errors=0 limits=')
  .replace('PRECISION field skill ERROR 1\n','')
  .replace('PRECISION object skill OK 756099','PRECISION object skill OK 756100')
  .replace(/^PARTIAL_REASON pet .*\n|^ERROR pet 500005: .*\n/gm,'')
  .replace('TABLE pet PARTIAL expected=259 seen=259 written=258 pages=2 errors=1','TABLE pet COMPLETE expected=259 seen=259 written=259 pages=2 errors=0');
assert(!/^TABLE .* PARTIAL |^ERROR |^PARTIAL_REASON /m.test(result));
const expectedFiles = new Set(readdirSync(dir).filter(f => /^v4\.2\.1-.*\.tsv$/.test(f)));
mkdirSync(out);
const write = (f,data) => writeFileSync(join(out,f),data,{flag:'wx'});
let tables=0;
for (const [,stem,state,expected,seen,written,pages] of result.matchAll(/^TABLE (\S+) (COMPLETE|FILTERED|EMPTY) expected=(\d+) seen=(\d+) written=(\d+) pages=(\d+) errors=0$/gm)) {
  assert(expected===seen && (state==='FILTERED' || expected===written));
  let count=0;
  for (let i=1;i<=Number(pages);i++) {
    const file=name(stem,i);
    assert(expectedFiles.delete(file),file);
    const input=read(file), data=updates.get(file) ?? input;
    count+=data.toString().split('\n').length-2;
    const digest=sha(data);
    manifest.files[file]={sha256:digest,original:input===data ? digest : sha(input)};
    write(file,data);
  }
  assert.equal(count,+written,stem);
  tables++;
}
assert.equal(tables,147);
assert.equal(expectedFiles.size,0);
for (const f of ['rotation-catalog-4.2.1.tsv',supplement,...additions]) write(f,read(f));
write('original-'+report,raw);
write('recovery.json',JSON.stringify(manifest,null,2)+'\n');
write(report,result);
execFileSync(process.execPath,[fileURLToPath(new URL('./check-rotation-export.mjs',import.meta.url)),out,'4.2.1'],{stdio:'inherit'});
console.log({out,tables,pages:Object.keys(manifest.files).length,pet:full.length,effectCopies:copies.length});
