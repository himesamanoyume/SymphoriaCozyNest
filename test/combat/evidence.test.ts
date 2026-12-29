import { it, expect } from 'vitest';
import { ruleEvidence } from '../../scripts/client/rule-evidence';
import { gradeMechanism } from '../../scripts/client/grade-mechanisms';
import { mechanismEvidence } from '../../scripts/client/mechanism-evidence';
import { checkSupportMarks } from '../../scripts/client/check-support-marks';
import { compileSkills } from '../../src/combat/axisCompiler';
import { checkSupportGrades } from '../../scripts/client/support-grade-evidence';
import { bundle, data, heroes } from './fixtures/data';

it('支援额外定弦逐句检查实际来源、受益者和数值，包含非星决的替代触发动作', () => {
  expect(checkSupportGrades(data.heroes, heroes)).toEqual({ rows: 19, problems: [] });
  const changed = structuredClone(data.heroes);
  const grades = (id: string) => changed.find(h => h.id === id)!.grades;
  const heal = grades('107002')[5];
  heal.description = heal.description.replace('全队木属性', '自身木属性');
  const wind = grades('111001')[5];
  wind.description = wind.description.replace('4%', '5%');
  const maple = grades('199008')[5];
  maple.description += maple.description;
  const copy = structuredClone(heroes);
  copy['112002'].skills = copy['112002'].skills.filter(s => s.id !== '11200201');
  expect(checkSupportGrades(changed, copy).problems.sort()).toEqual([
    '支援定弦条款变化 107002:6：1 档，匹配 0 句', '支援定弦条款变化 111001:6：1 档，匹配 0 句',
    '支援定弦条款变化 199008:6：1 档，匹配 2 句', '支援定弦触发来源缺失或重复 112002:2：11200201',
    '支援定弦触发来源缺失或重复 112002:4：11200201',
  ]);
});

it('支援与主控即使同时读错某一级产出也必须报警，充能丢失须定位到同级', () => {
  const sample = structuredClone({ '107003': heroes['107003'], '109001': heroes['109001'] });
  const change = (hero: keyof typeof sample, level: number, before: string, after: string) => {
    const row = sample[hero].skills.find(s => s.kind === '星鸣技')!.levels.find(r => r.level === level)!;
    row.description = row.description.replace(before, after);
  };
  change('107003', 3, '获得2枚水印记', '获得1枚水印记');
  change('109001', 7, '星鸣技可充能2次', '星鸣技可充能1次');
  const carry = sample['107003'].skills.find(s => s.kind === '星携技')!.levels[2];
  carry.description = carry.description.replace('入场时触发', '离场时触发');
  const result = checkSupportMarks(sample, bundle);
  expect(result.carries).toBe(2 * 12 * 7);
  expect(result.problems.filter(x => x.includes('10700321@3') && x.includes('星携阶段'))).toHaveLength(7);
  expect(result.rows).toBe(2 * 3 * 12 * 7);
  for (const source of ['支援', '主控']) expect(result.problems.filter(x => x.includes('10700312@3') && x.includes(`${source}产印不符`))).toHaveLength(7);
  expect(result.problems.filter(x => x.includes('10900112@7') && x.includes('充能次数'))).toHaveLength(7);
  expect(result.problems.filter(x => x.includes('@') && !/@(?:3|7) /.test(x))).toEqual([]);
});

it('倍率绑定逐级比较定弦增量，不把同名其他动作、其他档位或缺级数据算作证据', () => {
  const compiled = new Map(Array.from({ length: 12 }, (_, i) => {
    const rank = i + 1;
    const echo = compileSkills('102001', heroes['102001'], { '10200112': rank }, bundle, 0).find(s => s.id === '10200112')!;
    return [`skill:10200112:${rank}`, echo];
  }));
  const check = (grade: string, value = 20) => gradeMechanism('102001', grade, `莉莉的星鸣技伤害倍率提高${value}%`, bundle.formulas!, compiled);
  expect(check('4')?.links).toContain('resolveHeroFormula');
  expect(check('6')?.links).toContain('resolveHeroFormula');
  expect(check('6', 40)).toBeUndefined();
  expect(check('2')).toBeUndefined();
  compiled.delete('skill:10200112:7');
  expect(check('6')).toBeUndefined();
  expect(mechanismEvidence('10700212', '施放时获得1层「红温」效果')).toBeUndefined();
  expect(mechanismEvidence('10300201', '施放时获得2层「红温」效果')).toBeUndefined();
});

it('证据按句和档位区分：副本冲突、空白、估算、未解析负数都不能被统计成已验证', () => {
  const skills = ['107001', '107002'].flatMap(id => compileSkills(id, heroes[id], {}, bundle, 0));
  const report = ruleEvidence(new Map(skills.map(s => [`skill:${s.id}:${s.level}`, s])), new Set());
  const find = (key: string, part = '') => report.clauses.find(r => r.key === key && r.text.includes(part));
  expect(find('skill:10800262:1')).toMatchObject({ status: '配置冲突', links: ['skill:10800261:1', 'scaleSupport'] });
  expect(find('skill:10700101:12', '至多三段')).toMatchObject({ status: '操作假设', reason: expect.stringContaining('全中') });
  expect(find('skill:10700201:12', '拾取后')?.status).toBe('正文回退');
  expect(find('set:19998209:4')?.reason).toContain('国服四件套技能等级正文');
  expect(find('skill:10100362:1')).toMatchObject({ status: '明确不适用', links: ['skill:10100361:1'] });
  expect(find('skill:10101062:1')?.reason).toBe('空白占位');
  expect(find('skill:10700101:12', '可消耗')?.status).toBe('操作假设');
  expect(find('skill:10700213:12', '治疗')?.status).toBe('交叉核对');
  for (const key of ['grade:101003:2', 'skill:10800212:1', 'skill:10900112:12']) {
    expect(find(key, '充能2次')).toMatchObject({ status: '操作假设', links: ['gradedCasts'] });
  }
  for (const skill of ['10900121', '10900112']) expect(find(`skill:${skill}:12`, '追击后可派生')?.links).toContain('radianceWindows');
  expect(find('skill:10900101:1', '第五段攻击命中后')?.links).toContain('109001117');
  expect(find('grade:101003:1', '韧性')?.links).toContain('utilityReport');
  expect(find('grade:101003:2', '伤害倍率')?.status).toBe('待确认'); // 此样本没有十二档伤害组件，不能凭正文认领倍率。
  for (const [key, clause, executor] of [
    ['skill:11100101:1', '趁胜追击', 'pursuitCredits'], ['skill:19900313:12', '趁胜追击', 'restoreBefore'],
    ['skill:10100701:1', '全队恢复2点', 'contactRecovery'], ['skill:10100701:12', '强化下一次', 'boxing'],
    ['skill:10101001:1', '长按攻击键可自动', 'longPresses'], ['skill:10300221:12', '保持长按', 'longPresses'],
    ['skill:10300213:2', '红温', 'mainSkillProgram:10300261'], ['skill:10101021:1', '每击命中', 'bond'],
    ['skill:10200161:1', '意志', 'willTriggers'], ['skill:10700161:1', '持续跟随', 'symphoriaActions'],
    ['skill:10800501:12', '继承该护盾', 'shieldRoute'], ['skill:10800512:1', '获得1枚地', 'shieldRoute'],
    ['skill:10101401:6', '召唤魂影', 'contactEvents'], ['skill:10700201:3', '荆棘', 'thornReduction'],
    ['grade:101014:1', '冲击', 'supportImpacts'], ['grade:109001:2', '恢复3点', 'contactRecovery'],
    ['grade:199001:6', '恢复5点', '199001071'], ['grade:108003:4', '缩短下次', 'isElectricRelease'],
  ]) expect(find(key, clause)?.links, key + clause).toContain(executor);
  expect(find('grade:101003:1', '被引爆')?.links).toContain('actionRoutes:fireworkChain');
  expect(find('skill:10300201:12', '10秒内不可重复')?.links).toContain('actionRoutes:reload');
  expect(find('skill:10300213:12', '派生强化普攻连段')?.links).toContain('rubyFollow');
  expect(find('skill:10100801:12', '至多四段的强化重击')?.links).toContain('actionRoutes:balanceChain');
  expect(find('skill:10100813:1', '2枚及以上')?.reason).toMatch(/208帧先产地.*214帧再检查.*估算/);
  expect(find('grade:101008:6')?.links).toContain('10100843');
  expect(find('skill:10800101:12', '至多五段')?.links).toContain('108001120');
  expect(find('skill:10800101:1', '第五段攻击命中')?.links).toContain('igniteWindows');
  expect(find('skill:10900201:12', '至多六段')?.links).toContain('groupedHits');
  expect(find('skill:10900201:12', '投枪伤害提高')?.reason).toContain('不独立授权');
  expect(find('skill:10800313:12', '可继承')?.links).toContain('preparedSkills');
  expect(find('grade:108002:4', '第三段蓄力')?.links).toContain('actionRoutes:waterFinal');
  expect(find('grade:108002:4', '额外恢复')?.links).toEqual(['pulseSchedule', 'energyReport']);
  expect(find('grade:107002:6', '产生治疗')?.links).toContain('checkSupportGrades');
  expect(find('grade:107002:6', '拾取')?.links ?? []).not.toContain('checkSupportGrades');
  expect(find('grade:111001:6', '超限伤害')?.reason).toContain('不按印记枚数');
  expect(find('grade:111001:6', '独立计算')?.links ?? []).not.toContain('checkSupportGrades');
  expect(find('grade:199008:1', '继承')?.links).toContain('199008403');
  expect(find('grade:199008:2', '攻击力提高')?.reason).toContain('枫糖常驻攻击力');
  expect(find('grade:199008:2', '额外受到')?.reason).toContain('准备期');
  expect(find('skill:11200261:1')?.reason).toContain('生命比例');
  expect(find('pet:50000302:5', '受治疗效果')?.links).toContain('healingReport');
  expect(find('pet:50075201:5', '受治疗效果')?.reason).toContain('只计一次');
  expect(find('factor:532094:1')?.links).toContain('healingReport');
  expect(find('pet:50000102:5')?.status).toBe('操作假设');
  expect(find('pet:50000112:5')?.links).toContain('canJointStrike');
  expect(find('pet:50008304:5')).toMatchObject({status:'配置冲突',links:expect.arrayContaining(['500083041'])});
  expect(find('pet:50000102:1')?.status).toBe('操作假设');
  expect(find('pet:50020901:5', '印记')?.links).toContain('pet-builds:500209:marks:50020901:5');
  expect(find('pet:50051601:5', '印记')?.reason).toContain('实付');
  expect(find('pet:50014901:5', '印记')).toMatchObject({ status: '操作假设', links: expect.arrayContaining(['petPhase', 'petReports']) });
  expect(find('pet:50081401:5', '每0.2秒')?.links).toContain('techniqueParts');
  expect(find('pet:50032101:5', '架势被破坏')?.links).toContain('hero-damage-local:50032101:5:500321010');
  expect(find('pet:50011001:5', '高于80%')?.links).toContain('petReports');
  expect(find('pet:50003901:5', '超限强度提高')?.reason).toContain('父段快照');
  expect(find('pet:50061101:5', '若已获得')?.reason).toContain('起手前已有9层才追加');
  expect(find('factor:536027:1')?.links).toContain('staggerStacks');
  expect(find('pet:50071501:5', '使持有者攻击力降低')?.links).toContain('petAttackDown');
  expect(find('pet:50075001:5', '攻击力下降')?.links).toContain('petAttackDown');
  const unavailable = new Set(report.clauses.filter(c => c.key.startsWith('factor:') && c.links?.includes('selectedFactors')).map(c => c.key));
  expect(unavailable.size).toBe(30);
  expect([...unavailable].filter(key => key.startsWith('factor:5338'))).toHaveLength(14);
  expect([...unavailable].filter(key => key.startsWith('factor:536'))).toHaveLength(14);
  expect(find('factor:536006:1')?.reason).toContain('无物种');
  expect(find('factor:531160:1')?.reason).toContain('可学习池');
  expect(find('factor:536001:1')?.reason).toContain('能量恢复速度');
  expect(find('entry:1024:2', '满层')?.status).toBe('交叉核对');
  for (const id of ['533801', '533812', '533814', '533819']) expect(find(`factor:${id}:1`)).toMatchObject({ status: '明确不适用', reason: expect.stringContaining('冲突') });
  expect(find('trait:5101311:1')).toMatchObject({status:'配置冲突',links:expect.arrayContaining(['510131101','hitMastery'])});
  expect(find('trait:5101213:1')).toMatchObject({status:'明确不适用',reason:expect.stringContaining('普通奇波技能')});
  expect(find('factor:532049:1')?.status).toBe('操作假设');
  expect(find('factor:532103:1')?.links).toContain('formula:108');
  expect(find('trait:5101403:1')?.links).toContain('formula:2');
  expect(find('trait:520184:1')).toMatchObject({ status: '正文回退', reason: expect.stringContaining('基础生命') });
  expect(find('trait:520184:1', '每场战斗')?.links).toContain('passiveHeal');
  expect(find('factor:532091:1', '每场战斗')?.links).toContain('passiveHeal');
  expect(find('pet:50000404:5', '恢复自身')?.links).toContain('selfRecovery');
  expect(find('pet:50057501:5', '自身攻击力')?.reason).toContain('估算一次');
  expect(find('factor:532098:1')?.status).toBe('操作假设');
  expect(report.elements.find(r => r.key === '10700313:1:107003263')).toMatchObject({ status: '交叉核对', reason: expect.stringContaining('属性变更公式 5') });
  expect(new Set(report.clauses.map(x => x.key)).size).toBe(report.sourceCount);
  expect(new Set(report.elements.flatMap(r => r.rows)).size).toBe(bundle.formulas!.source.rows);
});
