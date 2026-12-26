import { supportGradeRules } from '../../src/combat/rules/support';
import type { HeroData, HeroSkillsMap } from '../../src/logic/loadout';

// 定弦原文不进入运行时。只标记能对应到独立交接规则的句子，同档其他句子另行核验。
const evidence: Record<string, [string, string]> = {
  '101003:6': ['寒悠悠的星决技命中被赋予「焰火」效果的敌方后，全队火属性伤害提高16%，持续24秒', '星鸣先于星决，按焰火未失效、星决命中估算'],
  '101008:1': ['佩佩施放星鸣技命中敌方后，使被命中的敌方防御力降低20%，自身攻击力提高20%，持续10秒', '星鸣命中后同目标减防取最高，个人攻击力不移交'],
  '101014:2': ['召唤木棺上场时，触发1次冲击，造成自身攻击力150%的伤害，并使全队超限会心率提高15%，持续24秒', '星鸣召唤时给一次超限会心率，不计队友冲击伤害'],
  '101014:6': ['魂影命中敌方时，使敌方防御力降低4%，持续24秒，可叠加3层', '离场魂影先按一层；计时轴第三型木棺每轮按三道魂影全中刷新到三层，未计时不预付'],
  '102001:2': ['莉莉施放星携技后，额外使全队造成的风属性伤害提高15%，持续15秒', '离场星携一次，不要求意志防御'],
  '107002:6': ['米砂的星决技与星携技每次产生治疗效果时，全队木属性与风属性伤害提高4%，可叠加6层，持续24秒', '星决五次、离场四次共用六层，拾取与灵子治疗不计'],
  '107003:6': ['阿比施放重击或星决技时，全队重击伤害提高18%，持续24秒', '派生重击或星决施放一次即生效，重复刷新不叠加'],
  '108002:1': ['召唤「智慧之灵」时，全队暴击伤害提高20%，持续24秒', '智慧之灵随星鸣召唤，两次充能不叠加'],
  '108002:6': ['「勇气之灵」的生命值上限提高100%，攻击命中敌方时，使敌方防御力降低20%，持续6秒', '按勇气之灵降临命中估算减防；不推断召唤物生存时间或实际生命'],
  '108003:2': ['米蒂施放星携技命中敌方后，使敌方受到的雷属性伤害提高15%，持续24秒', '离场本体按命中一次估算，反击箭不触发'],
  '111001:4': ['法兰塔施放星决技命中敌方后，使敌方受到的伤害提高15%，持续24秒', '按星决本体命中，追击与超限不替代本体'],
  '111001:6': ['法兰塔造成超限伤害时，使敌方受到的对应属性伤害提高4%，持续20秒，可叠加5层', '按追击与星决实付超限次数分风雷各至多五层，不按印记枚数叠层'],
  '112001:6': ['姬瑟贝露施放星决技消耗印记时，全队暴击率提高8%，暴击伤害提高16%，持续24秒', '只认星决本次付款，派生重击实付不能替代'],
  '112002:2': ['以此方式派生的重击命中敌方后，使敌方受到的光属性伤害提高8%，持续24秒', '限定星鸣后紧接派生重击第二型命中'],
  '112002:4': ['艾妮丝施放技能产生治疗效果时，全队重击伤害提高10%，持续24秒', '只认角色技能实际治疗，星决第128帧立即首跳，重复治疗只刷新'],
  '199001:6': ['施放星决技后，全队获得「星临时刻」效果：全属性伤害提高15%，持续24秒', '按星决移交，二定弦星鸣只给本人'],
  '199003:6': ['诺诺造成一次超限伤害后，全队攻击力提高5%，持续24秒，可叠加3层', '重击与星决实付各记一次超限，按命中至多三层'],
  '199008:4': ['枫糖施放星携技命中敌方后，使敌方受到的光属性伤害提高8%，持续24秒', '离场星携本体命中，不计继承连击'],
  '199008:6': ['枫糖每次施放星鸣技后，全队超限强度提高6%，持续20秒，可叠加2层', '按获选星鸣的实际段数计层，第二段须先获得连击'],
};

export function gradeEvidence(hero: string, grade: string, clause: string) {
  const entry = evidence[`${hero}:${grade}`];
  if (entry?.[0] === clause) return entry[1];
}

export function checkSupportGrades(roster: readonly HeroData[], skills: HeroSkillsMap) {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const rule of supportGradeRules) {
    const id = rule.skill.slice(0, 6), key = `${id}:${rule.grade}`;
    if (seen.has(key)) problems.push(`支援定弦重复 ${key}`);
    seen.add(key);
    const rows = roster.find(h => h.id === id)?.grades.filter(g => g.grade === rule.grade) ?? [];
    const clauses = rows.flatMap(r => r.description.split(/[。；\n]+/).map(s => s.trim()));
    const hits = clauses.filter(c => gradeEvidence(id, String(rule.grade), c));
    if (rows.length !== 1 || hits.length !== 1) problems.push(`支援定弦条款变化 ${key}：${rows.length} 档，匹配 ${hits.length} 句`);
    for (const skill of [rule.skill, ...rule.alternate ?? []]) {
      if (skills[id]?.skills.filter(s => s.id === skill && s.levels.length).length !== 1) problems.push(`支援定弦触发来源缺失或重复 ${key}：${skill}`);
    }
  }
  for (const key of Object.keys(evidence)) if (!seen.has(key)) problems.push(`支援定弦规则缺失 ${key}`);
  return { rows: seen.size, problems };
}
