// 独立治疗元素。108 = target.MAXHP[0] × A，104 = self.MAXHP[0] × A；2 取来源攻击力。
// 只采用同级参数覆盖，不用元素名称里的旧百分比。时点与目标仍要核对正文。
export const passiveHeals = {
  5101219: [510121903, 108, 'self', 'after', /施放奇波特技后，恢复自身([\d.]+)%生命值上限/],
  5101403: [510140302, 2, 'party', 'after', /自身施放奇波特技后，友方全体恢复([\d.]+)%自身攻击力/],
  5101405: [510140503, 108, 'pair', 'cast', /施放奇波特技时，自身与搭档恢复([\d.]+)%生命值上限/],
  520184: [520184008, 104, 'partner', 'defeated', /搭档被击败时重整状态，并恢复([\d.]+)%本奇波基础生命值上限/],
  533803: [533803002, 108, 'pair', 'interval', /每8秒恢复自身与搭档各自生命值上限([\d.]+)%/],
};
for (let i = 0; i < 3; i++) {
  passiveHeals[532089 + i] = [532089002 + i * 1000, 108, 'party', 'lowHp', /自身生命值低于50%时，友方全体恢复([\d.]+)%生命值上限/];
  passiveHeals[532101 + i] = [532101002 + i * 1000, 108, 'party', 'cast', /自身施放奇波特技时，恢复友方全体各自生命值上限([\d.]+)%/];
}

export function compilePassiveHeals(configs, builds, local) {
  const descriptions = new Map(Object.values(builds.pets).flatMap(p => p.traits.map(t => [t.id, t.body])));
  for (const f of builds.factors) if (!f.unresolved) descriptions.set(f.id, f.description);
  const result = {};
  for (const [id, [el, formula, target, trigger, pattern]] of Object.entries(passiveHeals)) {
    const cfg = configs?.[id];
    const text = descriptions.get(id) ?? '';
    const ratio = Number(pattern.exec(text)?.[1]);
    if (['lowHp', 'defeated'].includes(trigger) && !/每场战斗(?:仅可|至多可)触发1次/.test(text)) throw Error(`独立治疗次数限制变化 ${id}/${el}`);
    if (!cfg || cfg.el !== el || cfg.formula !== formula || !(ratio > 0) || cfg.amount !== Math.round(ratio * 100)
      || !local[id]?.[1]?.some(([key, value]) => key === el && value === ratio)) throw Error(`独立治疗公式、等级或受益者变化 ${id}/${el}`);
    result[id] = { el, formula, ratio, target, trigger, row: cfg.row };
  }
  return result;
}

// 自疗与友方治疗分账。500575004 正文只列一次，存在两个治疗窗，不能直接断言两次均生效。
const selfPlans = {
  50000404: [500004025, 'MAXHP', 104, [], /同时10秒内每2秒恢复自身生命上限([\d.]+)%的生命值/],
  50036001: [500360329, 'ATK', 101, [0], /并恢复自身([\d.]+)%攻击力的生命/],
  50057401: [500574011, 'ATK', 2, [60], /并恢复([\d.]+)%自身攻击力的生命值/],
  50057501: [500575004, 'ATK', 2, [70, 140], /并恢复([\d.]+)%自身攻击力的生命值/],
};
export function compileSelfRecovery(source, pets, local) {
  const result = {};
  for (const [id, [el, basis, formula, expected, pattern]] of Object.entries(selfPlans)) {
    const texts = pets[id.slice(0, 6)].skills.find(s => s.id === id && s.category === '特技')?.descriptions[0];
    if (texts?.length !== 5) throw Error(`奇波自疗档位变化 ${id}`);
    for (const [i, text] of texts.entries()) {
      const level = i + 1, ratio = Number(pattern.exec(text)?.[1]);
      const groups = source.skills[id][level].filter(g => g.el === el);
      const group = groups[0];
      if (groups.length !== 1 || group.type !== 5 || group.basis !== basis || group.owner !== id || group.level !== level
        || group.formulas[1] !== formula || group.rows.length !== 1 || !(ratio > 0) || group.ratio !== ratio
        || local[id]?.[level]?.find(([key]) => key === el)?.[1] !== ratio) throw Error(`奇波自疗来源变化 ${id}@${level}/${el}`);
      const frames = [...new Set(group.frames.filter(f => f[3] !== null).map(f => f[3]))];
      if (group.frames.some(f => f[0] !== 0 || f[1] !== id || (f[3] !== null && f[4] !== 1))
        || JSON.stringify(frames) !== JSON.stringify(expected)) throw Error(`奇波自疗帧窗变化 ${id}@${level}/${el}`);
      if (level === texts.length) result[id] = { el, basis, formula, ratio, frames, row: Number(group.rows[0]),
        ticks: id === '50000404' ? 5 : 1, interval: id === '50000404' ? 2 : 0 };
    }
  }
  return result;
}

// 只编译能确定来源和受益者的友方治疗、护盾。受击、自疗、触碰和拾取不会自动入账。
const plans = {
  50000202: [[500002002]], 50000302: [[500003002]], 50000404: [[500004023]],
  50004604: [[500046008, 5, '范围', 2]], 50004705: [[500047006, 5, '范围', 2]],
  50004805: [[500048003, 5, '范围', 2], [500048019, 1, '范围', 0, 'shield']],
  50009305: [[500093006, 5, '全队', 1, 'heal', 'ATK']],
  50035701: [[500357002, 1, '范围']], 50035801: [[500358004, 3, '范围']],
  50036401: [[500364016]],
  50036503: [[500365003, 1, '全队', 0, 'shield'], [500365001, 4, '全队', 1], [500365002]],
  50036603: [[500366003, 1, '全队', 0, 'shield'], [500366001, 4, '全队', 1], [500366002]],
  50036703: [[500367006, 1, '全队', 0, 'shield'], [500367001, 4, '全队', 1], [500367002]],
  50036801: [[500368007, 2]], 50036901: [[500369007, 7, '全队', 1]],
  50037001: [[500370017, 5, '全队', 1], [500370018]], 50037101: [[500371015]],
  50039901: [[500399001, 5, '范围', 2]], 50053701: [[500537002, 16, '范围', 0.5, 'estimate']],
  50075401: [[500754001, 1, '范围', 0, 'shield', 'DEF']],
};

// 只展示满足额外条件后一次可获得的数值，不能默认把掉落物全部分给主控。
const conditional = {
  50003503: [[500035032, '受击自疗', /10秒内每次受到伤害后为自身恢复生命值，恢复量为([\d.]+)%自身生命值上限，恢复效果每0\.5秒可触发1次/]],
  50041901: [[500419001, '拾取麦种', /发射1粒麦种，为拾取麦种的友方恢复([\d.]+)%能量，并恢复等同于本奇波生命值上限([\d.]+)%/, 500419000]],
  50042001: [[500420001, '拾取麦种', /发射3粒麦种，为拾取麦种的友方恢复([\d.]+)%能量，并恢复等同于本奇波生命值上限([\d.]+)%/, 500420000]],
  50042101: [[500421001, '拾取未成熟麦种', /发射5粒未成熟麦种，为拾取未成熟麦种的友方恢复([\d.]+)%能量，并恢复等同于本奇波生命值上限([\d.]+)%/, 500421000],
    [500421003, '拾取成熟麦种', /5秒后麦种成熟，为拾取成熟麦种的友方恢复([\d.]+)%能量，并恢复等同于本奇波生命值上限([\d.]+)%/, 500421002]],
  50060502: [[null, '附近友方', /附近友方单位生命值，最多3次，每次恢复本奇波生命值上限的([\d.]+)%/, null, 3]],
  50060602: [[500606011, '搭档触碰医疗包', /搭档可触碰并自动使用医疗包，并每秒恢复生命值，持续5秒，恢复量为本奇波生命值上限的([\d.]+)%/, null, 5]],
};
const songs = { 50036801: 500368000, 50036901: 500369000, 50037001: 500370000 };

// 能量配置为无名元素，按正文百分数与同级数值交叉核对，仅提供理论比例，不能换算为星决点数。
function energy(local, id, level, el, percent) {
  const raw = local[id]?.[level]?.find(([element]) => element === el)?.[1];
  if (!(percent > 0) || raw !== Math.round(percent * 100)) throw Error(`奇波能量比例变化 ${id}@${level}/${el}`);
  return { energyElement: el, energyPercent: percent };
}

export function compileConditionalRecovery(source, pets, local) {
  const result = {};
  let matched = 0;
  for (const [id, entries] of Object.entries(conditional)) {
    const levels = pets[id.slice(0, 6)].skills.find(s => s.id === id && s.category === '特技')?.descriptions[0];
    if (!levels?.length) throw Error(`缺少奇波条件治疗技能 ${id}`);
    for (const [i, text] of levels.entries()) {
      const level = i + 1;
      result[id] = entries.map(([el, trigger, pattern, energyEl, ticks = 1]) => {
        const match = pattern.exec(text);
        const ratio = Number(match?.[energyEl ? 2 : 1]);
        if (!(ratio > 0)) throw Error(`奇波条件治疗正文变化 ${id}@${level}`);
        if (!el) return { trigger, ratio, ticks, estimate: true };
        const group = source.skills[id][level].find(g => g.el === el && g.type === 5);
        if (!group || !group.rows.length || group.owner !== id || group.level !== level || group.basis !== 'MAXHP'
          || group.ratio !== ratio || group.formulas[1] !== 104 || local[id]?.[level]?.find(([key]) => key === el)?.[1] !== ratio) {
          throw Error(`奇波条件治疗来源变化 ${id}@${level}/${el}`);
        }
        matched++;
        const bonus = energyEl ? energy(local, id, level, energyEl, Number(match[1])) : {};
        return { el, trigger, ratio, ticks, formula: 104, ...bonus };
      });
    }
  }
  console.log(`奇波条件治疗 ${Object.keys(result).length} 种，公式与等级核对 ${matched} 行，未预付受击、触碰或拾取。`);
  return result;
}

export function compilePetRecovery(source, pets, local) {
  const result = {};
  let matched = 0, framed = 0;
  for (const [id, entries] of Object.entries(plans)) {
    const descriptions = pets[id.slice(0, 6)].skills.find(s => s.id === id && s.category === '特技')?.descriptions[0];
    if (!descriptions?.length) throw Error(`缺少奇波治疗技能 ${id}`);
    for (const [i, text] of descriptions.entries()) {
      const level = i + 1;
      const rows = entries.map(([el, ticks = 1, target = '全队', interval = 0, kind = 'heal', basis = 'MAXHP']) => {
        const key = `${id}@${level}/${el}`;
        const ratio = local[id]?.[level]?.find(([element]) => element === el)?.[1];
        const amounts = [...text.matchAll(/([\d.]+)%/g)].map(m => Number(m[1]));
        if (!(ratio > 0) || !amounts.includes(ratio) || !text.includes(kind === 'shield' ? '护盾' : '恢复')) throw Error(`奇波恢复正文变化 ${key}`);
        const periods=ticks-Number(el===500537002); // 首检在第零秒
        if (interval && (!text.includes(`${interval * periods}秒`) || !(text.includes(`每${interval}秒`) || text.includes(`每隔${interval}秒`) || (interval === 1 && text.includes('每秒'))))) {
          throw Error(`奇波恢复周期变化 ${key}`);
        }
        if (kind !== 'heal') return { el, ratio, ticks, target, interval, kind, basis };
        const group = source.skills[id][level].find(g => g.el === el && g.type === 5);
        if (!group || !group.rows.length || group.owner !== id || group.level !== level || group.basis !== basis || group.ratio !== ratio
          || group.formulas[1] !== (basis === 'MAXHP' ? 104 : 101)) throw Error(`奇波治疗公式不符 ${key}`);
        const frames = [...new Set(group.frames.filter(w => w[0] === 0 && Number.isInteger(w[3])).map(w => w[3]))];
        if (frames.length && (frames.length !== ticks || frames.some((f, j) => j && f <= frames[j - 1]))) throw Error(`奇波治疗帧数不符 ${key}`);
        matched++;
        if (frames.length) framed++;
        return { el, ratio, ticks, target, interval, kind, basis, formula: group.formulas[1], frames };
      });
      if (songs[id]) {
        const percentage = Number(/风属性友方恢复([\d.]+)%能量/.exec(text)?.[1]);
        const times = Number(/演奏(\d+)(?:次|秒)乐曲/.exec(text)?.[1]);
        if (times !== rows[0].ticks) throw Error(`奇波演奏次数变化 ${id}@${level}`);
        Object.assign(rows[0], energy(local, id, level, songs[id], percentage));
      }
      if (level === descriptions.length) result[id] = rows;
    }
  }
  console.log(`奇波友方恢复与护盾 ${Object.keys(result).length} 种，治疗同级公式 ${matched} 行，其中有独立帧窗 ${framed} 行`);
  return result;
}
