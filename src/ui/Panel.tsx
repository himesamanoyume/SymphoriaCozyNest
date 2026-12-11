import type { ReactNode } from "react";

interface Props {
  title: ReactNode;
  /** 标题右侧的补充说明或操作 */
  extra?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** 毕业搭配左右栏共用的面板：标题 + 内容，视觉与旧 .panel 一致。 */
export function Panel({ title, extra, className = "", children }: Props) {
  return (
    <section className={`panel ${className}`.trim()}>
      <h3>
        {title}
        {extra}
      </h3>
      {children}
    </section>
  );
}
