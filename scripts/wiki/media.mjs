// 基础媒体维度：元素印记、属性图标、家园工种图标，统一落在 public/data/media/{marks,icons,labor}。
// 单独运行：node scripts/wiki/media.mjs

import { fetchJson, downloadMedia } from './common.mjs';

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
const labor = {
  1: '/media/pet-labels/tex_icon_hometalentitem_type_fire.png',
  2: '/media/pet-labels/tex_icon_hometalentitem_type_handmade.png',
  3: '/media/pet-labels/tex_icon_hometalentitem_type_wood.png',
  4: '/media/pet-labels/tex_icon_hometalentitem_type_element.png',
  5: '/media/pet-labels/tex_icon_hometalentitem_type_plant.png',
  6: '/media/pet-labels/tex_icon_hometalentitem_type_water.png',
  7: '/media/pet-labels/tex_icon_hometalentitem_type_mine.png',
  9: '/media/pet-labels/tex_icon_hometalentitem_type_care.png',
  11: '/api/media/v1/3de600b0b5645662c5464427bbafb5b2ce64a897c10711565ead47323c61c1f5',
};

const model = await fetchJson('/content/v2/pet-attribute-model.json');

const saved = { marks: 0, icons: 0, labor: 0 };
for (const el of elements) {
  await downloadMedia(`/media/element-marks/tex_icon_petelem_${el}.png`, 'marks', el, { ext: '.png' });
  saved.marks += 1;
}
for (const [key, file] of Object.entries(attrs)) {
  const url = model.ui?.[file];
  if (!url) continue;
  await downloadMedia(url, 'icons', key, { ext: '.webp' });
  saved.icons += 1;
}
for (const [id, url] of Object.entries(labor)) {
  await downloadMedia(url, 'labor', id, { ext: '.png' });
  saved.labor += 1;
}
console.log(`[基础媒体] 印记 ${saved.marks} · 属性图标 ${saved.icons} · 工种 ${saved.labor}`);
