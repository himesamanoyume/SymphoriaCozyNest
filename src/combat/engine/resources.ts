export type Quantities = Record<string, number>;
export interface ResourceChange {
  before: Quantities;
  requested: Quantities;
  paid: Quantities;
  missing: Quantities;
  gained: Quantities;
  overflow: Quantities;
  after: Quantities;
}

/** 固定费用原子扣除；可部分消费时逐项支付。产出在支付之后到账，不能预支。 */
export function transact(before: Quantities, costs: Quantities, gains: Quantities, capacity: number, fixed = false): ResourceChange {
  const after = { ...before };
  const change: ResourceChange = { before, requested: costs, paid: {}, missing: {}, gained: {}, overflow: {}, after };
  const blocked = fixed && Object.entries(costs).some(([id, count]) => (before[id] ?? 0) < count);
  for (const [id, count] of Object.entries(costs)) {
    if (count <= 0) continue;
    const have = before[id] ?? 0;
    const paid = blocked ? 0 : Math.min(have, count);
    if (paid) change.paid[id] = paid;
    if (count > have) change.missing[id] = count - have;
    after[id] = have - paid;
  }
  for (const [id, count] of Object.entries(gains)) {
    if (count <= 0) continue;
    const have = after[id] ?? 0;
    const gained = Math.min(capacity - have, count);
    if (gained) change.gained[id] = gained;
    if (gained < count) change.overflow[id] = count - gained;
    after[id] = have + gained;
  }
  return change;
}
