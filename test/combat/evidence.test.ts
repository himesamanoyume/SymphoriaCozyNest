import { it, expect } from 'vitest';
import { ruleEvidence } from '../../scripts/client/rule-evidence';
import { compileSkills } from '../../src/combat/axisCompiler';
import { bundle, heroes } from './fixtures/data';

it('证据按句和档位区分：副本冲突、空白、估算、未解析负数都不能被统计成已验证', () => {
  const skills = ['107001', '107002'].flatMap(id => compileSkills(id, heroes[id], {}, bundle, 0));
  const report = ruleEvidence(new Map(skills.map(s => [`skill:${s.id}:${s.level}`, s])), new Set());
  const find = (key: string, part = '') => report.clauses.find(r => r.key === key && r.text.includes(part));
  expect(find('skill:10800262:1')).toMatchObject({ status: '待确认', links: ['skill:10800261:1'] });
  expect(find('skill:10100362:1')).toMatchObject({ status: '明确不适用', links: ['skill:10100361:1'] });
  expect(find('skill:10101062:1')?.reason).toBe('空白占位');
  expect(find('skill:10700101:12', '可消耗')?.status).toBe('操作假设');
  expect(find('skill:10700213:12', '治疗')?.status).toBe('交叉核对');
  for (const key of ['grade:101003:2', 'skill:10800212:1', 'skill:10900112:12']) {
    expect(find(key, '充能2次')).toMatchObject({ status: '操作假设', links: ['gradedCasts'] });
  }
  expect(find('grade:101003:1', '韧性')?.status).toBe('待确认');
  expect(find('grade:101003:1', '被引爆')?.links).toContain('actionRoutes:fireworkChain');
  expect(find('skill:10300201:12', '10秒内不可重复')?.links).toContain('actionRoutes:reload');
  expect(find('grade:108002:4', '第三段蓄力')?.links).toContain('actionRoutes:waterFinal');
  expect(find('grade:108002:4', '额外恢复')?.status).toBe('待确认');
  expect(find('pet:50000102:5')?.status).toBe('操作假设');
  expect(find('pet:50000102:1')?.status).toBe('明确不适用');
  expect(find('pet:50020901:5', '印记')?.links).toContain('pet-builds:500209:marks:50020901:5');
  expect(find('pet:50051601:5', '印记')?.reason).toContain('实付');
  expect(find('pet:50014901:5', '印记')?.status).toBe('明确不适用');
  expect(find('pet:50081401:5', '每0.2秒')?.status).toBe('待确认');
  expect(find('entry:1024:2', '满层')?.status).toBe('交叉核对');
  for (const id of ['533801', '533814', '533819']) expect(find(`factor:${id}:1`)).toMatchObject({ status: '待确认', reason: expect.stringContaining('冲突') });
  expect(find('factor:532049:1')?.status).toBe('操作假设');
  expect(find('factor:532103:1')?.links).toContain('formula:108');
  expect(find('trait:5101403:1')?.links).toContain('formula:2');
  expect(find('trait:520184:1')?.status).toBe('待确认');
  expect(find('factor:532098:1')?.status).toBe('操作假设');
  expect(report.elements.find(r => r.key === '10700313:1:107003263')).toMatchObject({ status: '待确认', reason: expect.stringContaining('负值') });
  expect(new Set(report.clauses.map(x => x.key)).size).toBe(report.sourceCount);
  expect(new Set(report.elements.flatMap(r => r.rows)).size).toBe(bundle.formulas!.source.rows);
});
