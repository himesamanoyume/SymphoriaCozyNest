import type { DamageResult } from "../logic/damage";
import type { DamageExplain } from "../logic/damageExplain";

const fmt = (value: number, digits = 2) =>
  Number(value.toFixed(digits)).toLocaleString("zh-CN", { maximumFractionDigits: digits });
const pct = (value: number) => `${fmt(value * 100, 2)}%`;

/**
 * 「查看计算过程」：把 damage.ts 里每一步代入的数字按算式列出来，
 * 再给出每个乘区“谁提供了多少”，最后是单段 / 暴击期望 / 段数三层结果。
 */
export default function DamageSteps({ result, explanation, overloadCritRate = 0 }: { result: DamageResult; explanation?: DamageExplain; overloadCritRate?: number }) {
  const { component, steps, normal, critical, expected, critRate, critMultiplier, strengthMode } = result;
  const hits = Math.max(1, component.hits);
  const perHit = normal / hits;

  // 两套暴击互不相干：常规伤害看暴击率/暴击伤害，超限伤害只看超限会心且固定 2 倍。
  const isOverload = component.type === "overload";
  const canCrit = component.type !== "true" && component.canCrit;
  const expectedMul = 1 - critRate + critMultiplier * critRate;
  const critExpr = !canCrit
    ? component.type === "true" ? "真实伤害不暴击" : "本段不暴击"
    : isOverload
      ? `超限会心 ${pct(critRate)} · 固定 ${fmt(critMultiplier, 2)} 倍（不吃暴击率/暴击伤害）`
      : `暴击率 ${pct(critRate)} · 暴击伤害 ${pct(critMultiplier)}`;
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
      case "目标易伤":
        return explanation?.vulnerability;
      case "架势破坏":
        return explanation?.break;
      default:
        return undefined;
    }
  };

  return (
    <span className="dmg-steps">
      {strengthMode === "true" && <b className="dmg-steps-note">真实伤害：不吃防御、属性增伤与通用增伤，只乘强度。</b>}
      {!isOverload && component.type !== "true" && overloadCritRate > 0 && (
        <b className="dmg-steps-hint">
          常规伤害：不吃超限会心（{pct(overloadCritRate)}），超限会心只作用于印记超限段。
        </b>
      )}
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
          <span>暴击</span>
          <code>{critExpr}</code>
          <b>{canCrit ? `期望 ×${fmt(expectedMul, 3)}` : "—"}</b>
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
