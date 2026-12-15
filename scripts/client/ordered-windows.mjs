// 仅当同一子动作、形态、播放器和通道上的各组窗口互不穿插时，才可直接重排整组。
// 这里列出审核范围和动作身份，顺序取同级命中帧，不能用元素号、标签里的 hit 编号或倍率排序。
const tracks = {
  '10100821:1': ['10100825', '极限反击', 306, 3, 0, '0'],
  '10700321:1': ['10700325', '极限反击', 306, 6, 0, '10700325'],
  '10800112:0': ['10800112', '星鸣技', 302, 1, 0, '10800112'],
  '11200121:2': ['11200149', '完美招架', 305, 7, 1, '3'],
};

// 仅限同一施放中两组互相穿插的本体直击。其他动作、同帧多轨和无命中帧的接触窗不在此处推断。
const pairs = {
  '10100713:0': ['10100713', 303, 1, '10100713', 2, [101007121, 101007127]],
  '10200101:0': ['10200105', 300, 2, '10200105', 101, [102001028, 102001103]],
  '10700301:0': ['10700302', 300, 6, '10700302', 2, [107003008, 107003010]],
  '10900113:0': ['10900113', 303, 7, '10900113', 2, [109001133, 109001173]],
  '11100101:0': ['11100102', 300, 2, '0', 2, [111001006, 111001008]],
  '11200101:0': ['11200104', 300, 7, '10900204', 2, [112001026, 112001029]],
};

export function interleavedWindows(wiki, forms, local) {
  const result = {};
  for (const [key, [owner, tag, element, player, formula, elements]] of Object.entries(pairs)) {
    const skill = key.split(':')[0], hero = skill.slice(0, 6);
    for (const [level, entry] of Object.entries(wiki.heroes[hero].skills[skill].levels)) {
      const sequence = elements.map(el => {
        const matches = entry.groups.filter(g => g.s === owner && g.el === el);
        const g = matches[0], row = local.overrides[`${owner}:${level}:${el}`], cfg = local.elements[el];
        const track = forms.tracks[`${skill}:${owner}:${el}`];
        if (matches.length !== 1 || !cfg || cfg.unresolved || cfg.formulas[1] !== formula || !cfg.tags.includes(tag)
          || cfg.element !== element || g.e !== element || g.b !== 'ATK' || cfg.type !== 1 || g.y !== 1
          || !row || row.params[1] !== Math.round(g.r * 100) || g.st !== 'confirmed' || !g.h || g.h !== g.w.length
          || !track || !(track.levels & (1 << level)) || track.frames.length !== g.h) throw Error(`交错组来源变化 ${key}/${el}@${level}`);
        const frames = g.w.map(([start, width, hit, count], i) => {
          const [frame, variant, actor, channel] = track.frames[i];
          if (!Number.isInteger(start) || start < 0 || start !== hit || width !== 1 || count !== 1 || frame !== start
            || variant !== 0 || actor !== player || channel !== 0) throw Error(`交错组轨道变化 ${key}/${el}@${level}`);
          return start;
        }).sort((a, b) => a - b);
        return [el, ...frames];
      });
      const frames = sequence.flatMap(([, ...hits]) => hits);
      if (new Set(frames).size !== frames.length || sequence[0][1] >= sequence[1][1] || sequence[0].at(-1) <= sequence[1][1]) {
        throw Error(`交错组同帧或顺序变化 ${key}@${level}`);
      }
      const item = result[key] ??= { owner, sequence, levels: 0 };
      if (JSON.stringify(item.sequence) !== JSON.stringify(sequence)) throw Error(`交错组跨级冲突 ${key}@${level}`);
      item.levels |= 1 << Number(level);
    }
    if (result[key]?.levels !== 0x1ffe) throw Error(`交错组缺级 ${key}`);
  }
  return result;
}

export function orderedWindows(wiki, forms, local, descriptions) {
  const result = {};
  for (const [key, [owner, label, tag, element, form, player]] of Object.entries(tracks)) {
    const id = key.split(':')[0], hero = id.slice(0, 6);
    const levels = descriptions[hero].skills.find(s => s.id === id).levels;
    for (const { level, description } of levels) {
      const groups = wiki.heroes[hero].skills[id].levels[level].groups.filter(g => g.s === owner && g.r && g.w.length);
      const prefix = `${key} Lv${level}`;
      let total = 0;
      const sequence = groups.map(g => {
        const cfg = local.elements[g.el], row = local.overrides[`${owner}:${level}:${g.el}`];
        const track = forms.tracks[`${id}:${owner}:${g.el}`];
        if (!cfg || cfg.unresolved || cfg.formulas[1] !== 2 || !cfg.tags.includes(tag) || g.b !== 'ATK'
          || cfg.element !== element || g.e !== element || cfg.type !== 1 || g.y !== 1 || row?.params[1] !== Math.round(g.r * 100)
          || g.st !== 'confirmed' || g.h !== g.w.length || !track || !(track.levels & (1 << level)) || track.frames.length !== g.h) {
          throw Error(`命中组来源变化 ${prefix}/${g.el}`);
        }
        const frames = g.w.map(([start, width, hit, count], i) => {
          const [frame, variant, actor, channel] = track.frames[i];
          if (!Number.isInteger(start) || start < 0 || start !== hit || width !== 1 || count !== 1
            || start !== frame || variant !== form || actor !== player || channel !== 0) throw Error(`命中组轨道变化 ${prefix}/${g.el}`);
          return start;
        }).sort((a, b) => a - b);
        total += row.params[1] * frames.length;
        return [g.el, ...frames];
      }).sort((a, b) => a[1] - b[1]);
      const frames = sequence.flatMap(([, ...hits]) => hits);
      if (sequence.length < 2 || new Set(sequence.map(([el]) => el)).size !== sequence.length
        || frames.some((frame, i) => i && frame <= frames[i - 1])) throw Error(`命中组缺失、重复或交错 ${prefix}`);
      const text = description.split(`【${label}】`)[1]?.split('【')[0] ?? '';
      const ratio = Number(/造成([\d.]+)%攻击力/.exec(text)?.[1]);
      if (!ratio || Math.abs(ratio * 100 - total) > 50) throw Error(`命中组合计变化 ${prefix}`);
      const item = result[key] ??= { owner, sequence, levels: 0 };
      if ((item.levels & (1 << level)) || JSON.stringify(item.sequence) !== JSON.stringify(sequence)) throw Error(`命中组跨级冲突 ${prefix}`);
      item.levels |= 1 << level;
    }
    if (result[key]?.levels !== 0x1ffe) throw Error(`命中组缺级 ${key}`);
  }
  return result;
}
