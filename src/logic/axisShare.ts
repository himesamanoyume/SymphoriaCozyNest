import type { AxisGroup, AxisLedgerRow } from "./axis";
import type { DamageComponent } from "./skills";
import { elementTone } from "./richText";

export type AxisShareDimension = "group" | "skill" | "type" | "element" | "row";

export interface AxisShareEntry {
  component: DamageComponent;
  groupId: string | null;
  skillTitle: string;
  /** 轴首特技可有多段，但结算列表合为第 0 条。 */
  rowNumber?: number;
}

export interface AxisSharePart {
  key: string;
  label: string;
  damage: number;
  /** 0–1，相对整套输出轴的总期望伤害 */
  share: number;
  /** 直接可用的背景色（组颜色 / 调色板） */
  color?: string;
  /** 元素色，渲染时套 skill-text-* 再取 currentColor */
  tone?: string;
}

const PALETTE = [
  "var(--accent)",
  "var(--info)",
  "var(--violet)",
  "var(--ok)",
  "var(--warn)",
  "var(--sat)",
  "var(--bad)",
];

const TYPE_LABEL: Record<DamageComponent["type"], string> = {
  normal: "常规伤害",
  overload: "超限伤害",
  true: "真实伤害",
};

const TYPE_COLOR: Record<DamageComponent["type"], string> = {
  normal: "var(--info)",
  overload: "var(--violet)",
  true: "var(--warn)",
};

const elementOf = (component: DamageComponent) => component.element.split("/")[0] || "无";

/**
 * 把一整条输出轴按一个维度汇总成占比。
 * 传入的 entries 与 rows 按轴顺序一一对应；总伤与结算面板一致（含印记不足的段）。
 * 所有维度都按伤害从高到低；「每一段」保持轴内顺序，方便和下面的列表对照。
 */
export function axisShareParts(
  entries: readonly AxisShareEntry[],
  rows: readonly AxisLedgerRow[],
  groups: readonly AxisGroup[],
  dimension: AxisShareDimension,
): AxisSharePart[] {
  const total = rows.reduce((sum, row) => sum + (row.damage || 0), 0);
  if (!entries.length || !rows.length || total <= 0) return [];

  const groupById = new Map(groups.map((group) => [group.id, group]));
  const buckets = new Map<
    string,
    { label: string; damage: number; order: number; color?: string; tone?: string }
  >();
  const add = (
    key: string,
    label: string,
    damage: number,
    order: number,
    extra: { color?: string; tone?: string } = {},
  ) => {
    const hit = buckets.get(key);
    if (hit) {
      hit.damage += damage;
      return;
    }
    buckets.set(key, { label, damage, order, ...extra });
  };

  entries.forEach((entry, index) => {
    const row = rows[index];
    if (!row) return;
    const damage = row.damage || 0;
    // 二选一印记按实付元素归类，不能沿用分享文件中不一致的组件键。
    const settled = row.component.mark ? row.component : entry.component;
    switch (dimension) {
      case "group": {
        const group = entry.groupId ? groupById.get(entry.groupId) : undefined;
        add(group ? `group:${group.id}` : "group:none", group?.name || "未分组", damage, index, {
          color: group?.color || "var(--fg-faint)",
        });
        break;
      }
      case "skill": {
        const title = entry.skillTitle || "未命名技能";
        add(`skill:${title}`, title, damage, index);
        break;
      }
      case "type": {
        const type = entry.component.type;
        add(`type:${type}`, TYPE_LABEL[type] || "其他伤害", damage, index, { color: TYPE_COLOR[type] });
        break;
      }
      case "element": {
        const element = elementOf(settled);
        add(`element:${element}`, element, damage, index, {
          tone: elementTone(element) ?? "neutral",
        });
        break;
      }
      case "row": {
        const group = entry.groupId ? groupById.get(entry.groupId) : undefined;
        const element = elementOf(settled);
        const number = entry.rowNumber ?? index + 1;
        const label = entry.skillTitle || "未命名技能";
        add(`row:${number}`, number === 0 ? `0. ${label}` : `${number}. ${label} · ${settled.name}`, damage, index, {
          color: group?.color,
          tone: group ? undefined : (elementTone(element) ?? "neutral"),
        });
        break;
      }
    }
  });

  const parts = [...buckets.entries()].map(([key, value]) => ({ key, ...value }));
  if (dimension === "row") {
    parts.sort((a, b) => a.order - b.order);
  } else {
    parts.sort((a, b) => b.damage - a.damage || a.order - b.order);
  }

  // 技能没有天然颜色，按伤害顺序套调色板；组/类型/元素已经有颜色或元素色。
  if (dimension === "skill") {
    parts.forEach((part, index) => {
      part.color = PALETTE[index % PALETTE.length];
    });
  }

  return parts.map((part) => ({ ...part, share: part.damage / total }));
}
