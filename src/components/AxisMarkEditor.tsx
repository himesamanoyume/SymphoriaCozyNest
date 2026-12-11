import Combobox from "./Combobox";
import { MARK_ICON } from "../logic/icons";
import { MARK_ELEMENTS } from "../logic/axis";

interface Props {
  label: string;
  value: Record<string, number>;
  onChange: (next: Record<string, number>) => void;
}

/** 伤害段的一段印记收支：元素 + 枚数，可添加/移除。 */
export default function AxisMarkEditor({ label, value, onChange }: Props) {
  const entries = Object.entries(value).filter(([, n]) => n > 0);
  const add = (element: string) => {
    if (!element) return;
    onChange({ ...value, [element]: Math.min(5, (value[element] ?? 0) + 1) });
  };
  return (
    <div className="axis-marks">
      <span className="axis-marks-label">{label}</span>
      {entries.map(([el, count]) => (
        <span className="axis-mark" key={el}>
          {MARK_ICON[el] && <img src={MARK_ICON[el]} alt="" loading="lazy" />}
          {el}
          <input
            aria-label={`${label}${el}印记数量`}
            type="number"
            min={1}
            max={5}
            value={count}
            onChange={(e) => onChange({ ...value, [el]: Math.max(1, Math.min(5, Number(e.target.value) || 1)) })}
          />
          <button
            type="button"
            aria-label={`移除${label}${el}印记`}
            onClick={() => {
              const next = { ...value };
              delete next[el];
              onChange(next);
            }}
          >
            ×
          </button>
        </span>
      ))}
      <Combobox
        ariaLabel={`${label}添加印记`}
        value=""
        className="axis-mark-combo"
        placeholder="＋"
        options={MARK_ELEMENTS.map((el) => ({ value: el, label: `${el}印记`, icon: MARK_ICON[el] ?? null }))}
        onChange={add}
      />
    </div>
  );
}
