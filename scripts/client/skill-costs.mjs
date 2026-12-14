import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pagesFor } from './pick-version.mjs';

/** 只对照正文技能本体。星携的客户端列为零，不据此删除 Wiki 切换间隔或推断可以连放。 */
export function checkSkillCosts(heroes, rows) {
  const expected = new Map(), active = new Set(), seen = new Set(), errors = [];
  const counts = { echo: 0, ultimate: 0, carry: 0 };
  const carryDifferences = [];
  for (const hero of Object.values(heroes)) for (const skill of hero.skills) {
    if (!['星鸣技', '星决技', '星携技'].includes(skill.kind)) continue;
    active.add(skill.id);
    for (const level of skill.levels) expected.set(`${skill.id}_${level.level}`, { kind: skill.kind, ...level });
  }
  for (const [row, skill, sub, level, cd, cost] of rows) {
    const key = `${skill}_${level}`, entry = expected.get(key);
    if (!entry) {
      if (active.has(skill)) {
        errors.push(`${key}: 客户端存在未收录的主动技能档位`);
      }
      continue;
    }
    if (seen.has(key)) { errors.push(`${key}: 重复主动技能档位`); continue; }
    seen.add(key);
    // 姬瑟贝露的星携和实际子动作编号不同，不将这一例放宽到整张表。
    const owner = skill === '11200121' ? '11200122' : skill;
    if (row !== key || sub !== owner) errors.push(`${key}: 来源键或子动作不符 ${row}/${sub}`);
    if (!/^\d+$/.test(cost) || Number(cost) !== entry.energyCost) errors.push(`${key}: 蓄能费用 ${cost} ≠ ${entry.energyCost}`);
    if (!/^\d+$/.test(cd) || !Number.isFinite(entry.cooldownSeconds)) {
      errors.push(`${key}: 冷却字段无效`);
      continue;
    }
    const seconds = Number(cd) / 1000;
    if (entry.kind === '星携技') {
      counts.carry++;
      if (seconds !== entry.cooldownSeconds) carryDifferences.push({ key, sub, seconds, wiki: entry.cooldownSeconds });
      if (seconds !== 0) errors.push(`${key}: 星携冷却列变化，请重新核对切换规则`);
    } else {
      if (seconds !== entry.cooldownSeconds) errors.push(`${key}: 基础冷却 ${seconds} ≠ ${entry.cooldownSeconds}`);
      if (entry.kind === '星鸣技') counts.echo++;
      else counts.ultimate++;
    }
  }
  for (const key of expected.keys()) if (!seen.has(key)) errors.push(`${key}: 缺少主动技能档位`);
  return { counts, carryDifferences, errors };
}

export function* skillCostRows(dir, version) {
  for (const file of pagesFor(readdirSync(dir), version, 'skill-levels')) {
    const [header, ...lines] = readFileSync(join(dir, file), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
    if (!header.startsWith('rowId\tskillId\tsubSkillId\tlevel\tcoolDown\tspCost\t')) throw Error(`${file}: 技能费用表头变化`);
    for (const line of lines) if (line) yield line.split('\t', 6);
  }
}
