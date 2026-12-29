import type { Segment } from '../../logic/heroSegments';
import type { DamageComponent } from '../../logic/skills';

// 西芙莉雅星结合击和星决的形态1与形态0同帧；忒拉拉残响和夏儿条件投枪有独立元素。
// 这些元素从未分配 v1 独立键。按身份排除，不能因正文或等级倍率调整而突然成为基础攻击。
export const alternateOnly = new Set([107001244, 107001233, 107001237, 107001241, 108001263, 108001261, 109002439]);

export function skipSource(skill: string, owner: string) {
  // 反击正文提到可派生跃击，跃击和鬼手仍由普攻页单独选择。
  if (skill === '10400121' && owner === '10400111') return true;
  // 智慧之灵的图腾和冲刺是并列行为，不能三套图腾同时归入星鸣本体。
  return skill === '10800212' && (owner === '48006101' || owner.startsWith('480068'));
}

export const fallElements: Readonly<Record<string, number>> = { '10100711': 101007094, '10200111': 102001048 };

export function restoredElement(skill: string, level: number) {
  // 兰香子留场正文在这四档向下取整，旧版没有给本体分配 seg 键。
  return skill === '10101422' && level >= 2 && level <= 5 ? 101014097 : undefined;
}

/** 在旧键分配后纠正动作，避免重新排序时串段。 */
export function selectSource(skillId: string, segment: Segment, action: string) {
  const { owner, el } = segment;
  // 条件轨道与基础轨道同挂在一个星决下，不能把两套命中混为一次施放。
  if (skillId === '10101013' && /风共鸣足够|层数足够/.test(segment.nativeLabel ?? '')) return false;
  // 旧轴序号已锁定，此后才按原生动作和形态纠正归属。不能把正文提及的后续普攻当成本体。
  if (owner === '11200121' && action === '星携技') segment.action = segment.category = '星携技';
  if (owner === '10800202' && el === 108002005) segment.action = segment.category = '普攻';
  if (owner === '10900143' && el === 109001302) segment.action = '追击';
  // 法兰塔正文普攻只有四段；原生第五组属于按键派生，不能放进普攻或按每击触发扬翼。
  if (owner === '11100105') segment.action = '追击';
  if (owner === '10300213' && [103002184,103002185].includes(el)) segment.action = segment.category = '星决技';
  if (owner === '10800312' && action === '星鸣技') segment.action = segment.category = '星鸣技';
  // 寒悠悠第四、五段由球体和炸弹命中组成，48 前缀在此不是召唤物。
  if (owner === '48005901' || owner === '48006001') segment.stage = owner === '48005901' ? 4 : 5;
  if (owner === '11200110') segment.action = segment.category = '重击';
  if (owner === '10900112' && segment.nativeLabel?.includes('雷残响60层')) return false;
  if (owner === '10900121' && segment.nativeLabel?.includes('调谐足够')) return false;
  if (skillId === '10100713' && [101007150, 101007222, 101007224].includes(el)) return false; // 无动作窗的同倍率副本
  if (skillId === '10300201' && segment.nativeLabel?.includes('爆发普攻')) {
    segment.action = el === 103002140 ? '强化普攻终结' : '强化普攻';
  }
  return true;
}

export function orderSources(skillId: string, attacks: Segment[], compareSegments: (a: Segment, b: Segment) => number, actionRank: (action: string) => number) {
  // 只调展示顺序，不移动 seg 键。芃芃前两组同倍率交替命中，最后才是终结段。
  if (skillId === '10100301') attacks.sort(compareSegments);
  if (skillId === '19900301' || skillId === '10101401') attacks.sort((a, b) => actionRank(a.action) - actionRank(b.action) || a.owner.localeCompare(b.owner) || compareSegments(a, b));
  if (skillId === '10100713') attacks.sort((a, b) => Number(a.el === 101007120) - Number(b.el === 101007120));
  if (skillId === '10900121') attacks.sort((a, b) => a.owner.localeCompare(b.owner) || a.el - b.el);
}

export const actionNames: Record<string, string> = {
  '10100701:2': '派生重击', '10700301:2': '重击第二型', '10101001:3': '强化重击',
  '19900101:1': '普通重击', '19900101:2': '派生重击',
  '10800101:2': '炽腾派生重击', '10900201:3': '勇毅 · 重击第二型',
  '10101001:1': '结缘普攻', '10101001:4': '特殊重击', '10101001:5': '强化特殊重击',
  '11200101:1': '普通重击', '11200101:2': '重击第二型 · 满蓄力', '11200101:3': '重击第二型 · 提前释放',
  '11200101:4': '重击第三型 · 满蓄力', '11200101:5': '重击第三型 · 提前释放',
};

/** 同页、同属性、同动作类型仍有多个来源的行。按子动作和标签确认身份，倍率只作校验。 */
const actionParts: Readonly<Record<string, number>> = {
  '10700101:1': 107001186, // 位移射击，非普攻或露米
  '10700121:0': 107001209, '10700121:1': 107001210, // 箭矢命中敌方、地面
  '10800301:1': 108003124, '10800301:2': 108003125, '10800301:3': 108003127, // 未蓄、小蓄、弱球
  '10800301:4': 108003126, '10800301:5': 108003129, // 满蓄与强球
  '10800313:0': 108003136, '10800313:1': 108003137, // 落雷、闪电链
  '11200201:1': 112002078, '11200201:2': 112002116, // 普通重击、派生第二型
};

const ownerBasics = new Set(['10900101', '19900801', '10800501', '19900301', '19900101', '19900201',
  '10100801', '10700201', '11100101', '10200101', '10100701', '10700301', '11200101']);
const bondedChain = new Set([101010124, 101010134, 101010125, 101010126, 101010127, 101010128]);
export function bindCast(skill: string, child: DamageComponent, stage: number) {
  const owner = child.nativeSkillId!;
  if (skill === '10100301' && ['48005901', '48006001'].includes(owner)) {
    // 寒悠悠的球体和炸弹是普攻的第四、五段。
    child.summon = false;
    child.castGroup = `${skill}:basic:${stage}`;
  }
  if (skill === '10101401' && child.category === '重击') child.castGroup = owner;
  if (child.category !== '普攻') return;
  if (skill === '10800101' || skill === '10101401' || (ownerBasics.has(skill) && child.nativeAction !== '追击')) child.castGroup = owner;
  if (skill === '10101001') {
    const enhanced = bondedChain.has(child.nativeElementId!);
    child.castGroup = `${owner}:${enhanced ? '结缘' : '普通'}`;
    if (enhanced) child.nativeAction = '强化普攻';
  }
}

/** 明确归属优先于同类动作，undefined 才使用通用匹配。 */
export function matchesSource(id: string, text: DamageComponent, child: DamageComponent) {
  // 同一技能页中的独立子动作不能因倍率接近抢占彼此的元素。
  if (actionParts[text.key]) return child.nativeElementId === actionParts[text.key];
  if (id === '10700101' && child.nativeElementId === 107001186) return false;
  if (id === '11100113' && child.nativeElementId === 111001334) return false; // 第五击引爆副本
  if (id === '10100712' && text.tag === '星鸣技') return [101007087, 101007122, 101007086].includes(child.nativeElementId!);
  if (id === '10900112' && text.sourceText.includes('派生追击') !== (child.nativeSkillId === '10900143')) return false;
  if (id === '11100101' && (text.tag === '追击') !== (child.nativeAction === '追击')) return false;
  // 第三型前两段存在长接触区、末段有并列形态。未确认每击次数前只用各段正文，不拆成猜测的命中。
  if (id === '10700301' && text.name.startsWith('重击第三型')) return false;
  if (id === '10700313' && child.nativeElementId === 107003424) return false;
  if (id === '19900813' && child.nativeElementId === 199008038) return !!text.secondary;
  if (id === '10101001' && text.category === '重击' && (text.key.endsWith(':4') || text.key.endsWith(':5'))) return false;
  if (id === '11200101' && text.category === '重击') {
    // 普通重击仅使用形态0，不能把形态3和4的并列轨道加到普通重击上。
    if (text.key.endsWith(':1')) return [112001151, 112001262, 112001154].includes(child.nativeElementId!);
    // 第二型两种终结元素倍率相同，只计一次。第三型满蓄的蓄力与释放由 bindHeavyHits 跨动作拼接。
    if (text.key.endsWith(':2')) return [112001207, 112001263, 112001161].includes(child.nativeElementId!);
    return text.key.endsWith(':3') ? child.nativeElementId === 112001163
      : text.key.endsWith(':5') && child.nativeElementId === 112001186;
  }
  if (id === '10101001' && text.category === '普攻') {
    return child.category === '普攻' && (text.key === '10101001:1') === bondedChain.has(child.nativeElementId!);
  }
  if (id === '19900201' && (child.nativeElementId === 199002006 || text.key === '19900201:3')) return false;
  if (id === '19900101') {
    if (child.nativeElementId === 199001075 || text.key === '19900101:3') return false;
    if (text.key === '19900101:1') return [199001095, 199001121, 199001054].includes(child.nativeElementId!);
  }
  if (id === '10100801' && text.category === '重击') {
    return child.nativeSkillId === (text.key === '10100801:1' ? '10100810' : '10100843') && !child.nativeLabel?.includes('引爆');
  }
  if (id === '10100813' && child.nativeElementId === 101008190) return false;
  if (id === '19900313' && child.nativeElementId === 199003424) return false;
  if (id === '19900301' && text.category === '重击') {
    return child.nativeSkillId === `1990034${text.key.slice(-1)}` && child.nativeElementId !== 199003152;
  }
  if (id === '10800113' && child.nativeElementId !== 108001029 && child.nativeElementId !== 108001246) return false;
  if (id === '10800101' && text.category === '重击') {
    const derived = [108001185, 108001187, 108001206, 108001186];
    return (text.key.endsWith(':2') ? derived : [108001020, 108001024]).includes(child.nativeElementId ?? 0);
  }
  if (id === '10900201' && text.category === '重击') {
    const stage = text.key === '10900201:1' ? [109002096] : text.key === '10900201:2' ? [109002040] : [109002136, 109002339, 109002377];
    return stage.includes(child.nativeElementId ?? 0);
  }
  if (id === '10800201' && text.category === '重击') {
    const charge = /蓄力段数达到([一二三])段/.exec(text.sourceText)?.[1];
    if (charge && !child.nativeLabel?.startsWith(`重击${'一二三'.indexOf(charge)}蓄`)) return false;
  }
}

export function orderCandidates(id: string, text: DamageComponent, children: DamageComponent[], candidates: number[], byCategory: number[]) {
  if (id === '10300201' && text.sourceText.includes('强化普攻连段')) {
    const chain = byCategory.filter(i => children[i].nativeLabel?.includes('爆发普攻'));
    if (chain.length) return chain;
  }
  if (id === '10101021' && text.tag === '完美招架') {
    candidates.sort((a, b) => Number(children[a].nativeElementId === 101010175) - Number(children[b].nativeElementId === 101010175));
  }
  if (id === '10200101' && text.category === '普攻' || id === '10200113') {
    // 按同一子动作分组，保留原 seg 键；缺少帧信息时只估算组序。
    const order = id === '10200113' ? [102001126, 102001123, 102001059]
      : [102001149, 102001002, 102001113, 102001102, 102001015, 102001091, 102001101, 102001024, 102001028, 102001103];
    candidates.sort((a, b) => order.indexOf(children[a].nativeElementId!) - order.indexOf(children[b].nativeElementId!));
  }
  if (id === '10100712' && text.tag === '星鸣技') {
    const order = [101007087, 101007122, 101007086];
    candidates.sort((a, b) => order.indexOf(children[a].nativeElementId!) - order.indexOf(children[b].nativeElementId!));
  }
  return candidates;
}

export function chargedName(id: string, text: DamageComponent) {
  const charge = ['10800201', '19900301'].includes(id) && /蓄力段数达到([一二三])段/.exec(text.sourceText)?.[1];
  return charge ? `重击 ${charge}段蓄力` : undefined;
}

// 唯一符合正文的播放器。芃芃精准防御的四个历史键按命中顺序保留，后三击共用同一元素。
const groupFrames:Record<number,[number,...number[]]>={
  // 仅取各动作与同档正文对应的一套。忒拉拉普四的播放器 1 是 5+3，不能混入 0 的 4+4。
  108001097:[0,11,15],108001004:[0,6,10],108001118:[0,26,30],108001103:[0,7,12,17,22],108001105:[0,38,42,46],
  108001107:[0,10,18,24,28],108001119:[0,32,41,48,55],108001009:[0,9],
  // 两路消耗包共同的本体只取一次。长按至结束取播放器 1；播放器 4 的第 148 帧属于另一分支。
  108001120:[0,56],108001185:[1,19,28,46,64,82,100],108001187:[1,37,55,73,91,109,118],
  108001186:[1,153],108001206:[1,159,163,167],
  107003122:[0,21,22],107003132:[0,26],112001000:[0,8],199001011:[0,9],199002003:[0,10],
  109001280:[0,12,24,36,48,60],109001134:[0,18,30,42,54],
  109001313:[0,4,12,20],109001285:[0,8,16],109001117:[0,47,56,61,66,71],
  101007007:[0,21,24],101007100:[0,27],101007012:[0,14],
  // 两套常规重击、闪击均可对上同档总量。未确认切换条件时只取基础播放器。
  101007098:[0,19],101007029:[0,25,31],101007104:[0,37],101007130:[0,18,27,38],
  101014000:[0,12],101014133:[1,25.5,33],101008022:[0,82,88,94,100],
  109002007:[1,8],109002329:[1,16],109002099:[1,34],109002179:[0,35],109002344:[0,26],
  109002040:[0,61,68,75,82,89],
  199003049:[0,26,39],199008000:[0,12,16],199008001:[0,22,28],199008002:[0,27,34,37,39,41,43],
  199008003:[0,11,15,19,23],199008004:[0,26,28],199008005:[0,11,15,19,23,27,31,35,39],199008006:[0,48],
  108001020:[0,9,16,23,30],108001024:[0,51],108001209:[0,9,14,19,24],108001210:[0,39,43,47],
  108005154:[0,204,210],108005158:[0,230,236,242,248],108005082:[0,7,13,19],108005119:[0,20],108005122:[0,46,55,64,73,82],
  109002113:[0,17,21,25,29],109002114:[0,36],109002366:[0,57],109002363:[0,100,110,115,120],109002373:[0,105],
  109002291:[1,31],109002378:[1,34],199003026:[0,22,50,55,60],199003181:[0,45],
  199001071:[0,103],199001072:[0,118],199001073:[0,125],199001128:[0,130],199001129:[0,135],199001130:[0,140],199001015:[0,5],
  199002088:[0,103],199002101:[0,118],199002104:[0,125],199002117:[0,130],199002118:[0,135],199002119:[0,140],
  101007022:[0,22],101007188:[0,41],101007123:[0,45,49,53],
  108001233:[1,9,16,23,30],108001236:[1,51],
  108005000:[0,15,21],108005004:[0,7,12,17],108005007:[0,37,43],108005097:[0,18],108005128:[0,38],108005094:[0,45,50,55,60],
  112001216:[0,7,15,24,33,42,51],112001221:[0,73],112001266:[0,86],112001227:[0,93,100],
};

export function labelStages(id: string, out: DamageComponent[], cn: (n: number) => string) {
  for(const d of out) {
    const source=groupFrames[d.nativeElementId!];
    if(!source)continue;
    const [player,...frames]=source;
    if(frames.length!==d.hits)throw Error(`条件判定次数变化 ${d.key}`);
    d.hitPlayer=player;
    d.hitFrames=frames;
  }
  if(id==='10100722') {
    const defense=out.filter(d=>d.block==='10100722:2');
    const [first,later]=[101007196,101007197].map(el=>defense.find(d=>d.nativeElementId===el));
    if(first&&later&&defense.length===4){
      const sources=[{...first},{...later}];
      defense.forEach((d,i)=>{
        const src=sources[Number(i>0)];
        if(d.ratio!==src.ratio || d.hits!==1)throw Error(`精准防御倍率变化 ${d.key}`);
        Object.assign(d,{nativeElementId:src.nativeElementId,formula:src.formula,recovery:src.recovery,nativeLabel:src.nativeLabel,
          hitPlayer:1,hitFrames:[[19,24,30,36][i]]});
      });
    }
  }
  if (id === '10100701') {
    for (const d of out) if (d.block === '10100701:0') {
      const stage = Number(d.nativeSkillId!.slice(-2));
      const phase = [101007152, 101007017, 101007116, 101007204, 101007185].indexOf(d.nativeElementId!);
      const suffix = phase >= 0 ? ['起手', '持续连按前三组', '持续连按第四组', '持续连按第五组', '收尾'][phase]
        : stage === 2 ? (d.nativeElementId === 101007007 ? '前两击' : '末击') : '';
      d.name = `普攻 第${cn(stage)}段${suffix ? ` · ${suffix}` : ''}`;
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
      if (phase >= 0) d.sourceText += ' · 第四段按持续连按至收尾估算，前三轮各五击。完整普攻按首发近身命中后立即追击、连续输入估算。';
    }
  }
  if (id === '10800101' || id === '10900201') {
    const counts = new Map<number, number>();
    for (const d of out) if (d.block === `${id}:0`) {
      const stage = d.basicStage ?? Number(d.nativeSkillId!.slice(-2)), group = (counts.get(stage) ?? 0) + 1;
      counts.set(stage, group);
      d.name = `普攻 第${cn(stage)}段 · 第${group}组（${d.hits}击）`;
      if (id==='10900201'&&d.basicStage) d.sourceText += ' · 第二段转入同一子动作的下一形态，按连续输入估算。第六段第四击获得水印记。';
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
      if (d.nativeElementId === 108001120) d.sourceText += ' · 末击在消耗与未消耗火印记时均判定一次。';
    }
  }
  if (id === '10900101') {
    // 旧风合计键只作参考。新轴按五段分组，相邻的雷风轨道共用施放边界。
    const order = [109001081, 109001306, 109001018, 109001137, 109001280, 109001134,
      109001021, 109001135, 109001328, 109001313, 109001285, 109001117];
    const basic = out.filter(d => d.block === '10900101:0' || d.block === '10900101:1');
    const rank = (d: DamageComponent) => order.indexOf(d.nativeElementId!);
    basic.sort((a, b) => rank(a) - rank(b));
    for (const d of basic) {
      const stage = Number(d.nativeSkillId!.slice(-2));
      d.name = `普攻 第${cn(stage)}段 · ${d.element} ${d.hits}击`;
      if (stage === 4 && d.element === '雷') d.name += d.nativeElementId === 109001135 ? '（起跳）' : '（转圈）';
      if(d.nativeElementId===109001117)d.sourceText+=' · 第五段按命中时仍有璀璨才获得一枚雷印记。';
      d.label = `${d.name} · ${d.ratio}% ×${d.hits}`;
    }
    let next = 0;
    for (const [i, d] of out.entries()) if (basic.includes(d)) out[i] = basic[next++];
  }
}

export function retainSegmentKey(child: DamageComponent) {
  return child.nativeElementId === 112002053;
}
