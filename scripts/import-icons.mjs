import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const base = 'https://promilia.wiki';
const elements = ['fire', 'water', 'thunder', 'earth', 'wind', 'wood', 'ice', 'light', 'dark'];
const attrs = {
  atk: 'tex_icon_status_atk', def: 'tex_icon_status_def', hp: 'tex_icon_status_hp',
  brk: 'tex_icon_status_brk', critRate: 'tex_icon_status_bjl', critDmg: 'tex_icon_status_bjsh',
  overload: 'tex_icon_status_jstk', overloadCrit: 'tex_icon_status_cxhxl',
  heal: 'tex_icon_status_zhljc', healTaken: 'tex_icon_status_zhljc2',
  fire: 'tex_icon_status_huozf', wind: 'tex_icon_status_fengzf', earth: 'tex_icon_status_dizf',
  wood: 'tex_icon_status_muzf', ice: 'tex_icon_status_bingzf', water: 'tex_icon_status_shuizf',
  thunder: 'tex_icon_status_leizf', light: 'tex_icon_status_guangzf', dark: 'tex_icon_status_anzf',
};

const model = await (await fetch(`${base}/content/v2/pet-attribute-model.json`)).json();
const dirs = { marks: path.join(root, 'public', 'data', 'media', 'marks'), icons: path.join(root, 'public', 'data', 'media', 'icons') };
await mkdir(dirs.marks, { recursive: true });
await mkdir(dirs.icons, { recursive: true });

const save = async (url, dir, name) => {
  const r = await fetch(url.startsWith('http') ? url : base + url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const type = r.headers.get('content-type') || '';
  const ext = type.includes('webp') ? '.webp' : type.includes('png') ? '.png' : '.jpg';
  await writeFile(path.join(dir, name + ext), Buffer.from(await r.arrayBuffer()));
  return name + ext;
};

const saved = {};
for (const el of elements) saved[`mark:${el}`] = await save(`/media/element-marks/tex_icon_petelem_${el}.png`, dirs.marks, el);
for (const [key, file] of Object.entries(attrs)) {
  const url = model.ui[file];
  if (url) saved[`attr:${key}`] = await save(url, dirs.icons, key);
}
console.log(JSON.stringify(saved, null, 1));
