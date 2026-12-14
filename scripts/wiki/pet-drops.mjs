// pet_dnadrop 给出的是稀有度、模式与掉落池权重，不是宠物可学的因子 ID。
export function dropPools(rows, pet) {
  if (!Array.isArray(rows)) throw Error(`${pet}: 缺少掉落池列表`);
  const keys = new Set();
  return rows.map(row => {
    const { rarity, mode, poolId, weight } = row ?? {};
    const key = `${rarity}/${mode}/${poolId}`;
    if (![rarity, mode, weight].every(n => Number.isSafeInteger(n) && n >= 0) || typeof poolId !== 'string'
      || !/^\d+$/.test(poolId) || keys.has(key)) throw Error(`${pet}: 无效或重复掉落池 ${key}`);
    keys.add(key);
    return { rarity, mode, poolId, weight };
  });
}
