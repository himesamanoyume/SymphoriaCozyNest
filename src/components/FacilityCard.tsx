import { AVAL_LABEL, candidatesFor, FACILITY_BY_ID, gradeSlot, LABOR_ICON, petImage, TALENT_BY_ID } from "../logic";
import type { TrackedFacility } from "../types";
import Combobox from "./Combobox";
import TrackedCardFrame, { type CardDragHandle } from "./TrackedCard";

interface Props {
  item: TrackedFacility;
  index: number;
  world: { level: number; bonus: number };
  onRemove: () => void;
  onPatch: (slotKey: string | null, patch: Record<string, unknown>) => void;
  dragHandle?: CardDragHandle;
}

/** 精灵笔记里的设施进度卡：一个设施可有多个工种槽位。 */
export default function FacilityCard({ item, index, world, onRemove, onPatch, dragHandle }: Props) {
  const fac = FACILITY_BY_ID.get(item.fac);
  if (!fac) return null;

  const slotKeys = fac.slots ? fac.slots.map((s) => s.key) : [null];
  const laborOf = (key: string | null) =>
    fac.slots ? fac.slots.find((s) => s.key === key)?.labor ?? fac.labor! : fac.labor!;
  const wantOf = (key: string | null) =>
    fac.slots ? fac.slots.find((s) => s.key === key)?.want ?? fac.want : fac.want;

  let allOk = true;
  const rendered = slotKeys.map((key) => {
    const labor = laborOf(key);
    const want = wantOf(key);
    const cands = candidatesFor(fac, labor, want, fac.prefer, world.bonus);
    const slot =
      item.slots.find((s) => (s.key ?? "") === (key ?? "")) ??
      { key, pet: null, score: "", talent: "", lv: 3 };
    const g = gradeSlot(cands, slot, world.bonus);
    if (!g.ok) allOk = false;

    const cand = g.cand;
    const talentOptions = cand
      ? cand.pet.talents
          .map((id) => TALENT_BY_ID.get(id))
          .filter((t) => !!t && t.laborId === labor && (t!.kind === want || cand.talent?.id === t!.id))
      : [];

    const label = fac.slots?.find((s) => s.key === key);

    return (
      <div key={key ?? "single"} className="t-slot">
        {label && (
          <div className="t-slot-label">
            {LABOR_ICON[labor] && <img className="labor-icon" src={LABOR_ICON[labor]} alt="" loading="lazy" />}
            {label.label}
            <span>{cands.length} 种候选</span>
          </div>
        )}

        <div className="t-pet">
          <Combobox
            ariaLabel="奇波"
            className="t-pet-combo"
            value={cand?.pet.id ?? ""}
            options={cands.map((c) => ({
              value: c.pet.id,
              label: c.pet.name,
              icon: petImage(c.pet.id),
              hint: `${AVAL_LABEL[c.pet.avail]} · 资质 ${c.score}`,
            }))}
            emptyLabel="未选择"
            onChange={(v) => {
              const next = cands.find((c) => c.pet.id === v);
              onPatch(key, { pet: v || null, talent: next?.talent?.id ?? "" });
            }}
            placeholder="选择奇波"
          />
        </div>

        <div className="t-inputs">
          <label className="t-field">
            资质
            <input
              type="number"
              min={0}
              max={999}
              value={slot.score}
              placeholder="可超上限"
              onChange={(e) => onPatch(key, { score: e.target.value })}
            />
          </label>
          <div className="t-field">
            <span>天赋</span>
            <Combobox
              className="t-talent-combo"
              ariaLabel="天赋"
              value={slot.talent}
              options={talentOptions.map((t) => ({
                value: t!.id,
                label: t!.name,
                hint: t!.kind === "hatch" ? `-${t!.sec[2]} 秒` : `${t!.pct[2]}%`,
              }))}
              onChange={(v) => onPatch(key, { talent: v })}
              emptyLabel="未选择"
              placeholder="选择天赋"
            />
          </div>
          <div className="t-field">
            <span>等级</span>
            <Combobox
              className="t-lv-combo"
              ariaLabel="天赋等级"
              value={slot.lv ? String(slot.lv) : ""}
              options={[
                { value: "1", label: "1 蓝" },
                { value: "2", label: "2 紫" },
                { value: "3", label: "3 金" },
              ]}
              emptyLabel="未选择"
              onChange={(v) => onPatch(key, { lv: v ? Number(v) : 0 })}
            />
          </div>
        </div>

        {cand && (
          <div className="t-target">
            毕业目标：资质 <b>{g.need}</b> · 天赋 <b>{cand.talent?.name ?? "无需天赋"}</b>
          </div>
        )}

        {g.ok ? (
          <div className="t-gap ok">✓ 这一位已毕业</div>
        ) : (
          g.reasons.length > 0 && <div className="t-gap">未毕业：{g.reasons.join("；")}</div>
        )}
      </div>
    );
  });

  return (
    <TrackedCardFrame
      title={fac.name}
      icon={!fac.slots && fac.labor ? LABOR_ICON[fac.labor] : undefined}
      index={index}
      status={{ label: allOk ? "已毕业" : "未毕业", ok: allOk }}
      onRemove={onRemove}
      dragHandle={dragHandle}
    >
      {rendered}
    </TrackedCardFrame>
  );
}
