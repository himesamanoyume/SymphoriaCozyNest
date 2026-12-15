// 将正文适配限制在导入端。运行时按技能 ID 读取一次施放的直伤、条件段和收支，
// 原生命中轨道只替换对应正文组，绝不把合计倍率和原生组一起计伤。
const projectiles = {
  '50005401': [6], '50005504': [6], '50005601': [9, 9], '50005801': [7],
  '50006701': [6, 1], '50006801': [8, 1], '50011701': [3, 1], '50011801': [6, 1],
  '50007903': [4], '50008003': [4], '50008102': [7], '50009101': [3], '50016801': [3, 1],
  '50013801': [3], '50013901': [6], '50014001': [12], '50022001': [10, 1, 1],
  '50024901': [1, 5], '50051601': [8], '50051701': [8, 1], '50051801': [15, 1],
  '50035401': [3], '50035601': [27, 1, 1], '50081601': [1, 2, 1],
  '50054401': [6], '50060901': [1], '50061001': [3], '50061101': [9], '50075301': [6, 1],
  '50087101': [1, 13, 1], '50089701': [2, 1],
};

function periodicHits(line) {
  const interval = /每(?:隔)?([\d.]+)?秒/.exec(line);
  if (!interval) return 1;
  const limit = /最多(\d+)次/.exec(line);
  if (limit) return Number(limit[1]);
  const duration = /持续([\d.]+)秒/.exec(line);
  if (!duration || Number(interval[1]) === 0) return 0;
  const shots = /放出(\d+)枚[^，]+，攻击同一敌方，每枚/.exec(line);
  return Math.floor(Number(duration[1]) / Number(interval[1] ?? 1)) * Number(shots?.[1] ?? 1);
}

function stages(id, text) {
  const parts = [], extra = {};
  for (const [line, sentence] of text.split(/[。；\n]/).entries()) {
    if (/若已获得「缘聚」/.test(sentence)) {
      extra.fate = { ratio: Number(/([\d.]+)%攻击力/.exec(sentence)?.[1]), hits: id === '50060901' ? 2 : 3 };
      continue;
    }
    if (sentence.includes('「糖葫芦」：')) extra.follow = Number(/([\d.]+)%攻击力/.exec(sentence)?.[1]);
    if (/^\s*「[^」]+」[：:]/.test(sentence)) continue;
    if (/当自身处于「高热」状态时.*替换为/.test(sentence)) {
      extra.hot = Number(/([\d.]+)%攻击力/.exec(sentence)?.[1]);
      continue;
    }
    const [direct, counter] = sentence.split('且敌方接触护盾时');
    if (counter) extra.counter = Number(/([\d.]+)%攻击力/.exec(counter)?.[1]);
    const lost = /已损失生命值([\d.]+)%.*?不超过(?:自身)?攻击力的([\d.]+)%/.exec(direct);
    if (lost) extra.execute = { percent: Number(lost[1]), cap: Number(lost[2]), combined: direct.includes('伤害合计') };
    const ticks = periodicHits(direct);
    for (const m of direct.matchAll(/(?:(\d+)次\s*)?(\d+(?:\.\d+)?)\s*%\s*(?:自身)?(攻击力|防御力|生命值上限)的?(?:大范围|范围|直线)?([火风地木冰水雷光暗无])属性伤害/g)) {
      const ratio = Number(m[2]), element = m[4];
      if (!ticks) {
        if (id !== '50081401') throw Error(`周期特技缺少计数策略 ${id}`);
        extra.rolling = { ratio, interval: Number(/每([\d.]+)秒/.exec(direct)?.[1]) };
        continue;
      }
      const basis = m[3] === '攻击力' ? 'ATK' : m[3] === '防御力' ? 'DEF' : 'MAXHP';
      parts.push({ line, basis, ratio, hits: Number(m[1] ?? 1) * ticks * (projectiles[id]?.[parts.length] ?? 1), element });
    }
  }
  if (projectiles[id] && projectiles[id].length !== parts.length) throw Error(`特技弹数与正文组不一致 ${id}`);
  if (JSON.stringify(extra).includes('null')) throw Error(`特技条件参数不完整 ${id}`);
  return { parts, ...extra };
}

function cost(mark) {
  if (!mark) return;
  const { element, count, sentence } = mark;
  if (mark.action === '获得') return { gain: { [element]: count } };
  const critical = /暴击伤害提高([\d.]+)%/.exec(sentence);
  const kind = critical ? 'critical' : sentence.includes('造成1次超限伤害') ? 'overload'
    : sentence.includes('束缚') ? 'bind' : sentence.includes('触电') ? 'shock' : undefined;
  if (!kind || count !== 1) throw Error(`特技费用缺少动作 ${mark.skillId}`);
  return { spend: { element, count, kind, ...(critical ? { criticalBonus: Math.round(Number(critical[1]) * 100) } : {}) } };
}

export function compilePetPrograms(pets, builds, tracks) {
  const result = {};
  for (const [owner, pet] of Object.entries(pets)) {
    const [skill, duplicate] = pet.skills.filter(s => s.category === '特技');
    if (!skill || duplicate) throw Error(`特技来源不唯一 ${owner}`);
    const { id } = skill, levels = skill.descriptions[0], level = levels.length;
    const marks = builds.pets[owner].marks.filter(m => m.skillId === id && m.levels.includes(level));
    if (marks.length > 1) throw Error(`特技多重费用未映射 ${id}`);
    const record = { level, ...stages(id, levels[level - 1]), ...cost(marks[0]) };
    const track = tracks[id];
    if (track && (track.level !== level || track.sequence.some(({ stage, element }) => record.parts[stage]?.element !== element
      || record.parts[stage].basis !== 'ATK'))) throw Error(`奇波特技正文轨道错位 ${id}`);
    if (result[id] && JSON.stringify(record) !== JSON.stringify(result[id])) throw Error(`同特技不同物种冲突 ${id}`);
    result[id] = record;
  }
  return result;
}
