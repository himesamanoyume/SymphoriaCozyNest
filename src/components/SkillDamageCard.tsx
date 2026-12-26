import Term from "./Term";
import SkillText from "./SkillText";
import type { DamageComponent, HealComponent, ParsedSkill } from "../logic/skills";
import type { DamageResult } from "../logic/damage";

interface Props {
  skill: ParsedSkill;
  icon?: string | null;
  /** 毕业搭配：传入实时伤害结算，显示非暴击 / 暴击 / 期望三列。 */
  damageOf?: (component: DamageComponent) => DamageResult;
  /** 毕业搭配：传入治疗量，显示治疗行右侧数值。 */
  healOf?: (heal: HealComponent) => number;
  /** 排轴模拟：可把非参考的伤害段加入输出轴。 */
  onAdd?: (skill: ParsedSkill, component: DamageComponent) => void;
}

const TYPE_LABEL = { normal: "常规", overload: "超限", true: "真伤" } as const;
const BASIS_LABEL = { ATK: "攻击力", DEF: "防御力", MAXHP: "生命上限" } as const;

/** 技能段伤害卡：毕业搭配与排轴模拟共用同一套表头、行样式、参考行和吐司。 */
export default function SkillDamageCard({ skill, icon, damageOf, healOf, onAdd }: Props) {
  const columns = 3 + (onAdd ? 1 : 0) + (damageOf ? 3 : 0);
  const tableClass = `dmg-table skill-dmg-table${onAdd ? " has-add" : ""}${damageOf ? " has-damage" : ""}`;

  return <div className="skill-block">
    <div className="skill-head">
      {icon && <img className="skill-icon" src={icon} alt="" loading="lazy" />}
      <Term tip={skill.description} content={<SkillText text={skill.description} />}><b>{skill.title}</b></Term>
      <span className="muted">{skill.kind} · Lv{skill.level}</span>
    </div>
    <div className="table-wrap">
      <table className={tableClass}>
        <thead>
          <tr>
            <th>段</th><th>倍率</th><th>类型</th>
            {onAdd && <th className="skill-add-head">加入轴</th>}
            {damageOf && <><th className="r">非暴击</th><th className="r">暴击</th><th className="r">期望</th></>}
          </tr>
        </thead>
        <tbody>
          {skill.damage.map((d) => {
            if (d.castOnly) return <tr key={d.key}>
              <td><Term tip={d.sourceText}>{d.name}</Term></td>
              <td colSpan={columns - (onAdd ? 2 : 1)}>{d.pickup ? "拾取物品，不施放技能" : "仅施放，无命中伤害"}</td>
              {onAdd && <td className="skill-add-cell"><button type="button" className="axis-mini" onClick={() => onAdd(skill, d)}>加入轴</button></td>}
            </tr>;
            const result = damageOf?.(d);
            const canAdd = !d.reference && !d.inactiveVariant;
            return <tr key={d.key} className={d.reference ? "is-reference" : undefined}>
              <td>
                <Term tip={d.reference ? "技能说明中的合计倍率，仅供参考，不会重复计入输出轴。"
                  : `${skill.title} · ${d.name}\n按${BASIS_LABEL[d.basis]}的 ${d.ratio}% 计算${d.hits > 1 ? `，共 ${d.hits} 击` : ""}。${d.mark ? "只有消耗对应印记才会触发超限伤害。" : ""}`}>
                  {d.name}
                </Term>
                {d.reference ? <span className="ref-tag">参考</span> : null}
              </td>
              <td>{d.ratio}%{d.hits > 1 ? ` ×${d.hits}` : ""}</td>
              <td>
                <span className={`ty ty-${d.type}`}>{TYPE_LABEL[d.type]}</span>
                <span className="el">{d.element}</span>
              </td>
              {onAdd && <td className="skill-add-cell">
                {canAdd
                  ? <button type="button" className="axis-mini" onClick={() => onAdd(skill, d)}>加入轴</button>
                  : <span className="muted">—</span>}
              </td>}
              {result && <>
                <td className="r">{result.normal.toLocaleString("zh-CN")}</td>
                <td className="r">{result.critical.toLocaleString("zh-CN")}</td>
                <td className="r strong">{result.expected.toLocaleString("zh-CN")}</td>
              </>}
            </tr>;
          })}
          {skill.heal.map((h) => <tr key={h.key}>
            <td><Term tip={`${h.sourceText}\n右侧为单次治疗量，按施放者面板估算。各角色的受疗加成见输出轴结算。`}>{h.interval ? `每${h.interval}秒治疗` : `${h.trigger ?? ""}治疗`}</Term></td>
            <td>{h.ratio}%{(h.ticks ?? 1) > 1 && ` ${h.maximum ? "至多" : ""}×${h.ticks}`}</td>
            <td><span className="ty ty-heal">治疗</span></td>
            {onAdd && <td className="skill-add-cell"><span className="muted">—</span></td>}
            {healOf && <><td className="r" colSpan={2}>—</td><td className="r strong">{healOf(h).toLocaleString("zh-CN")}</td></>}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>;
}
