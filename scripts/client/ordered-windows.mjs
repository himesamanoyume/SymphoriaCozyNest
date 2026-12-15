// 仅当同一子动作、形态、播放器和通道上的各组窗口互不穿插时，才可直接重排整组。
// 这里列出审核范围和动作身份，顺序取同级命中帧，不能用元素号、标签里的 hit 编号或倍率排序。
const tracks = {
  '10100821:1': ['10100825', '极限反击', 306, 3, 0, '0'],
  '10700321:1': ['10700325', '极限反击', 306, 6, 0, '10700325'],
  '10800112:0': ['10800112', '星鸣技', 302, 1, 0, '10800112'],
  '11200121:2': ['11200149', '完美招架', 305, 7, 1, '3'],
};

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
