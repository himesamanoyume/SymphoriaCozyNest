import type { DamageResult } from "../logic/damage";

const fmt = (value: number, digits = 2) =>
  Number(value.toFixed(digits)).toLocaleString("zh-CN", { maximumFractionDigits: digits });
const pct = (value: number) => `${fmt(value * 100, 1)}%`;

/**
 * 「查看计算过程」：把 damage.ts 里每一步代入的数字按算式列出来，
 * 最后给单段 / 暴击期望 / 段数三层结果。
 */
export default function DamageSteps({ result }: { result: DamageResult }) {
  const { component, steps, normal, critical, expected, critRate, critMultiplier, strengthMode } = result;
  const hits = Math.max(1, component.hits);
  const perHit = normal / hits;

  return (
    <span className="dmg-steps">
      {strengthMode === "true" && <b className="dmg-steps-note">真实伤害：不吃防御、属性增伤与通用增伤，只乘强度。</b>}
      <ol>
        {steps.map((step) => (
          <li key={step.label}>
            <span>{step.label}</span>
            <code>{step.expr}</code>
            <b>{fmt(step.value, 3)}</b>
          </li>
        ))}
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
