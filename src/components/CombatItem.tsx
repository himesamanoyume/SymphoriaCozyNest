import type { ReactNode } from "react";

/**
 * 增益条目：奇波卡片与角色卡片共用同一套结构（标题 + 标签 + 正文）。
 * 两处都从这里渲染，避免各自写一份导致间距/字号不一致。
 */
export default function CombatItem({ title, tags, text }: {
  title: string;
  tags?: ReactNode;
  text: string;
}) {
  return (
    <div className="combat-item">
      <header>
        <b>{title}</b>
        {tags}
      </header>
      <p>{text}</p>
    </div>
  );
}
