// 仅从已核对 PC 参数的同级正文编译。没有时间轨道时，不生成帧号和元素编号。
export function restoration(text, skill) {
  const rows = [], conditional = [];
  const add = (ratio, ticks = 1, interval = 0, basis = 'MAXHP', kind = 'estimate', energyPercent) => {
    rows.push({ ratio: Number(ratio), ticks, interval, basis, kind, target: /范围内|周围友方|领域内/.test(text) ? '范围' : '全体',
      ...(energyPercent ? { energyPercent: Number(energyPercent) } : {}) });
  };
  const result = {};
  const hp = [...text.matchAll(/(?:本奇波|自身)生命值?上限的?([\d.]+)%/g)].map(m => Number(m[1]));
  const rate = /每(?:隔)?([\d.]+)?秒/.exec(text), interval = rate ? Number(rate[1] ?? 1) : 0;
  const duration = Number(/持续飞舞([\d.]+)秒/.exec(text)?.[1] ?? /(?:持续|演奏)([\d.]+)秒/.exec(text)?.[1]);
  const shield = /护盾量为([\d.]+)%本奇波(生命值上限|防御力)/.exec(text);
  if (shield) add(shield[1],1,0,shield[2] === '防御力' ? 'DEF' : 'MAXHP','shield');
  const self = /恢复(?:自身)?([\d.]+)%(?:自身)?攻击力的生命/.exec(text);
  if (self) result.self = { basis: 'ATK', ratio: Number(self[1]), ticks: 1, interval: 0 };
  else if (text.includes('麦种')) {
    for (const [,trigger,energy,ratio] of text.matchAll(/(拾取(?:未成熟|成熟)?麦种)的友方恢复([\d.]+)%能量，并恢复等同于本奇波生命值上限([\d.]+)%/g)) {
      conditional.push({ trigger, ticks: 1, ratio: Number(ratio), energyPercent: Number(energy) });
    }
  } else if (text.includes('医疗包')) conditional.push({ trigger: '搭档拾取医疗包', ticks: duration / interval, ratio: hp[0] });
  else if (text.includes('恢复附近友方单位生命值')) conditional.push({ trigger: '附近友方', ticks: Number(/最多(\d+)次/.exec(text)?.[1]), ratio: hp[0], estimate: true });
  else if (text.includes('每次受到伤害后为自身恢复')) conditional.push({ trigger: '受击自疗', ticks: 1, ratio: Number(/恢复量为([\d.]+)%/.exec(text)?.[1]) });
  else if (text.includes('产生1次涟漪')) {
    add(hp[0]);
    if (hp.length > 1) result.self = { basis: 'MAXHP', ratio: hp[1], ticks: Number(/(\d+)秒内每/.exec(text)?.[1]) / interval, interval };
  } else if (text.includes('恢复量为本奇波') && text.includes('攻击力')) {
    add(/恢复量为本奇波([\d.]+)%/.exec(text)?.[1],duration / interval,interval,'ATK');
  } else if (text.includes('恢复等同于本奇波') && /本奇波[\d.]+%生命值上限/.test(text)) {
    add(/本奇波([\d.]+)%生命值上限/.exec(text)[1],Number(/施放(\d+)次治疗/.exec(text)?.[1] ?? 1));
  } else if (hp.length && text.includes('恢复')) {
    const energy = /风属性友方恢复([\d.]+)%能量/.exec(text)?.[1];
    add(hp[0], interval ? duration / interval : Number(/演奏(\d+)次/.exec(text)?.[1] ?? 1), interval, 'MAXHP', 'estimate', energy);
    if (hp.length > 1) add(hp[1],1,0,'MAXHP',text.includes('的护盾') ? 'shield' : 'estimate');
  }
  // 丰收领域在生成时就检查一次，另有 0.5 至 7.5 秒的十五次。按连续在圈内的理想间隔估算。
  if (skill==='50053701') {
    if(rows.length!==1||rows[0].interval!==0.5||rows[0].ticks!==15||rows[0].target!=='范围')throw Error('丰收领域治疗周期变化');
    rows[0].ticks++;
  }
  if (rows.length) result.recovery = rows;
  if (conditional.length) result.conditional = conditional;
  if ((text.includes('恢复') && !Object.keys(result).length) || [...rows,...conditional,...(result.self ? [result.self] : [])]
    .some(r => !(r.ratio > 0) || !(r.ticks > 0) || !Number.isInteger(r.ticks))) throw Error(`特技回复条款未解析 ${text}`);
  return result;
}

export function passiveRecovery(builds) {
  const sources = [...builds.factors, ...Object.values(builds.pets).flatMap(p => p.traits)];
  const result = {};
  for (const {id, body, description} of sources) {
    const text = body ?? description;
    if (!/恢复.*(?:生命值上限|攻击力的生命)/.test(text)) continue;
    const ratio = Number(/恢复[^%]*?(?:上限)?([\d.]+)%/.exec(text)?.[1]);
    const trigger = text.includes('每8秒') ? 'interval' : text.includes('被击败') ? 'defeated' : text.includes('低于50%') ? 'lowHp'
      : text.includes('特技后') ? 'after' : text.includes('特技时') ? 'cast' : null;
    const target = text.includes('友方全体') ? 'party' : text.includes('自身与搭档') ? 'pair' : text.includes('搭档') ? 'partner' : 'self';
    const basis = text.includes('攻击力的生命') ? 'ATK' : text.includes('基础生命') ? 'baseHP' : 'recipientHP';
    if (!trigger || !ratio) throw Error(`奇波被动治疗变化 ${id}`);
    result[id] = { ratio, trigger, target, basis };
  }
  if (Object.keys(result).length !== 11) throw Error('被动治疗条目变化');
  return result;
}
