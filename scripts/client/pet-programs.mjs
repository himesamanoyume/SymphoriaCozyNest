import { restoration } from './pet-restoration.mjs';

// 将正文适配限制在导入端。运行时按技能 ID 读取一次施放的直伤、条件段和收支。
// 区分「每支」「每次」「前两次合计」，同一句有多个倍率时只看当前段的前文。
function repetitions(prefix, text) {
  if (prefix.includes('前2次每次')) return 2;
  const per = /(\d+)([支枚颗道片团次])[^。；]*?每[击支枚颗道片团次]/.exec(prefix);
  if (per) return Number(per[1]) * (prefix.includes('三轮冰锥') ? 3 : 1);
  if (prefix.includes('引爆场上的羽毛，每支')) return Number(/(\d+)支羽毛/.exec(text)?.[1]);
  if (prefix.includes('前两次砸地都会')) return 2;
  return Number(/(\d+)道冰束/.exec(prefix)?.[1] ?? 1);
}

function periodicHits(line) {
  const interval = /每(?:隔)?([\d.]+)?秒/.exec(line);
  if (!interval) return 1;
  const limit = /最多(\d+)次/.exec(line);
  if (limit) return Number(limit[1]);
  const duration = /持续([\d.]+)秒/.exec(line);
  if (!duration || Number(interval[1]) === 0) return 0;
  return Math.floor(Number(duration[1]) / Number(interval[1] ?? 1));
}

function stages(id, text) {
  const parts = [], extra = {};
  const scales = [...text.matchAll(/([\d.]+)%，(?:本奇波|自身|赋予者)每有(\d+)(点|%)基础[^。；]*?额外(?:提高|降低)([\d.]+)%，(?:至多|上限)?不超过([\d.]+)%/g)]
    .map(([,base,per,unit,gain,cap]) => ({ base: Number(base), per: Number(per) * (unit === '%' ? 100 : 1), gain: Number(gain), cap: Number(cap) }));
  if (text.includes('每有') && scales.length !== text.split('每有').length-1) throw Error(`特技缩放未匹配 ${id}`);
  if (scales.length) extra.scales = scales;
  const nebula = /「黑暗星云」：每层使持有者受到的暗属性伤害提高([\d.]+)%/.exec(text);
  if (nebula) extra.nebula = Number(nebula[1]);
  const fire = /「燎焰」效果，暴击率提高([\d.]+)%，暴击伤害提高([\d.]+)%/.exec(text);
  if (fire) extra.fire = { 7: Math.round(Number(fire[1])*100), 8: Math.round(Number(fire[2])*100) };
  for (const [line, sentence] of text.split(/[。；\n]/).entries()) {
    if (/若已获得「缘聚」/.test(sentence)) {
      extra.fate = { ratio: Number(/([\d.]+)%攻击力/.exec(sentence)?.[1]), hits: [...sentence.matchAll(/(\d+)团/g)].reduce((n,m) => n + Number(m[1]),0) };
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
    let start = 0;
    for (const m of direct.matchAll(/(?:(\d+|四)次\s*)?(\d+(?:\.\d+)?)\s*%\s*(?:自身)?(攻击力|防御力|生命值上限)的?(?:大范围|范围|直线)?([火风地木冰水雷光暗无])属性伤害/g)) {
      const ratio = Number(m[2]), element = m[4];
      if (!ticks) {
        if (id !== '50081401') throw Error(`周期特技缺少计数策略 ${id}`);
        extra.rolling = { ratio, interval: Number(/每([\d.]+)秒/.exec(direct)?.[1]) };
        continue;
      }
      const basis = m[3] === '攻击力' ? 'ATK' : m[3] === '防御力' ? 'DEF' : 'MAXHP';
      const prefix = direct.slice(start,m.index);
      start = m.index + m[0].length;
      // 大量小炸弹没有正文总数。导入轨道另核 11+10+4 枚，巨大炸弹只计一次。
      const bombs=id==='50031302' && prefix.includes('每枚炸弹命中敌方时');
      const hits = (m[1] === '四' ? 4 : Number(m[1] ?? 1)) * ticks * (bombs?25:repetitions(prefix,text));
      if (!Number.isSafeInteger(hits) || hits < 1 || ratio <= 0) throw Error(`无效奇波伤害 ${id}/${sentence}`);
      parts.push({ line, basis, ratio, hits, element });
    }
  }
  if (JSON.stringify(extra).includes('null')) throw Error(`特技条件参数不完整 ${id}`);
  return { parts, ...extra };
}

function cost(mark) {
  if (!mark) return;
  const { element, count, sentence } = mark;
  if (mark.action === '获得' || mark.action === '添加') return { gain: { [element]: count } };
  const critical = /暴击伤害提高([\d.]+)%/.exec(sentence);
  const kind = critical ? 'critical' : sentence.includes('造成1次超限伤害') ? 'overload'
    : sentence.includes('束缚') ? 'bind' : sentence.includes('触电') ? 'shock' : undefined;
  if (!kind || count !== 1) throw Error(`特技费用缺少动作 ${mark.skillId}`);
  return { spend: { element, count, kind, ...(critical ? { criticalBonus: Math.round(Number(critical[1]) * 100) } : {}) } };
}

// 仅接入能在同一个播放器内逐档、逐阶段还原的攻击。保留旧编辑行，避免同倍率
// 分组拆开后改变旧轴的目标数、等待和支付。个别行跨越其他行，按帧合并执行。
export function bindPetHits(programs, frames, petRows, contacts={},mixedTracks=new Set()) {
  const reviewed=[50002616,50006701,50006801,50009801,50012901,50013001,50013101,50013501,50018101,50018702,50021601,50024501,
    50025501,50026202,50032101,50035401,50035501,50059903,50060003,50060103,50063901,50075503,50081401];
  for(const id of reviewed) {
    const source=petRows.get(String(id));
    const tracks=frames[id].map(([frame,el])=>({frame,row:source?.find(d=>d.el===el)})).sort((a,b)=>a.frame-b.frame);
    if(tracks.some(t=>!t.row)) throw Error(`特技伤害未关联 ${id}`);
    const levels=programs[id];
    const count=levels[0].parts.map(p=>p.hits);
    if(id===50025501) count.splice(0,1,10);
    if(id===50063901) count.splice(0,2,5,4);
    for(const [lv,level] of levels.entries()) {
      const pool=tracks.slice();
      for(const [i,part] of level.parts.entries()) {
        const hits=count[i],mixed=id===50025501||id===50063901;
        const items=Array.from({length:hits},()=>{
          const index=mixed?0:pool.findIndex(t=>t.row.ratios[lv]===part.ratio);
          const t=index>=0 && pool.splice(index,1)[0];
          if(!t || t.row.element!==part.element || part.basis!=='ATK') throw Error(`特技命中归属 ${id}/${lv+1}/${i}`);
          return [t.frame,t.row.el,t.row.ratios[lv]];
        });
        const total=items.reduce((n,t)=>n+Math.round(t[2]*100),0);
        if(total!==Math.round(part.ratio*part.hits*100)) throw Error(`特技命中合计 ${id}/${lv+1}/${i}`);
        Object.assign(part,{nativeHits:items,hits,ratio:total/100/hits,nativeElementId:items[0][1],split:true});
      }
      if(pool.length) throw Error(`遗漏攻击 ${id}`);
    }
  }
  bindDirectPrograms(programs,frames,petRows,contacts,mixedTracks,new Set(reviewed.map(String)));
}

export function bindDirectPrograms(programs,frames,petRows,contacts,mixedTracks,reviewed=new Set()) {
  for(const [id,levels] of Object.entries(programs)) {
    if(reviewed.has(id)||mixedTracks.has(id)||!frames[id]||!contacts[id])continue;
    const rows=petRows.get(id)??[];
    const hits=directPetGroups(levels,frames[id],rows,contacts[id]);
    if(!hits)continue;
    for(const [i,level] of levels.entries())for(const [j,part] of level.parts.entries()) {
      const nativeHits=hits[i][j];
      // 已有单一元素可直接读同一轨道，不改旧产物和轴键。
      if(nativeHits.every(([,el])=>part.nativeElementId===el))continue;
      Object.assign(part,{nativeHits,nativeElementId:nativeHits[0][1],split:true});
    }
  }
}

// 用完整五档向量确认元素身份。只接入直接攻击，混合弹道、多播放器、重复接触和条件组留待独立核查。
export function directPetGroups(levels,frames,rows,contacts) {
  if(levels.length!==5||!frames.length||!levels[0].parts.length||levels.some(p=>p.parts.length!==levels[0].parts.length))return;
  const tracks=frames.slice().sort((a,b)=>a[0]-b[0]);
  const expected=Object.entries(contacts).flatMap(([el,t])=>t.player===0?t.frames.map(f=>[f,+el]):[[0,0]]).sort((a,b)=>a[0]-b[0]);
  if(JSON.stringify(expected)!==JSON.stringify(tracks)||tracks.some(([frame],i)=>frame<=0||frame===tracks[i-1]?.[0]))return;
  const pool=tracks.map(([frame,el])=>({frame,row:rows.find(r=>r.el===el)}));
  if(pool.some(t=>!t.row||!t.row.direct||t.row.ratios.length!==5)||new Set(pool.map(t=>t.row.el)).size!==rows.length)return;
  const result=levels.map(()=>[]);
  for(const [j,part] of levels[0].parts.entries()) {
    if(!Number.isSafeInteger(part.hits)||part.hits<1||part.hits>pool.length)return;
    const group=pool.splice(0,part.hits);
    for(const [lv,level] of levels.entries()) {
      const p=level.parts[j];
      if(p.hits!==part.hits||p.basis!=='ATK'||p.element!==part.element||group.some(t=>t.row.element!==p.element||t.row.ratios[lv]!==p.ratio))return;
      result[lv].push(group.map(t=>[t.frame,t.row.el,t.row.ratios[lv]]));
    }
  }
  if(!pool.length)return result;
}

export function compilePetPrograms(pets, builds, split) {
  const result = {};
  for (const [owner, pet] of Object.entries(pets)) {
    const [skill, duplicate] = pet.skills.filter(s => s.category === '特技');
    if (!skill || duplicate) throw Error(`特技来源不唯一 ${owner}`);
    const { id } = skill, levels = skill.descriptions[0];
    const record = levels.map((text,i) => {
      const level = i + 1, marks = builds.pets[owner].marks.filter(m => m.skillId === id && m.levels.includes(level));
      if (marks.length > 1 || text.includes('印记') !== !!marks.length) throw Error(`特技印记条款变化 ${id}`);
      return { level, ...stages(id, text), ...cost(marks[0]), ...restoration(text,id) };
    });
    if (record.length !== 5 || record.some(r => r.parts.length !== record[0].parts.length)) throw Error(`奇波档位变化 ${id}`);
    const groups = record[0].parts.map((part,i) => {
      const rows = record.map(r => r.parts[i]);
      if (rows.some(r => r.hits !== part.hits || r.element !== part.element || r.basis !== part.basis)) throw Error(`奇波档位错位 ${id}`);
      return part.basis === 'ATK' && split?.(id, part.element, rows.map(r => r.ratio));
    });
    for (const [lv, row] of record.entries()) row.parts = row.parts.flatMap((part,i) => {
      const matches = groups[i];
      if (!matches) return [{ ...part, stage: i }];
      // 原生多击之和已等于显示值时，整组仅结算一次。逐枚引爆等明确的独立攻击仍按每枚结算。
      const total = matches.reduce((n,m) => n + m.hits,0);
      const repeat = total === 1 || /每(?:支羽毛|枚球形闪电|次至多)/.test(levels[lv].split(/[。；\n]/)[part.line]) ? part.hits : 1;
      return matches.map(m => ({ ...part, stage: i, ratio: m.ratios[lv], hits: m.hits * repeat, ...(m.unique ? { nativeElementId: m.el } : {}), split: true }));
    });
    if (result[id] && JSON.stringify(record) !== JSON.stringify(result[id])) throw Error(`同特技不同物种冲突 ${id}`);
    result[id] = record;
  }
  return result;
}
