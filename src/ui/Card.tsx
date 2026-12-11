import type { HTMLAttributes, ReactNode } from "react";

export type CardVariant = "surface" | "tracked" | "panel" | "member";

const CARD_CLASS: Record<CardVariant, string> = {
  surface: "card",
  tracked: "t-card",
  panel: "panel",
  member: "member-card",
};

const HEAD_CLASS: Record<CardVariant, string> = {
  surface: "card-head",
  tracked: "t-head",
  panel: "",
  member: "member-head",
};

interface CardProps extends HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  children: ReactNode;
}

/** 卡片外壳：页面卡、追踪卡、面板与成员卡共用同一套语义结构。 */
export function Card({ variant = "surface", className = "", children, ...rest }: CardProps) {
  return (
    <article className={`${CARD_CLASS[variant]} ${className}`.trim()} {...rest}>
      {children}
    </article>
  );
}

interface CardHeadProps extends HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  children: ReactNode;
}

export function CardHead({ variant = "surface", className = "", children, ...rest }: CardHeadProps) {
  return (
    <header className={`${HEAD_CLASS[variant]} ${className}`.trim()} {...rest}>
      {children}
    </header>
  );
}
