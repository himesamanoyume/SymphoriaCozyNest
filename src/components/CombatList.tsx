import type { ReactNode } from "react";

/** 增益列表：标题 + 条目容器。奇波卡片与角色卡片共用，间距只在这一处定义。 */
export default function CombatList({ title, className, children }: { title?: string; className?: string; children: ReactNode }) {
  return (
    <div className={`combat-list${className ? ` ${className}` : ""}`}>
      {title && <p className="combat-list-title"><b>{title}</b></p>}
      <div className="pet-combat-content">{children}</div>
    </div>
  );
}
