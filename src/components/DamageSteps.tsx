import type { DamageResult } from "../logic/damage";
import type { DamageExplain } from "../logic/damageExplain";

const fmt = (value: number, digits = 2) =>
  Number(value.toFixed(digits)).toLocaleString("zh-CN", { maximumFractionDigits: digits });
const pct = (value: number) => `${fmt(value * 100, 1)}%`;

/**
 * 「查看计算过程」：把 damage.ts 里每一步代入的数字按算式列出来，
 * 再给出每个乘区“谁提供了多少”，最后是单段 / 暴击期望 / 段数三层结果。
 */
export default function DamageSteps({ result, explanation }: { result: DamageResult; explanation?: DamageExplain }) {
  const { component, steps, normal, critical, expected, critRate, critMultiplier, strengthMode } = result;
  const hits = Math.max(1, component.hits);
  const perHit = normal / hits;
  const partsOf = (label: string) => {
    switch (label) {
      case "基础值":
        return explanation?.base;
      case "防御":
        return explanation?.defense;
      case "属性增伤":
        return explanation?.element;
      case "通用增伤":
        return explanation?.generic;
      case "强度":
        return explanation?.strength;
      default:
        return undefined;
    }
  };

  return (
    <span className="dmg-steps">
      {strengthMode === "true" && <b className="dmg-steps-note">真实伤害：不吃防御、属性增伤与通用增伤，只乘强度。</b>}
      <ol>
        {steps.map((step) => {
          const parts = partsOf(step.label)?.filter((part) => part.value);
          return (
            <li key={step.label}>
              <span>{step.label}</span>
              <code>{step.expr}</code>
              <b>{fmt(step.value, 3)}</b>
              {!!parts?.length && (
                <ul className="dmg-parts">
                  {parts.map((part) => (
                    <li key={part.label}>
                      <span>{part.label}</span>
                      <b>
                        {part.unit === "pct" ? `${fmt(part.value, 2)}%` : fmt(part.value, 1)}
                      </b>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
        <li>
          <span>单段</span>
          <code>{steps.map((step) => fmt(step.value, 3)).join(" × ")}</code>
          <b>{fmt(perHit)}</b>
        </li>
        <li>
          <span>暴击期望</span>
          <code>
            {fmt(perHit)} × (1 − {pct(critRate)}) + {fmt(perHit)} × {fmt(critMultiplier, 2)} × {pct(critRate)}
          </code>
          <b>{fmt(expected / hits)}</b>
        </li>
        {hits > 1 && (
          <li>
            <span>{hits} 段</span>
            <code>{fmt(expected / hits)} × {hits}</code>
            <b>{fmt(expected / hits * hits)}</b>
          </li>
        )}
        <li className="sum">
          <span>期望伤害</span>
          <code>{critRate > 0 ? `常规 ${fmt(normal)} · 暴击 ${fmt(critical)}` : "不暴击"}</code>
          <b>{expected.toLocaleString("zh-CN")}</b>
        </li>
      </ol>
    </span>
  );
}
