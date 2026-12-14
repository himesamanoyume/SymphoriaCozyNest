// 四个普攻子动作各有三组独立的强化形态。播放器编号不是全局序号；按子动作顺序、
// 再按本地 formIndex 排列是全中估算，不把同帧的不同形态当成一次施放。
export function rubyWindows(groups, level, local, framesOf) {
  const sequence = [];
  for (let owner = 10300201; owner <= 10300204; owner++) {
    const matches = groups.filter(g => g.s === String(owner) && [103002139, 103002140].includes(g.el));
    const forms = new Map();
    for (const g of matches) {
      const entry = local.overrides[`${owner}:${level}:${g.el}`], config = local.elements[g.el];
      if (!entry || config?.unresolved || config?.formulas[1] !== 2 || g.y !== 2 || g.e !== 1 || g.b !== 'ATK'
        || config.type !== g.y || config.element !== g.e || entry.params[21] !== 1500 || Math.round(g.r * 100) !== entry.params[1]) {
        throw Error(`红宝石强化普攻公式不符 ${owner}/${g.el}@${level}`);
      }
      const frames = framesOf(g);
      for (const [i, [frame, form, player, channel]] of frames.entries()) {
        const [, width, hitFrame, count] = g.w[i];
        const track = forms.get(form) ?? { element: g.el, player, frames: [] };
        if (track.element !== g.el || track.player !== player || channel !== 0 || frame <= (track.frames.at(-1) ?? -1)
          || width !== (track.frames.length ? 1 : 2) || hitFrame !== null || (count !== null && count !== 1)) {
          throw Error(`红宝石强化普攻接触窗变化 ${owner}/${form}@${level}`);
        }
        track.frames.push(frame);
        forms.set(form, track);
      }
    }
    if (forms.size !== 3) throw Error(`红宝石强化普攻形态缺失 ${owner}@${level}`);
    for (const [form, track] of [...forms].sort(([a], [b]) => a - b)) {
      const stage = sequence.length + 1;
      const player = owner === 10300203 ? stage : (stage - 1) % 3 + 1;
      if (form !== (stage - 1) % 3 + Number(owner !== 10300204) || Number(track.player) !== player
        || track.element !== (stage === 12 ? 103002140 : 103002139) || track.frames.length !== (stage <= 6 ? 3 : 4)) {
        throw Error(`红宝石强化普攻第${stage}段变化 ${owner}@${level}`);
      }
      sequence.push({ owner: String(owner), form, ...track });
    }
  }
  return sequence;
}
