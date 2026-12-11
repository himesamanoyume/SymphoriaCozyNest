import { useEffect, useMemo, useState } from "react";
import {
  AVAL_LABEL,
  candidatesFor,
  LABOR_ICON,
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
import TrackedCardFrame from "../components/TrackedCard";
import { EggNote, HeroNote, PetNote, heroGoalGaps, petGoalGaps, pityEggs, type NotebookData } from "../components/NotebookCards";
import { appendNotes, blankHeroGoal, blankPetGoal, decodeNotebook, noteId, replaceNotes, useNotes } from "../notebook";
import { loadHeroSkills, loadLoadout } from "../logic/loadout";
import { loadPetBuildData } from "../logic/petBuild";
import { loadPetSkills } from "../logic/team";
import { loadSoulessence } from "../logic/soulessence";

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
  const notebook = useNotes();
  const [noteData, setNoteData] = useState<NotebookData>();
  const [noteError, setNoteError] = useState("");
  useEffect(() => {
    let active = true;
    Promise.all([loadLoadout(), loadHeroSkills(), loadPetSkills(), loadPetBuildData(), loadSoulessence()])
      .then(([loadout, heroes, pets, cultivation, souls]) => { if (active) setNoteData({ loadout, heroes, pets, cultivation, souls }); })
      .catch(error => { if (active) setNoteError(String(error)); });
    return () => { active = false; };
  }, []);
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

  const noteStats = useMemo(() => {
    const result = { eggs: 0, atPity: 0, petGoals: 0, heroGoals: 0, donePets: 0, doneHeroes: 0 };
    for (const note of notebook) {
      if (note.kind === 'egg') {
        result.eggs++;
        const egg = pityEggs.find(e => e.id === note.eggId);
        if (egg && note.attempts >= egg.limit - 1) result.atPity++;
      } else {
        if (note.kind === 'pet') result.petGoals++;
        else result.heroGoals++;
        if (!noteData) continue;
        const { gaps, hasTarget } = note.kind === 'pet' ? petGoalGaps(note, noteData) : heroGoalGaps(note, noteData);
        if (!hasTarget || gaps.length) continue;
        if (note.kind === 'pet') result.donePets++;
        else result.doneHeroes++;
      }
    }
    return result;
  }, [notebook, noteData]);

  const exportJSON = () => {
    const txt = JSON.stringify({ version: 1, facilities: prog.items, notes: notebook }, null, 1);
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
      const v = decodeNotebook(JSON.parse(ioText));
      if (v.notes !== undefined) replaceNotes(v.notes);
      prog.replaceAll(v.facilities);
      setIoHint(`导入成功：${v.facilities.length} 个设施${v.notes ? `、${v.notes.length} 条笔记` : '；保留现有笔记'}`);
    } catch (e) {
      setIoHint(`导入失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <>
      <p className="lede">
        记录孵蛋保底、奇波与角色培养目标，以及<b>实际建好的设施</b>。设施资质与天赋达到理论上界即显示「毕业」。
        所有记录只存在本浏览器，可用「导出笔记」备份。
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
        <div className="stat">
          <span className="stat-value">{noteStats.eggs}</span>
          <span className="stat-label">孵蛋记录</span>
        </div>
        <div className="stat">
          <span className="stat-value">{noteStats.atPity}</span>
          <span className="stat-label">已保底</span>
        </div>
        <div className="stat">
          <span className="stat-value">{noteStats.petGoals}</span>
          <span className="stat-label">奇波目标</span>
        </div>
        <div className="stat">
          <span className="stat-value">{noteStats.donePets}</span>
          <span className="stat-label">已毕业奇波</span>
        </div>
        <div className="stat">
          <span className="stat-value">{noteStats.heroGoals}</span>
          <span className="stat-label">角色目标</span>
        </div>
        <div className="stat">
          <span className="stat-value">{noteStats.doneHeroes}</span>
          <span className="stat-label">已毕业角色</span>
        </div>
        <div className="bar">
          <i style={{ width: `${pct}%` }} />
        </div>
        <div className="stats-actions">
          <button type="button" onClick={exportJSON}>导出笔记</button>
          <button type="button" onClick={importJSON}>导入笔记</button>
          <button type="button" className="danger" onClick={() => confirm("清空设施、孵蛋与培养记录？") && (replaceNotes([]), prog.clear())}>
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
          <div className="picker-group">
            <div className="picker-head">笔记</div>
            <div className="picker-list">
              <button type="button" className="picker-item" onClick={() => appendNotes([{ id: noteId(), kind: 'egg', eggId: '', attempts: 0, obtained: false }])}>
                <span>孵蛋记录</span><span className="picker-add">＋</span>
              </button>
              <button type="button" className="picker-item" onClick={() => appendNotes([{ id: noteId(), kind: 'pet', petId: '', current: blankPetGoal(), target: blankPetGoal() }])}>
                <span>奇波培养目标</span><span className="picker-add">＋</span>
              </button>
              <button type="button" className="picker-item" onClick={() => appendNotes([{ id: noteId(), kind: 'hero', heroId: '', current: blankHeroGoal(), target: blankHeroGoal() }])}>
                <span>角色培养目标</span><span className="picker-add">＋</span>
              </button>
            </div>
          </div>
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
          {!prog.items.length && !notebook.length && (
            <div className="empty">从左侧添加孵蛋、培养目标或设施，也可以从毕业搭配与毕业牛马导入。</div>
          )}
          {!noteData && notebook.some(n => n.kind !== 'egg') && (
            <div className="empty">{noteError ? `培养数据加载失败：${noteError}` : '正在加载培养资料…'}</div>
          )}
          {notebook.map(note => note.kind === 'egg' ? <EggNote key={note.id} note={note} /> : noteData && (
            note.kind === 'pet' ? <PetNote key={note.id} note={note} data={noteData} /> : <HeroNote key={note.id} note={note} data={noteData} />
          ))}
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
    <TrackedCardFrame title={fac.name} icon={!fac.slots && fac.labor ? LABOR_ICON[fac.labor] : undefined}
      index={index} status={{ label: allOk ? "已毕业" : "未毕业", ok: allOk }} onRemove={onRemove}>
      {rendered}
    </TrackedCardFrame>
  );
}
