// 国服 Android 1.0.1，使用与正式批次核对过的物种表。
// 只使用与本站同名、同先天池、同特技的物种。特殊外观与闪光资质不是同一字段。
// isSpecial=1 是固定个体（角色牵绊奖励、剧情/教学奖励等），没有可重复获取的闪光来源，不能套用物种闪光池。
import { isDeepStrictEqual } from 'node:util';

export function shinyPools(builds, skills, tables) {
  const pets = tables('pet'), eggs = tables('pet_egg');
  const catalog = new Map(pets.rows.map(row => [String(row.id), row]));
  const available = new Set(builds.factors.filter(f => f.rarity === 6 && !f.unresolved).map(f => f.id));
  const pool = new Set(Object.values(builds.pools).flat().filter(id => available.has(id)));
  const result = {}, seen = new Set();
  for (const [id, profile] of Object.entries(builds.pets)) {
    const pet = catalog.get(id), skill = skills[id];
    if (!pet || !skill || pets.texts['zh-CN'][pet.name] !== skill.name || !isDeepStrictEqual(profile.innate, pet.petTalentDna.split('|').filter(Boolean))
      || pet.signatureSkillList.split('#')[1] !== skill.skills.find(s => s.category === '特技')?.id) throw Error(`闪光池物种关联变化 ${id}`);
    const ids = pet.specialDna.split('|').filter(Boolean);
    if (new Set(ids).size !== ids.length || ids.some(k => !pool.has(k))) throw Error(`闪光因子不在已核对的正权重池中 ${id}`);
    for (const k of ids) seen.add(k);
    // 固定个体不能有闪光；专属蛋明示无法孵化闪光时同样不推荐。无刷新数据不推断为 0。
    const cannotHatch = eggs.rows.some(egg => {
      const desc = eggs.texts['zh-CN'][egg.desc] ?? '';
      return desc.includes(`必定孵化获得${skill.name}。`) && desc.includes('无法孵化出闪光奇波');
    });
    const fixed = pet.isSpecial === 1;
    if (cannotHatch && ![pet.petOnceRefreshProb, pet.petDailyRefreshProb].every(text =>
      ['2#0', '3#0', '5#0'].every(weight => text.split('|').includes(weight)))) throw Error(`闪光获取条件变化 ${id}`);
    result[id] = fixed || cannotHatch ? [] : ids;
  }
  if (!isDeepStrictEqual(seen, pool)) throw Error('物种闪光因子与正权重池集合不符');
  return result;
}
