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
    const ratio = Number(pattern.exec(descriptions.get(id) ?? '')?.[1]);
    if (!cfg || cfg.el !== el || cfg.formula !== formula || !(ratio > 0) || cfg.amount !== Math.round(ratio * 100)
      || !local[id]?.[1]?.some(([key, value]) => key === el && value === ratio)) throw Error(`独立治疗公式、等级或受益者变化 ${id}/${el}`);
    result[id] = { el, formula, ratio, target, trigger, row: cfg.row };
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
  50039901: [[500399001, 5, '范围', 2]], 50053701: [[500537002, 15, '范围', 0.5, 'estimate']],
  50075401: [[500754001, 1, '范围', 0, 'shield', 'DEF']],
};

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
        if (interval && (!text.includes(`${interval * ticks}秒`) || !(text.includes(`每${interval}秒`) || text.includes(`每隔${interval}秒`) || (interval === 1 && text.includes('每秒'))))) {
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
      if (level === descriptions.length) result[id] = rows;
    }
  }
  console.log(`奇波友方恢复与护盾 ${Object.keys(result).length} 种，治疗同级公式 ${matched} 行，其中有独立帧窗 ${framed} 行`);
  return result;
}
