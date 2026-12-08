import type { EvaluatedPet } from "../types";
import { AVAL_LABEL, petImage, SIZE_NAME } from "../logic";

export default function PetRow({ e }: { e: EvaluatedPet }) {
  const t = e.talent;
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
            <span className={`chip k-${t.kind}`}>
              {t.name} <b>{t.kind === "hatch" ? `-${t.sec[2]}秒` : `${t.pct[2]}%`}</b>
            </span>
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
