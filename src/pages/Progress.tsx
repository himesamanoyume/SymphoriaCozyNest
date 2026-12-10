import { useMemo, useState } from "react";
import {
  AVAL_LABEL,
  candidatesFor,
  FACILITY_BY_ID,
  facilities,
  gradeSlot,
  LABOR_NAME,
  petImage,
  TALENT_BY_ID,
  WANT_LABEL,
} from "../logic";
import { useProgress } from "../store";
import type { TrackedFacility } from "../types";
import Combobox from "../components/Combobox";

const CAT_ORDER = ["production", "collection", "farm", "hatch"] as const;
const CAT_NAME: Record<string, string> = {
  production: "加工",
  collection: "采集",
  farm: "耕作",
  hatch: "孵化",
};

interface Props {
  world: { level: number; bonus: number };
}

export default function Progress({ world }: Props) {
  const prog = useProgress();
  const [ioOpen, setIoOpen] = useState(false);
  const [ioText, setIoText] = useState("");
  const [ioHint, setIoHint] = useState("—");

  const counts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const it of prog.items) m[it.fac] = (m[it.fac] ?? 0) + 1;
    return m;
  }, [prog.items]);

  const stats = useMemo(() => {
    let doneFac = 0;
    let petSlots = 0;
    let doneSlots = 0;
    for (const it of prog.items) {
      const fac = FACILITY_BY_ID.get(it.fac);
      if (!fac) continue;
      const slotKeys = fac.slots ? fac.slots.map((s) => s.key) : [null];
      const laborOf = (key: string | null) =>
        fac.slots ? fac.slots.find((s) => s.key === key)?.labor ?? fac.labor! : fac.labor!;
      const wantOf = (key: string | null) =>
        fac.slots ? fac.slots.find((s) => s.key === key)?.want ?? fac.want : fac.want;

      let allOk = true;
      for (const key of slotKeys) {
        const cands = candidatesFor(fac, laborOf(key), wantOf(key), fac.prefer, world.bonus);
        const slot = it.slots.find((s) => (s.key ?? "") === (key ?? ""));
        if (!slot) continue;
        const g = gradeSlot(cands, slot, world.bonus);
        petSlots++;
        if (g.ok) doneSlots++;
        else allOk = false;
      }
      if (allOk) doneFac++;
    }
    return { doneFac, totalFac: prog.items.length, petSlots, doneSlots };
  }, [prog.items, world.bonus]);

  const pct = stats.petSlots ? Math.round((stats.doneSlots / stats.petSlots) * 100) : 0;

  const exportJSON = () => {
    const txt = JSON.stringify(prog.items, null, 1);
    setIoText(txt);
    setIoOpen(true);
    setIoHint(`已生成 ${txt.length} 字符，下方全选复制即可`);
    navigator.clipboard?.writeText(txt).then(
      () => setIoHint(`已复制到剪贴板（${txt.length} 字符）`),
      () => setIoHint("自动复制失败，请手动全选复制")
    );
  };

  const importJSON = () => {
    setIoText("");
    setIoOpen(true);
    setIoHint("把导出的 JSON 粘贴进来，再点「确认导入」");
  };

  const confirmImport = () => {
    try {
      const v = JSON.parse(ioText);
      if (!Array.isArray(v)) throw new Error("顶层不是数组");
      const ok = v.every(
        (e: unknown) =>
          !!e &&
          typeof e === "object" &&
          typeof (e as TrackedFacility).fac === "string" &&
          FACILITY_BY_ID.has((e as TrackedFacility).fac) &&
          Array.isArray((e as TrackedFacility).slots)
      );
      if (!ok) throw new Error("有未知设施或结构不符");
      prog.replaceAll(v as TrackedFacility[]);
      setIoHint(`导入成功：共 ${v.length} 个设施`);
    } catch (e) {
      setIoHint(`导入失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const loadDemo = () => {
    prog.replaceAll([
      { uid: "d1", fac: "20201", slots: [{ key: null, pet: "500214", score: "66", talent: "300303", lv: 3 }] },
      { uid: "d2", fac: "130031", slots: [{ key: null, pet: "500713", score: "", talent: "200301", lv: 3 }] },
      { uid: "d3", fac: "30231", slots: [{ key: null, pet: "500117", score: "75", talent: "500102", lv: 3 }] },
      {
        uid: "d4",
        fac: "20171",
        slots: [
          { key: "plant", pet: "500516", score: "65", talent: "100103", lv: 3 },
          { key: "water", pet: "500097", score: "70", talent: "100203", lv: 3 },
          { key: "harvest", pet: "500516", score: "60", talent: "100103", lv: 3 },
        ],
      },
    ]);
  };

  return (
    <>
      <p className="lede">
        按你<b>实际建好的设施</b>逐个记录。选奇波、填资质与天赋，达到该世界等级的理论上界即显示「毕业」。
        记录只存在本浏览器，可用「导出」备份。
      </p>

      <div className="stats">
        <div className="stat">
          <span className="stat-value">{stats.doneFac}</span>
          <span className="stat-label">已毕业设施</span>
        </div>
        <div className="stat">
          <span className="stat-value">{stats.totalFac}</span>
          <span className="stat-label">已添加设施</span>
        </div>
        <div className="stat">
          <span className="stat-value">{stats.petSlots}</span>
          <span className="stat-label">奇波位</span>
        </div>
        <div className="bar">
          <i style={{ width: `${pct}%` }} />
        </div>
        <div className="stats-actions">
          <button type="button" onClick={loadDemo}>载入示例</button>
          <button type="button" onClick={exportJSON}>导出进度</button>
          <button type="button" onClick={importJSON}>导入进度</button>
          <button type="button" className="danger" onClick={() => confirm("清空所有记录？") && prog.clear()}>
            清空
          </button>
        </div>
      </div>

      {ioOpen && (
        <div className="io-panel">
          <div className="io-head">
            <span>进度数据（JSON）</span>
            <button type="button" onClick={() => setIoOpen(false)}>关闭</button>
          </div>
          <textarea
            value={ioText}
            onChange={(e) => setIoText(e.target.value)}
            spellCheck={false}
            placeholder="在这里粘贴导出的 JSON"
          />
          <div className="io-foot">
            <span>{ioHint}</span>
            <button type="button" onClick={confirmImport}>确认导入</button>
          </div>
        </div>
      )}

      <div className="tracker-layout">
        <aside className="picker">
          {CAT_ORDER.map((cat) => {
            const list = facilities.filter((f) => f.cat === cat);
            if (!list.length) return null;
            return (
              <div key={cat} className="picker-group">
                <div className="picker-head">{CAT_NAME[cat]}</div>
                <div className="picker-list">
                  {list.map((f) => {
                    const used = counts[f.id] ?? 0;
                    const full = used >= f.limit;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        className="picker-item"
                        disabled={full}
                        onClick={() =>
                          prog.add(
                            f.id,
                            f.slots ? f.slots.map((s) => s.key) : [null],
                            f.limit
                          )
                        }
                      >
                        <span>{f.name}</span>
                        <span className="picker-count">
                          <b>{used}</b>/{f.limit}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </aside>

        <div className="tracker-cards">
          {!prog.items.length && (
            <div className="empty">
              左侧点一个设施即可添加卡片。
              <br />
              选好奇波、填入资质与天赋，达到理论上限就显示「毕业」。
            </div>
          )}
          {prog.items.map((it) => (
            <TrackedCard
              key={it.uid}
              item={it}
              index={prog.items.filter((x) => x.fac === it.fac).indexOf(it) + 1}
              world={world}
              onRemove={() => prog.remove(it.uid)}
              onPatch={(slotKey, patch) => prog.updateSlot(it.uid, slotKey, patch)}
            />
          ))}
        </div>
      </div>
    </>
  );
}

function TrackedCard({
  item,
  index,
  world,
  onRemove,
  onPatch,
}: {
  item: TrackedFacility;
  index: number;
  world: { level: number; bonus: number };
  onRemove: () => void;
  onPatch: (slotKey: string | null, patch: Record<string, unknown>) => void;
}) {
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
            {label.label}
            <span>{cands.length} 种候选</span>
          </div>
        )}

        <div className="t-pet">
          {cand && <img src={petImage(cand.pet.id)} alt={cand.pet.name} loading="lazy" />}
          <Combobox
            className="t-pet-combo"
            value={cand?.pet.id ?? ""}
            options={cands.map((c) => ({
              value: c.pet.id,
              label: c.pet.name,
              icon: petImage(c.pet.id),
              hint: `${AVAL_LABEL[c.pet.avail]} · 资质 ${c.score}`,
            }))}
            onChange={(v) => {
              const next = cands.find((c) => c.pet.id === v);
              onPatch(key, { pet: v, talent: next?.talent?.id ?? "" });
            }}
            placeholder="选择奇波"
          />
        </div>

        <div className="t-target">
          理论：<b>{cand?.pet.name ?? "—"}</b> · 资质上界 <b>{g.need}</b> · 天赋{" "}
          <b>{cand?.talent?.name ?? "—"}</b>
        </div>

        <div className="t-inputs">
          <label>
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
          <label>
            天赋
            <Combobox
              className="t-talent-combo"
              value={slot.talent}
              options={talentOptions.map((t) => ({
                value: t!.id,
                label: t!.name,
                hint: `${t!.pct[2]}%`,
              }))}
              onChange={(v) => onPatch(key, { talent: v })}
              emptyLabel="未选"
              placeholder="选择天赋"
            />
          </label>
          <label>
            等级
            <Combobox
              className="t-lv-combo"
              value={String(slot.lv)}
              options={[
                { value: "1", label: "1 蓝" },
                { value: "2", label: "2 紫" },
                { value: "3", label: "3 金" },
              ]}
              onChange={(v) => onPatch(key, { lv: Number(v) })}
            />
          </label>
        </div>

        {g.ok ? (
          <div className="t-gap ok">✓ 这一位已毕业</div>
        ) : (
          g.reasons.length > 0 && <div className="t-gap">未毕业：{g.reasons.join("；")}</div>
        )}
      </div>
    );
  });

  return (
    <article className={`t-card ${allOk ? "done" : ""}`}>
      <header className="t-head">
        <span className="t-name">{fac.name}</span>
        <span className="t-index">#{index}</span>
        <span className={`t-status ${allOk ? "ok" : "no"}`}>{allOk ? "已毕业" : "未毕业"}</span>
        <button type="button" className="t-close" onClick={onRemove} title="移除">
          ×
        </button>
      </header>
      <div className="t-body">{rendered}</div>
    </article>
  );
}
