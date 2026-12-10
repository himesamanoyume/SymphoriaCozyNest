import type { EvaluatedPet } from "../types";
import { AVAL_LABEL, petImage, SIZE_NAME } from "../logic";
import Term from "./Term";

/** 天赋等级：色彩与 Progress 页一致 1 蓝、2 紫、3 金。毕业牛马是最优解，按 3 级展示。 */
const TALENT_LEVEL = 3;

export default function PetRow({ e }: { e: EvaluatedPet }) {
  const t = e.talent;
  const levels = t
    ? [0, 1, 2]
        .map((i) => `${i + 1} 级 ${t.kind === "hatch" ? `-${t.sec[i]}秒` : `${t.pct[i]}%`}`)
        .join(" · ")
    : "";
  return (
    <div className="pet-row">
      <img src={petImage(e.pet.id)} alt={e.pet.name} loading="lazy" />
      <div className="pet-info">
        <div className="pet-name">
          {e.pet.name}
          <span className={`badge av${e.pet.avail}`}>{AVAL_LABEL[e.pet.avail]}</span>
        </div>
        <div className="pet-sub">
          资质 <b>{e.score}</b> · {SIZE_NAME[e.pet.sizeType]}
          {e.pet.maps ? ` · ${e.pet.maps}` : " · 无野外点位"}
        </div>
        <div className="chips">
          {t ? (
            <Term tip={`${t.name} · ${TALENT_LEVEL} 级\n${t.desc}\n等级数值：${levels}`}>
              <span className={`chip lv-${TALENT_LEVEL}`}>
                {t.name} <b>{TALENT_LEVEL} 级</b>
              </span>
            </Term>
          ) : (
            <span className="chip k-none">无天赋加成</span>
          )}
        </div>
      </div>
      <div className="pet-value">
        <div className="pv-num">{e.display}</div>
        <div className="pv-unit">{e.unit}</div>
      </div>
    </div>
  );
}
