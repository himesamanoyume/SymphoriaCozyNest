import Term from "./Term";
import type { HeroData } from "../logic/loadout";

/** 角色定弦按钮：角色卡和「调整角色定弦」共用同一套按钮与提示。 */
export default function GradePicker({ grades, value, onChange }: {
  grades: NonNullable<HeroData["grades"]>;
  value: number;
  onChange: (grade: number) => void;
}) {
  return (
    <div className="grade-grid">
      {grades.map((g) => (
        <button
          key={g.grade}
          type="button"
          className={`grade-btn ${value >= g.grade ? "on" : ""}`}
          onClick={() => onChange(value === g.grade ? 0 : g.grade)}
        >
          <Term tip={`${g.name}\n${g.description}`}>{g.grade}</Term>
        </button>
      ))}
    </div>
  );
}
