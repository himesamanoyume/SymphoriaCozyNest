// 白名单按特技身份选轨。只使用形态0同一播放器的完整有序窗口；倍率只校验，不参与选择。
const direct = [50002001, 50002102, 50002201, 50002304, 50002404, 50004002, 50004102, 50004202,
  50006601, 50011001, 50011101, 50013001, 50013101, 50015602, 50018101, 50018602, 50018702,
  50020601, 50021401, 50021501, 50024401, 50024501, 50024601, 50025401, 50025501, 50025601,
  50026102, 50026202, 50026302, 50057601, 50009801, 50021601];
// 只有同帧行为键互异且逐级总倍率一致的三套允许同帧多次接触。
const concurrent = new Map([[50009801, [19, 19, 19]], [50021601, [32, 37, 37, 42, 42, 47, 47]], [50075503, [16, 16, 16, 16]]]);
// 这些技能只有接触窗。按全中估算，每个窗口至多一次。各段分别对齐正文，禁止跨段拼凑。
const contacts = {
  // 夜猫鸮前两次下砸各两次接触，第3次为一次落地和三次追加，前两次的正文已是合计。
  50032101: [5, 5], 50035501: [4, 4], 50036001: [6, 4], 50049001: [4], 50059903: [10], 50060003: [3, 9],
  50060103: [3, 10], 50081301: [6, 4], 50013501: [4], 50024701: [7], 50075503: [4],
};
// 火环写「3次X%」，但全部五级的 X 都等于客户端单击的3倍；三枚同形态轨道各按一次。
const rings = new Set([50000502, 50000602, 50000702]);
const charges = new Set([50005102, 50005202, 50005302]);
const elements = '无火风地木冰水雷光暗';

export function compilePetWindows(source, pets, local, version) {
  const catalog = new Map(Object.values(pets).flatMap(p => p.skills.filter(s => s.category === '特技').map(s => [s.id, s])));
  if (source.wiki !== version || Object.keys(source.skills).length !== catalog.size) throw Error('奇波特技证据版本或数量不符');
  const result = {};
  let matched = 0, missing = 0;
  for (const [id, skill] of catalog) {
    const levels = source.skills[id];
    if (!levels || Object.keys(levels).length !== skill.descriptions[0].length) throw Error(`奇波特技证据缺级 ${id}`);
    for (const [lv, groups] of Object.entries(levels)) for (const g of groups) {
      if (g.type === 5) continue;
      const row = local[g.owner]?.[lv]?.find(([el]) => el === g.el);
      if (!row && !g.rows.length) { missing++; continue; }
      if (!row || !g.rows.length || g.level !== +lv || g.ratio !== row[1]) throw Error(`奇波同级元素冲突 ${id}/${lv}/${g.el}`);
      matched++;
    }
  }
  for (const skill of [...direct, ...Object.keys(contacts).map(Number), ...rings, ...charges]) {
    const id = String(skill), descriptions = catalog.get(id)?.descriptions[0];
    if (!descriptions?.length) throw Error(`奇波特技已变更 ${id}`);
    let order;
    for (const [i, text] of descriptions.entries()) {
      const level = i + 1, key = `${id}@${level}`, groups = source.skills[id][level];
      const windows = groups.filter(g => g.type !== 5).flatMap(g => g.frames.flatMap((w, i) => w[0] === 0 ? [{ g, w, behavior: g.behaviors?.[i] }] : []));
      windows.sort((a, b) => a.w[3] - b.w[3]);
      const parallel = concurrent.get(skill);
      if (parallel && (windows.length !== parallel.length || new Set(windows.map(w => w.behavior)).size !== windows.length
        || windows.some(({ w, behavior }, i) => w[3] !== parallel[i] || !/^-?\d+$/.test(behavior)))) throw Error(`同帧行为冲突 ${key}`);
      if (skill === 50075503 && !text.includes('每次对敌方造成伤害时，自身攻击力提高1.8%，至多可叠加20层')) throw Error(`光柱增幅变化 ${key}`);
      const numbers = [...text.split(/「[^」]+」[：:]/)[0].matchAll(/([\d.]+)%(?:自身)?攻击力的(?:范围)?([无火风地木冰水雷光暗])属性伤害/g)];
      const stages = contacts[skill] ?? [windows.length];
      if (windows.length < 2 || numbers.length !== stages.length || stages.reduce((n, h) => n + h, 0) !== windows.length
        || new Set(windows.map(({ w }) => w[1])).size !== 1) throw Error(`奇波动作分组变化 ${key}`);
      if (rings.has(skill) && (!text.includes('造成3次') || windows.length !== 3)) throw Error(`火环次数变化 ${key}`);
      if (charges.has(skill) && (!text.includes('造成四次') || windows.length !== 4)) throw Error(`撞击次数变化 ${key}`);
      const sequence = [];
      let at = 0, previous = -1;
      for (const [stage, count] of stages.entries()) {
        const [, ratio, element] = numbers[stage];
        let sum = 0;
        for (const { g, w: [, , channel, frame, width, hits] } of windows.slice(at, at + count)) {
          const row = local[id]?.[level]?.find(([el]) => el === g.el);
          if (!row || g.owner !== id || g.level !== level || g.ratio !== row[1] || !g.rows.length || g.basis !== 'ATK'
            || g.formulas[1] !== 2 || ![1, 2].includes(g.type) || elements[g.element] !== element || channel !== 0
            || !Number.isInteger(frame) || frame < 0 || (!parallel && frame <= previous) || !(width > 0) || (hits !== 1 && !(hits == null && !direct.includes(skill)))) {
            throw Error(`奇波命中轨道不符 ${key}/${g.el}@${frame}`);
          }
          previous = frame;
          sum += Math.round(row[1] * 100);
          const last = sequence.at(-1);
          if (last && last.el === g.el && last.stage === stage) last.hits++;
          else sequence.push({ stage, el: g.el, hits: 1, ratio: row[1], element });
        }
        if (sum !== Math.round(Number(ratio) * 100) * (charges.has(skill) ? 4 : 1)) throw Error(`奇波正文与第${stage + 1}段不符 ${key}`);
        at += count;
      }
      const signature = JSON.stringify(windows.map(({ g, w, behavior }) => [g.el, ...w, behavior]));
      if (order && signature !== order) throw Error(`奇波跨级轨道变化 ${key}`);
      order = signature;
      if (level === descriptions.length) result[id] = { level, evidence: direct.includes(skill) ? 'windows' : 'contacts', sequence };
    }
  }
  console.log(`奇波特技 ${catalog.size} 种，同级元素吻合 ${matched} 行，无客户端同级行 ${missing}，完整轨道 ${Object.keys(result).length} 套`);
  return result;
}
