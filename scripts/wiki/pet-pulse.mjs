// 等级表为原始面板单位；源脉的暴击率、超限会心率为百分数。产物沿用 Wiki 单位，运行时仅换算一次。
export function pulseBonuses(detail) {
  const nodes = detail.petProgress?.pulse?.stages?.flatMap(s => s.nodes);
  if (!nodes?.length) throw Error(`${detail.id}: 缺少源脉节点`);
  const sum = {}, seen = new Set();
  for (const node of nodes) {
    const key = `${detail.id}/${node.id}`;
    if (!node.id || seen.has(node.id)) throw Error(`${key}: 源脉节点 ID 缺失或重复`);
    seen.add(node.id);
    for (const b of [...node.bonuses, ...node.cumulativeBonuses]) {
      if (!['2001', '2003', '2005', '7', '229', '230', '231'].includes(b.id)
        || b.isRatio !== ['7', '231'].includes(b.id) || !Number.isFinite(b.value)) throw Error(`${key}/${b.id}: 未知源脉属性或单位异常`);
    }
    for (const b of node.bonuses) sum[b.id] = Math.round(((sum[b.id] ?? 0) + b.value) * 100) / 100;
    const cumulative = Object.fromEntries(node.cumulativeBonuses.map(b => [b.id, b.value]));
    if (Object.keys(cumulative).length !== node.cumulativeBonuses.length || Object.keys(sum).length !== node.cumulativeBonuses.length
      || Object.keys(sum).some(id => sum[id] !== cumulative[id])) throw Error(`${key}: 源脉累计差异`);
  }
  return sum;
}
