// 六段正文、五个子技能。第二个子技能下形态0与形态1用不同元素和播放器，后者有独立的「普攻2.5」末击。
// 仅把这两段依次施放作为候选假设；播放器66的形态2复用同组三个元素，不再和形态1相加。
const track = [
  [10900201, 0, '10900200', [109002002, 109002221]],
  [10900202, 0, '0', [109002342, 109002343]],
  [10900202, 1, '3', [109002007, 109002329, 109002099]],
  [10900203, 0, '10900203', [109002100, 109002179]],
  [10900204, 0, '10900204', [109002021, 109002102]],
  [10900205, 0, '10900205', [109002029, 109002344, 109002326]],
];
export function summerWindows(groups, level, local, framesOf, text) {
  const sequence = [];
  let total = 0;
  for (const [i, [owner, form, player, ids]] of track.entries()) {
    let last = -1;
    for (const el of ids) {
      const matches = groups.filter(g => g.s === String(owner) && g.el === el);
      const g = matches[0], cfg = local.elements[el], row = local.overrides[`${owner}:${level}:${el}`];
      if (matches.length !== 1 || !row || cfg?.unresolved || cfg?.formulas[1] !== 2 || !cfg.tags.includes(300)
        || g.b !== 'ATK' || g.e !== 6 || cfg.element !== g.e || g.y !== 1 || cfg.type !== g.y || Math.round(g.r * 100) !== row.params[1]
        || !g.n.startsWith(`普攻${owner % 100}`) || (el === 109002099 && !g.n.includes('普攻2.5 hit3'))) {
        throw Error(`夏儿普攻归属或公式变化 ${owner}/${el}@${level}`);
      }
      const frames = framesOf(g), selected = [];
      for (const [j, [frame, variant, key, channel]] of frames.entries()) {
        if (variant !== form && form === 1 && variant === 2 && key === '66') continue;
        const [start, width, contact, count] = g.w[j];
        if (variant !== form || player !== key || frame !== start || start <= last || width !== 1
          || channel !== Number(el === 109002179 || el === 109002344)
          || !(channel ? contact === null && count === null : contact === start && count === 1)) {
          throw Error(`夏儿普攻形态或接触窗变化 ${owner}/${el}@${level}`);
        }
        last = start;
        selected.push(frame);
      }
      if (!selected.length) throw Error(`夏儿普攻缺少第${i + 1}段窗口 ${el}@${level}`);
      total += selected.length * row.params[1];
      sequence.push([el, selected.length, owner, i + 1]);
    }
  }
  const expected = Number(/至多六段多段攻击，对敌方造成至多([\d.]+)%攻击力的水属性伤害/.exec(text)?.[1]);
  if (!expected || Math.abs(total - expected * 100) > 50 || !text.includes('普攻第六段使自身获得「勇毅」效果')
    || !text.includes('命中敌方后，可获得1枚水印记') || !groups.some(g => g.s === '10900205' && g.el === 852 && g.e === 6)) {
    throw Error(`夏儿普攻正文或水属性归属变化 Lv${level}`);
  }
  return sequence;
}
