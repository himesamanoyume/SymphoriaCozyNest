import type { ButtonHTMLAttributes } from "react";

export type ButtonVariant = "secondary" | "primary" | "ghost" | "danger" | "icon";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

/** 统一按钮：默认不改变现有 className 的视觉，只提供行为与变体语义。 */
export function Button({ variant = "secondary", className = "", type = "button", ...rest }: Props) {
  return <button type={type} className={`ui-button ui-button-${variant} ${className}`.trim()} {...rest} />;
}
