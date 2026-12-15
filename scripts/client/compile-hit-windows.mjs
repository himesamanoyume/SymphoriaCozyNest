// 只编译有逐级倍率、归属、元素及命中窗口交叉证据的候选。运行时仍须对齐正文总倍率。
import { readFileSync, writeFileSync } from 'node:fs';
import { compilePetWindows } from './pet-windows.mjs';
import { compilePetPrograms } from './pet-programs.mjs';
import { rubyWindows } from './ruby-windows.mjs';
import { summerWindows } from './summer-windows.mjs';
import { interleavedWindows, orderedWindows } from './ordered-windows.mjs';
import { compileConditionalRecovery, compilePassiveHeals, compilePetRecovery, compileSelfRecovery } from './pet-recovery.mjs';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const wiki = read('data-wiki/hero-damage.json');
const local = read('public/data/hero-formulas.json');
const meta = read('public/data/meta.json');
if (wiki.resourceVersion !== meta.resourceVersion || wiki.gameVersion !== meta.gameVersion) throw Error('动作证据和当前 Wiki 版本不匹配');
const forms = read('data-wiki/form-tracks.json');
if (forms.wiki !== wiki.resourceVersion) throw Error('形态轨道和动作证据版本不匹配');
// 枫糖的连击真伤不在本批技能等级覆盖里，按同级 Wiki 元素和正文核对，不能把无窗口当成零击。
const maple = wiki.heroes['199008'].skills;
for (const [skill, owner] of [['19900801', '19900810'], ['19900813', '19900813'], ['19900822', '19900825'], ['19900822', '19900849']]) {
  for (let lv = 1; lv <= 12; lv++) for (const [element, ratio] of [[199008302, 2], [199008403, 3]]) {
    const rows = maple[skill].levels[lv].groups.filter(g => g.s === owner && g.el === element);
    if (rows.length !== 1 || rows[0].r !== ratio || rows[0].b !== 'ATK' || rows[0].y !== 6 || rows[0].e !== 0) {
      throw Error(`枫糖连击真伤归属或倍率变化 ${owner}@${lv}/${element}`);
    }
  }
}
const usedForms = new Map();
function formFrames(skill, level, group) {
  const key = `${skill}:${group.s}:${group.el}`;
  const track = forms.tracks[key];
  if (!track || !(track.levels & (1 << level)) || track.frames.length !== group.w.length
    || track.frames.some(([start, form, player, channel], i) => start !== group.w[i][0]
      || !Number.isInteger(form) || !/^\d+$/.test(player) || !Number.isInteger(channel))) {
    throw Error(`形态与命中窗不匹配 ${key}@${level}`);
  }
  usedForms.set(key, (usedForms.get(key) ?? 0) | (1 << level));
  return track.frames;
}
const rows = {};
// 正文键 → 子动作归属、按动作顺序列出的元素。接触窗不是命中记录，运行时仍须逐级核对合计。
// hitOnly 只用明确的命中帧，排除同一技能里并列的未确认轨道，不将两种形态相加。
const contacts = {};
// 同一连段内各子动作从本地第 0 帧开始，不能合并不同子动作的帧号做去重。
// 部分轨道只证明已见次数，不按正文差额追加未观测的子弹或最后一击。
const actionWindows = {
  101008016: [10100804, 2],
  101010124: [10101001, 6], 101010134: [10101001, 3], 101010125: [10101004, 2],
  101010126: [10101004, 2], 101010127: [10101004, 8], 101010128: [10101005, 5],
  101010150: [10101002, 3], 101010099: [10101005, 8], 101010004: [10101010, 5],
  108001246: [10800113, 7], 109002420: [10900241, 4],
  199001011: [19900101, 1], 199001016: [19900102, 1], 199001124: [19900102, 3],
  199001017: [19900103, 2], 199001125: [19900103, 1], 199001076: [19900103, 1], 199001126: [19900103, 1],
  199001127: [19900103, 1], 199001018: [19900104, 1], 199001062: [19900104, 1], 199001079: [19900104, 2],
  199001019: [19900105, 1], 199001083: [19900105, 2], 199001063: [19900105, 2],
  108005000: [10800501, 2], 108005004: [10800502, 3], 108005007: [10800502, 2],
  108005097: [10800503, 1], 108005128: [10800503, 1], 108005094: [10800503, 4],
  199008000: [19900801, 2], 199008001: [19900801, 2], 199008002: [19900802, 6], 199008003: [19900803, 4],
  199008004: [19900803, 2], 199008005: [19900804, 8], 199008006: [19900804, 1], 199008412: [19900842, 4],
  109001081: [10900101, 1], 109001306: [10900101, 1], 109001018: [10900102, 3], 109001137: [10900102, 1],
  109001280: [10900103, 5], 109001134: [10900103, 4], 109001021: [10900104, 3], 109001135: [10900104, 1],
  109001328: [10900104, 3], 109001313: [10900105, 3], 109001285: [10900105, 2], 109001117: [10900105, 5],
};
const observed = {};
// 普攻子动作各自从第 0 帧起算。按明确的形态选取，组序由该子动作首次接触决定。
const basicChains = { '10700301': 4, '10800101': 5, '11200101': 5 };
function basicTrack(skill, level, groups, size) {
  const sequence = [];
  for (let i = 0; i < size; i++) {
    const owner = String(Number(skill) + i), parts = [], frames = new Set();
    for (const g of groups.filter(g => g.s === owner && g.r > 0)) {
      const config = local.elements[g.el], row = local.overrides[`${owner}:${level}:${g.el}`];
      if (!config || config.unresolved || !row || ![1, 2].includes(config.type) || g.y !== config.type
        || g.e !== config.element || Math.round(g.r * 100) !== row.params[1]) throw Error(`普攻公式变化 ${owner}/${level}/${g.el}`);
      if (skill === '10800101') {
        if (g.b !== 'ATK' || g.e !== 1 || !config.tags.includes(300) || !g.n.startsWith(`A${i + 1} `)) {
          throw Error(`忒拉拉普攻归属变化 ${owner}/${level}/${g.el}`);
        }
        // 第五段末组无独立窗口。只认明确的 A5 hit 2 单次攻击，不用总倍率反推次数。
        if (g.el === 108001120) {
          if (owner !== '10800105' || !g.n.includes('hit 2') || g.w.length || g.h) throw Error(`忒拉拉末击变化 ${level}`);
          parts.push([g.el, 1, Number(owner), Infinity]);
          continue;
        }
      }
      const form = formFrames(skill, level, g);
      const selected = g.w.filter((_, index) => form[index][1] === 0);
      if (!selected.length || selected.some(([start, width, frame, hits]) => {
        if (frames.has(start)) return true;
        frames.add(start);
        return width !== 1 || !((frame === start && hits === 1) || (frame === null && hits === null));
      })) throw Error(`普攻形态窗口变化 ${owner}/${level}/${g.el}`);
      parts.push([g.el, selected.length, Number(owner), Math.min(...selected.map(w => w[0]))]);
    }
    if (!parts.length) throw Error(`缺少普攻第${i + 1}段 ${skill}@${level}`);
    sequence.push(...parts.sort((a, b) => a[3] - b[3]).map(part => part.slice(0, 3)));
  }
  if (skill === '10800101') {
    const text = tigerText.levels.find(l => l.level === Number(level))?.description;
    const expected = Number(/至多五段多段攻击，对敌方造成至多([\d.]+)%攻击力的火属性伤害/.exec(text)?.[1]);
    const total = sequence.reduce((n, [el, hits, owner]) => n + local.overrides[`${owner}:${level}:${el}`].params[1] * hits, 0);
    if (!expected || Math.abs(total - expected * 100) > 50 || sequence.length !== 9 || sequence.at(-1)[0] !== 108001120) {
      throw Error(`忒拉拉普通五段与正文不符 Lv${level}`);
    }
    for (const owner of ['10800105', '10800110']) for (const el of [196, 197]) {
      if (!groups.some(g => g.s === owner && g.el === el)) throw Error(`忒拉拉火印记归属变化 ${owner}/${level}/${el}`);
    }
  }
  const track = contacts[`${skill}:0`] ??= { owner: skill, sequence, levels: 0 };
  if (JSON.stringify(track.sequence) !== JSON.stringify(sequence)) throw Error(`普攻形态跨级冲突 ${skill}@${level}`);
  track.levels |= 1 << Number(level);
}
const tracks = {
  '10100801:1': [10100810, [101008050, 101008051]],
  '10100801:2': [10100843, [101008102, 101008106, 101008110, 101008111, 101008116, 101008117, 101008118]],
  '10100801:3': [10100843, [101008103, 101008107, 101008112, 101008125, 101008119]],
  '10800512:0': [10800512, [108005065, 108005100, 108005129]],
  '10800513:0': [10800513, [108005152, 108005154, 108005158]],
  '10800312:0': [10800312, [108003155, 108003133, 108003134]],
  '19900112:0': [19900112, [199001013, 199001218]],
  '10100701:1': [10100710, [101007098, 101007029, 101007104], true],
  '10100701:2': [10100705, [101007022, 101007188, 101007123]],
  '10100701:3': [10100715, [101007130], true],
  '10800121:1': [10800125, [108001209, 108001210]],
  '10800121:2': [10800149, [108001233, 108001236]],
  '10800501:3': [10800515, [108005082]],
  '10800522:0': [10800522, [108005086]],
  '10800522:1': [10800525, [108005119, 108005122, 108005130]],
  '19900813:0': [19900813, [199008039, 199008040]],
  '19900822:1': [19900825, [199008009]],
  '19900101:1': [19900110, [199001095, 199001121, 199001054]],
  '19900101:2': [19900110, [199001151, 199001152]],
  '19900301:charge:1': [19900341, [199003028, 199003221]],
  '19900301:charge:2': [19900342, [199003142, 199003145, 199003218]],
  '19900301:charge:3': [19900343, [199003148, 199003151, 199003213]],
  '10101001:3': [10101010, [101010109, 101010111]],
  '10800101:1': [10800110, [108001020, 108001024]],
  '10800101:2': [10800110, [108001185, 108001187, 108001206, 108001186]],
  '10900201:3': [10900241, [109002136, 109002339, 109002377]],
  '10700301:1': [10700310, [107003192, 107003045]],
  '10700301:2': [10700310, [107003047, 107003212]],
  '10700313:0': [10700313, [107003084, 107003150]],
  '10700201:1': [10700210, [107002224]],
  '11200101:1': [11200110, [112001151, 112001262, 112001154]],
  '11200101:2': [11200141, [112001207, 112001263, 112001161]],
  '11200101:3': [11200141, [112001163]],
  '11200101:5': [11200141, [112001186]],
  '11200113:0': [11200113, [112001241, 112001245, 112001265, 112001261]],
  '10200101:1': [10200110, [102001086, 102001085]],
  '10200122:1': [10200149, [102001194, 102001193]],
  '11100101:chase:1': [11100105, [111001028, 111001025]],
  '11100101:chase:2': [11100105, [111001221, 111001502, 111001280]],
  '11100101:1': [11100105, [111001505, 111001222]],
};
// 未带窗口的单次元素只在明确指定的组合中使用。只认配置本身，不生成虚构的命中帧。
const singletons = new Set([112001263, 107003150, 112001265, 112001261, 111001502, 111001505, 109002377, 199003151, 101008102, 101008106, 101008111, 101008118]);
const mirrored = new Set([111001028, 111001025, 111001221, 111001280, 111001222, 107002224, 108001020, 108001024, 101010004, 199003148, 199003213]);
// 并列形态不能混算。忒拉拉按完整长按的左右戳刺、收招与终击；夏儿仅取基础轨道，不加定弦连击。
const selectedFrames = {
  108001185: [19, 28, 46, 64, 82, 100], 108001187: [37, 55, 73, 91, 109, 118],
  108001206: [122, 127, 132], 109002136: [6], 109002339: [49, 59, 64, 69],
};
// 枫糖：第一套完整普攻轨道。第三段另一套蓄力多两次接触，不能和本套叠加。
const mapleTrack = [[12, 16], [22, 28], [27, 34, 37, 39, 41, 43], [11, 15, 19, 23], [26, 28], [11, 15, 19, 23, 27, 31, 35, 39], [48]];
function singleTrack(group, hitOnly) {
  const firstTrack = mapleTrack[group.el - 199008000];
  if (firstTrack) {
    const track = group.w.slice(0, firstTrack.length);
    if (track.some((w, i) => w[0] !== firstTrack[i])) throw Error(`枫糖普攻轨道变化 ${group.el}`);
    return track;
  }
  const selected = selectedFrames[group.el];
  if (selected) return selected.map(frame => {
    const matches = group.w.filter(w => w[0] === frame && w[3] === 1);
    if (!matches.length || new Set(matches.map(w => JSON.stringify(w.slice(0, 4)))).size !== 1) throw Error(`缺失或冲突的形态窗 ${group.el}@${frame}`);
    return matches[0];
  });
  if (hitOnly) return group.w.filter(w => w[3] === 1 && w[2] != null);
  if (!mirrored.has(group.el)) return group.w;
  // 法兰塔两个形态帧完全重合；米砂地面和空中重击相差 31 帧，间隔相同。
  const half = group.w.length / 2, shift = group.el === 107002224 ? 31 : 0;
  const first = group.w.slice(0, half);
  if (!Number.isInteger(half) || !first.length || first.some(([start, width, frame, hits], i) => {
    const [s, w, f, h] = group.w[half + i];
    return start !== s + shift || width !== w || hits !== h || (f == null ? frame != null : frame !== f + shift);
  })) throw Error(`并列形态时间窗不再等价 ${group.el}`);
  return first;
}
// 米砂星决：同一动作下治疗与攻击窗口一一对应，只有实际命中时才按该轨道估算治疗。
const healing = {};
const conflicts = new Set();
const ruby = { levels: 0, sequence: [] };
const descriptions = read('public/data/hero-skills.json');
const rubyText = descriptions['103002'].skills.find(s => s.id === '10300201');
const tigerText = descriptions['108001'].skills.find(s => s.id === '10800101');
const balanceNames = read('public/data/hero-element-names.json').elements;
for (const hero of Object.values(wiki.heroes)) for (const [skill, record] of Object.entries(hero.skills)) {
  for (const [level, entry] of Object.entries(record.levels)) {
    for (const g of entry.groups) if (g.r && g.w.length) formFrames(skill, level, g);
    if (skill === '10700112' || skill === '10700113') {
      const pairs = skill === '10700112' ? [[107001148, 107001244]] : [[107001023, 107001233], [107001205, 107001237], [107001024, 107001241]];
      for (const [base, variant] of pairs) {
        const [a, b] = [base, variant].map(el => entry.groups.find(g => g.el === el));
        if (!a || !b || a.s !== b.s || !a.w.length || a.w.length !== b.w.length) throw Error(`西芙莉雅并列轨道缺失 ${skill}/${level}/${base}`);
        const first = formFrames(skill, level, a), second = formFrames(skill, level, b);
        if (first.some(([frame, form], i) => form !== 0 || second[i][1] !== 1 || frame !== second[i][0])) {
          throw Error(`西芙莉雅并列形态变化 ${skill}/${level}/${base}`);
        }
      }
    }
    if (basicChains[skill]) basicTrack(skill, level, entry.groups, basicChains[skill]);
    if (skill === '10900201') {
      const text = descriptions['109002'].skills.find(s => s.id === skill).levels.find(l => l.level === Number(level))?.description;
      const sequence = summerWindows(entry.groups, level, local, g => formFrames(skill, level, g), text);
      const track = contacts[`${skill}:0`] ??= { owner: skill, sequence, levels: 0 };
      if (JSON.stringify(track.sequence) !== JSON.stringify(sequence)) throw Error(`夏儿普攻形态跨级冲突 Lv${level}`);
      track.levels |= 1 << Number(level);
    }
    if (skill === '10300201') {
      const sequence = rubyWindows(entry.groups, level, local, g => formFrames(skill, level, g));
      const text = rubyText.levels.find(l => l.level === Number(level))?.description;
      const expected = Number(/至多12连段，造成([\d.]+)%攻击力的火属性伤害/.exec(text)?.[1]);
      const total = sequence.reduce((n, t) => n + local.overrides[`${t.owner}:${level}:${t.element}`].params[1] * t.frames.length, 0);
      if (total !== Math.round(expected * 100) || (ruby.levels && JSON.stringify(sequence) !== JSON.stringify(ruby.sequence))) {
        throw Error(`红宝石强化普攻逐级合计或形态变化 Lv${level}`);
      }
      ruby.levels |= 1 << level;
      ruby.sequence = sequence;
    }
    if (skill === '10100701' || skill === '10200101') {
      const [owner, el, frame] = skill === '10100701' ? ['10100711', 101007094, 35] : ['10200111', 102001048, 32];
      const g = entry.groups.find(g => g.s === owner && g.el === el);
      if (!g || g.a !== '跃击' || g.h !== 1 || g.w.length !== 1 || g.w[0][2] !== frame || g.w[0][3] !== 1
        || g.y !== 1 || g.e !== local.elements[el].element || Math.round(g.r * 100) !== local.overrides[`${owner}:${level}:${el}`]?.params[1]) {
        throw Error(`跃击归属或命中变化 ${el}@${level}`);
      }
    }
    if (skill === '11100101' || skill === '11100113') {
      // 只合并同级直伤，不推断引爆变体的破韧或回能也一样。
      const owner = skill === '11100101' ? '11100105' : skill;
      const pairs = owner === skill ? [[111001333, 111001334]] : [[111001502, 111001503], [111001505, 111001506], [111001222, 111001250]];
      for (const [base, variant] of pairs) {
        const row = local.overrides[`${owner}:${level}:${base}`];
        for (const el of [base, variant]) {
          const g = entry.groups.find(g => g.s === owner && g.el === el);
          if (!row || !g || g.e !== 2 || g.y !== 1 || !g.r || Math.round(g.r * 100) !== row.params[1]
            || row.params[1] !== local.overrides[`${owner}:${level}:${el}`]?.params[1]
            || row.params[17] !== local.overrides[`${owner}:${level}:${el}`]?.params[17]) throw Error(`法兰塔引爆变体分化 ${el}@${level}`);
        }
      }
    }
    if (skill === '10100701') {
      // 仅在明确连续按键时使用完整第四段。形态1/2/3为三组同倍率连按，分组保留各自帧号。
      const parts = [[1, 101007088, []], [2, 101007007, [2]], [2, 101007100, [1]], [3, 101007012, [1]],
        [4, 101007152, [2]], [4, 101007017, [0, 5, 5, 5]], [4, 101007116, [0, 0, 0, 0, 5]],
        [4, 101007204, [0, 0, 0, 0, 0, 5]], [4, 101007185, [0, 0, 0, 0, 0, 3]]];
      const sequence = parts.map(([stage, el, counts]) => {
        const owner = `1010070${stage}`, g = entry.groups.find(g => g.s === owner && g.el === el);
        const row = local.overrides[`${owner}:${level}:${el}`];
        if (!g || !row || row.params[1] !== Math.round(g.r * 100) || g.e !== 1 || !local.elements[el]?.tags.includes(300)) {
          throw Error(`芃芃普攻归属变化 ${el}@${level}`);
        }
        const frames = g.w.length ? formFrames(skill, level, g) : [];
        if (frames.length !== counts.reduce((sum, n) => sum + n, 0) || counts.some((n, form) => frames.filter(f => f[1] === form).length !== n)
          || new Set(frames.map(([frame, form]) => `${form}:${frame}`)).size !== frames.length) throw Error(`芃芃连按窗口变化 ${el}@${level}`);
        return [el, frames.length || 1, Number(owner)];
      });
      const track = contacts['10100701:0'] ??= { owner: skill, sequence, levels: 0 };
      track.levels |= 1 << Number(level);
    }
    if (skill === '10100712') {
      const base = [101007087, 101007122, 101007086], alternate = [101007220, 101007141, 101007144];
      for (const [i, el] of base.entries()) for (const [form, element] of [el, alternate[i]].entries()) {
        const group = entry.groups.find(g => g.s === skill && g.el === element);
        const row = local.overrides[`${skill}:${level}:${element}`];
        if (!group || group.w.length !== (i ? 1 : 7) || formFrames(skill, level, group).some(f => f[1] !== form)
          || !row || row.params[1] !== Math.round(group.r * 100) || row.params[1] !== local.overrides[`${skill}:${level}:${el}`].params[1]
          || row.params[17] !== 800) throw Error(`芃芃星鸣形态变化 ${element}@${level}`);
      }
    }
    if (skill === '11200101') {
      const expected = { 112001151: 0, 112001262: 0, 112001154: 0, 112001163: 0,
        112001207: 1, 112001161: 1, 112001186: 2 };
      for (const g of entry.groups) if (expected[g.el] !== undefined) {
        if (formFrames(skill, level, g).some(([, form, , channel]) => form !== expected[g.el] || channel !== 1)) {
          throw Error(`姬瑟贝露重击形态变化 ${g.el}@${level}`);
        }
      }
      // 未超限和已超限为互斥的同倍率终结，伤害相同；不视为破韧值也相同。
      const normal = local.overrides[`11200141:${level}:112001263`];
      const triggered = local.overrides[`11200141:${level}:112001304`];
      if (!normal || !triggered || normal.params[1] !== triggered.params[1]) throw Error(`姬瑟贝露第二型终结倍率分化 Lv${level}`);
    }
    if (skill === '11200213') {
      // 艾妮丝星决正文省略「超限伤害」，但同级地、光超限和光真伤均在星决下，不可当作三次独立费用。
      for (const [el, type, element, pct] of [[697, 10, 3, 40], [997, 10, 8, 40], [996, 6, 0, 30]]) {
        const matches = entry.groups.filter(g => g.s === skill && g.el === el && g.y === type && g.e === element && g.t === `每枚消耗印记${pct}%来源者攻击力`);
        if (matches.length !== 1) throw Error(`艾妮丝星决印记关联变化 ${skill}/${level}/${el}`);
      }
    }
    if (skill === '10700213' || skill === '10700222') {
      const ultimate = skill === '10700213';
      const el = ultimate ? 107002022 : 107002240;
      const group = entry.groups.find(g => g.s === skill && g.el === el);
      const frames = group?.w.map(w => w[0]) ?? [];
      const attack = entry.groups.find(g => g.s === skill && g.el === 107002290);
      const row = local.overrides[`${skill}:${level}:${el}`];
      if (!group || group.y !== 5 || local.elements[el]?.formulas[1] !== 104 || !row || Math.round(group.r * 100) !== row.params[1]
        || frames.length !== (ultimate ? 5 : 4) || frames.some((frame, i) => !Number.isInteger(frame) || (i && frame <= frames[i - 1]))
        || (ultimate && (attack?.h !== frames.length || attack.w.length !== frames.length || frames.some((frame, i) => attack.w[i][2] !== frame)))) {
        throw Error(`治疗窗口与本体或客户端不符 ${skill}/${level}/${el}`);
      }
      const prior = healing[skill] ??= { el, frames, levels: 0 };
      if (JSON.stringify(prior.frames) !== JSON.stringify(frames)) throw Error(`治疗帧跨级变化 ${skill}/${level}`);
      prior.levels |= 1 << Number(level);
    }
    for (const [key, [ownerId, ids, hitOnly]] of Object.entries(tracks)) {
      if (!key.startsWith(`${skill}:`)) continue;
      const owner = String(ownerId);
      const groups = ids.map(el => entry.groups.find(g => g.s === owner && g.el === el));
      const selected = g => {
        if (owner !== '10200110' && owner !== '10200149') return singleTrack(g, hitOnly);
        // 莉莉重击取形态0，精准防御取形态1；另一套精准防御延迟但击数一致。
        const form = owner === '10200110' ? 0 : 1;
        const frames = formFrames(skill, level, g);
        const windows = g.w.filter((_, i) => frames[i][1] === form);
        const count = g.el === ids[0] ? 4 : 1;
        if (windows.length !== count || windows.some(([start, , frame, hits]) => frame !== start || hits !== 1)
          || (form === 1 && frames.filter(f => f[1] === 2).length !== count)) throw Error(`莉莉形态变化 ${g.el}@${level}`);
        return windows;
      };
      const frames = new Set();
      const valid = groups.every(g => {
        const config = local.elements[g?.el];
        const row = local.overrides[`${owner}:${level}:${g?.el}`];
        if (!g || !config || config.unresolved || !row || ![1, 2].includes(config.type)
          || g.y !== config.type || g.e !== config.element || Math.round(g.r * 100) !== row.params[1]) return false;
        if (owner === '10100843') {
          // 佩佩四段共用同一子动作，段号还须与客户端标签、形态和播放器对应。无窗地伤不补帧。
          const stage = Number(/^强化重击([1-4])伤害/.exec(balanceNames[g.el]?.[0])?.[1]);
          if (!stage || row.params[21] !== 3500 || g.b !== 'ATK' || !config.tags.includes(301)) return false;
          if (g.w.length && formFrames(skill, level, g).some(([, form, player, channel]) =>
            form !== stage - 1 || Number(player) !== form || channel !== 0)) return false;
        }
        if (singletons.has(g.el)) return g.w.length === 0 && g.h === 0;
        const windows = selected(g);
        if (!windows.length || (hitOnly && windows.length !== g.h)) return false;
        return windows.every(([start, width, , hits]) => {
          if (!Number.isInteger(start) || !Number.isInteger(width) || width < 1 || (hits !== 1 && !(width <= 2 && hits === null))) return false;
          for (let f = start; f < start + width; f++) {
            if (frames.has(f)) return false;
            frames.add(f);
          }
          return true;
        });
      });
      if (!valid) throw Error(`候选接触窗证据已变化 ${key} Lv${level}`);
      const sequence = groups.map(g => [g.el, singletons.has(g.el) ? 1 : selected(g).length]);
      const track = contacts[key] ??= { owner, sequence, levels: 0 };
      if (JSON.stringify(track.sequence) !== JSON.stringify(sequence)) throw Error(`接触窗跨级冲突 ${key}`);
      track.levels |= 1 << Number(level);
    }
    for (const g of entry.groups) {
      const config = local.elements[g.el];
      const override = local.overrides[`${g.s}:${level}:${g.el}`];
      if (!config || config.unresolved || !override || ![1, 2, 6, 7].includes(config.type)) continue;
      if (g.y !== config.type || g.e !== config.element || !g.r || Math.round(g.r * 100) !== override.params[1]) continue;
      const expected = actionWindows[g.el];
      if (expected && String(expected[0]) === g.s) {
        const track = singleTrack(g, false);
        const frames = track.map(w => w[0]);
        if (frames.length !== expected[1] || track.some(([frame, width, contact, hits], i) =>
          !Number.isInteger(frame) || width !== 1 || (i && frames[i - 1] >= frame)
          || !((contact === null && hits === null) || (contact === frame && hits === 1)))) throw Error(`单动作窗口变化 ${g.s}/${level}/${g.el}`);
        const item = observed[g.el] ??= { owner: g.s, frames, levels: 0 };
        if (JSON.stringify(item.frames) !== JSON.stringify(frames)) throw Error(`单动作跨级冲突 ${g.el}`);
        item.levels |= 1 << Number(level);
      }
      if (g.st !== 'confirmed' || !(g.h > 0) || !g.w.length) continue;
      const windows = new Set(g.w.map(window => JSON.stringify(window)));
      // 同一动作在不同形态中有完全相同的窗口，不能把所有形态累加为本次攻击。
      if (g.h !== g.w.length || g.w.some(window => window[3] !== 1)) continue;
      const key = `${skill}:${g.s}:${g.el}`;
      const count = windows.size;
      const row = rows[key] ??= { hits: count, levels: 0 };
      if (row.hits !== count) conflicts.add(key);
      if (Number(level) > 30) throw Error(`等级超出掩码 ${level}`);
      row.levels |= 1 << Number(level);
    }
  }
}
for (const [key, track] of Object.entries(forms.tracks)) {
  if (usedForms.get(key) !== track.levels) throw Error(`形态窗口残留或缺级 ${key}`);
}
for (const key of conflicts) delete rows[key];
for (const el of Object.keys(actionWindows)) if (observed[el]?.levels !== 0x1ffe) throw Error(`缺少单动作等级窗口 ${el}`);
const petSource = read('data-wiki/pet-tracks.json'), pets = read('public/data/pet-skills.json');
const values = read('public/data/hero-damage-local.json').skills;
const techniques = compilePetWindows(petSource, pets, values, wiki.resourceVersion);
const petRecovery = compilePetRecovery(petSource, pets, values);
const builds = read('public/data/pet-builds.json');
const programs = compilePetPrograms(pets, builds, techniques);
const passiveRecovery = compilePassiveHeals(local.passiveRecovery, builds, values);
const conditionalRecovery = compileConditionalRecovery(petSource, pets, values);
if (ruby.levels !== 0x1ffe) throw Error('红宝石强化普攻缺少等级');
const selfRecovery = compileSelfRecovery(petSource, pets, values);
const ordered = orderedWindows(wiki, forms, local, descriptions);
const interleaved = interleavedWindows(wiki, forms, local);
const result = { wiki: wiki.resourceVersion, client: local.source.sha256, rows, contacts, observed, healing, techniques, petRecovery, passiveRecovery, conditionalRecovery, ruby, selfRecovery, ordered, interleaved };
const dest = 'src/data/hit-windows.json';
const programsJson = Object.entries(programs).map(([id, row]) => `    "${id}": ${JSON.stringify(row)}`).join(',\n');
const output = JSON.stringify(result, null, 2).replace(/\{\s+"hits": (\d+),\s+"levels": (\d+)\s+\}/g, '{"hits": $1, "levels": $2}')
  .slice(0, -2) + `,\n  "petPrograms": {\n${programsJson}\n  }\n}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync(dest, 'utf8').replace(/\r\n/g, '\n') !== output) throw Error('动作窗口证据变化，请重新复核');
} else writeFileSync(dest, output, 'utf8');
console.log(`动作窗口 ${Object.keys(rows).length} 组；冲突 ${conflicts.size} 组；候选接触轨道 ${Object.keys(contacts).length} 套`);
