interface Props {
  label: string;
  value: number;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number;
  ariaLabel?: string;
  className?: string;
}

/** 数字输入 + 失焦夹取；标签与输入放在同一 label 里，沿用现有卡片样式。 */
export function NumberField({ label, value, onChange, min = 0, max, step = 1, ariaLabel, className = "" }: Props) {
  return (
    <label className={className}>
      {label}
      <input
        aria-label={ariaLabel ?? label}
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => {
          if (event.target.value === "") return;
          const next = Number(event.target.value);
          if (!Number.isFinite(next)) return onChange("");
          onChange(String(Math.min(max ?? Infinity, Math.max(min, step === 1 ? Math.trunc(next) : next))));
        }}
      />
    </label>
  );
}
