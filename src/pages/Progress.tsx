import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { candidatesFor, FACILITY_BY_ID, facilities, gradeSlot } from "../logic";
import { useProgress } from "../store";
import FacilityCard from "../components/FacilityCard";
import { EggNote, HeroNote, PetNote, pityEggs, type NotebookData } from "../components/NotebookCards";
import { heroGoalGaps, petGoalGaps } from "../logic/notebookGoals";
import { appendNotes, blankHeroGoal, blankPetGoal, decodeNotebook, noteId, replaceNotes, useNotes } from "../notebook";
import { loadHeroSkills, loadLoadout } from "../logic/loadout";
import { loadPetBuildData } from "../logic/petBuild";
import { loadPetSkills } from "../logic/team";
import { loadSoulessence } from "../logic/soulessence";
import { confirmAction } from "../ui/feedback";
import { useStoreValue } from "../stores/persist";
import { facilityKey, noteKey } from "../stores/notebookOrder";
import { distributeColumns, ensureLayout, moveLayout, noteLayoutStore } from "../stores/notebookLayout";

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
  const { items: progressItems, remove: removeFacility, updateSlot: updateFacility } = prog;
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
  const layout = useStoreValue(noteLayoutStore);
  const [columnCount, setColumnCount] = useState(1);
  const gridRef = useRef<HTMLDivElement>(null);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ key: string; before: boolean } | null>(null);
  const [zoneRect, setZoneRect] = useState<{ left: number; width: number; top: number } | null>(null);
  const [activeZone, setActiveZone] = useState<"up" | "down" | null>(null);
  const scrollRaf = useRef<number | null>(null);
  const scrollSpeed = useRef(8);
  const scrollDirection = useRef<1 | -1>(1);

  const stopScroll = useCallback(() => {
    if (scrollRaf.current !== null) cancelAnimationFrame(scrollRaf.current);
    scrollRaf.current = null;
  }, []);

  const startScroll = useCallback((direction: 1 | -1) => {
    scrollDirection.current = direction;
    if (scrollRaf.current !== null) return;
    const step = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const next = Math.max(0, Math.min(max, window.scrollY + scrollDirection.current * scrollSpeed.current));
      if (Math.abs(next - window.scrollY) < 1) {
        scrollRaf.current = null;
        return;
      }
      window.scrollTo(0, next);
      scrollRaf.current = requestAnimationFrame(step);
    };
    scrollRaf.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => () => stopScroll(), [stopScroll]);

  const scrollFromZone = (zone: "up" | "down") => (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const depth =
      zone === "up"
        ? (rect.bottom - event.clientY) / Math.max(1, rect.height)
        : (event.clientY - rect.top) / Math.max(1, rect.height);
    scrollSpeed.current = 4 + Math.min(1, Math.max(0, depth)) * 22;
    setActiveZone(zone);
    setDropTarget(null);
    startScroll(zone === "up" ? -1 : 1);
  };

  const leaveZone = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node)) return;
    stopScroll();
    setActiveZone(null);
  };

  useLayoutEffect(() => {
    const element = gridRef.current;
    if (!element) return;
    const update = () => {
      const width = element.clientWidth;
      setColumnCount(Math.max(1, Math.min(6, Math.floor((width + 10) / 310))));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    ensureLayout(notebook.map((note) => note.id), progressItems.map((item) => item.uid), columnCount);
  }, [notebook, progressItems, columnCount]);

  const dragHandleFor = useCallback((key: string) => ({
    onDragStart: (event: DragEvent<HTMLSpanElement>) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", key);
      const rect = gridRef.current?.getBoundingClientRect();
      const topbarBottom = document.querySelector<HTMLElement>(".topbar")?.getBoundingClientRect().bottom ?? 0;
      setZoneRect(rect ? { left: rect.left, width: rect.width, top: topbarBottom } : null);
      setDragKey(key);
    },
    onDragEnd: () => {
      setDragKey(null);
      setDropTarget(null);
      setZoneRect(null);
      setActiveZone(null);
      stopScroll();
    },
  }), [stopScroll]);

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

  const cardByKey = useMemo(() => {
    const cards = new Map<string, ReactNode>();

    for (const note of notebook) {
      const key = noteKey(note.id);
      if (note.kind === "egg") {
        cards.set(key, <EggNote note={note} dragHandle={dragHandleFor(key)} />);
      } else if (noteData) {
        cards.set(
          key,
          note.kind === "pet"
            ? <PetNote note={note} data={noteData} dragHandle={dragHandleFor(key)} />
            : <HeroNote note={note} data={noteData} dragHandle={dragHandleFor(key)} />,
        );
      }
    }

    for (const item of progressItems) {
      const key = facilityKey(item.uid);
      cards.set(
        key,
        <FacilityCard
          item={item}
          index={progressItems.filter((x) => x.fac === item.fac).indexOf(item) + 1}
          world={world}
          onRemove={() => removeFacility(item.uid)}
          onPatch={(slotKey, patch) => updateFacility(item.uid, slotKey, patch)}
          dragHandle={dragHandleFor(key)}
        />,
      );
    }

    return cards;
  }, [notebook, noteData, progressItems, world, dragHandleFor, removeFacility, updateFacility]);

  const displayColumns = useMemo(() => {
    const noteKeys = notebook.map((note) => noteKey(note.id));
    const facilityKeys = progressItems.map((item) => facilityKey(item.uid));
    const valid = new Set([...noteKeys, ...facilityKeys]);

    if (layout.length === columnCount) {
      const seen = new Set<string>();
      const columns = layout.map((column) =>
        column.filter((key) => {
          if (!valid.has(key) || seen.has(key)) return false;
          seen.add(key);
          return true;
        }),
      );
      const missingNotes = noteKeys.filter((key) => !seen.has(key));
      const missingFacilities = facilityKeys.filter((key) => !seen.has(key));
      if (missingNotes.length) columns[0] = [...missingNotes, ...columns[0]];
      if (missingFacilities.length) columns[columns.length - 1].push(...missingFacilities);
      return columns;
    }

    const keys = (layout.length ? layout.flat() : []).filter((key) => valid.has(key));
    for (const key of [...noteKeys, ...facilityKeys]) if (!keys.includes(key)) keys.push(key);
    return distributeColumns(keys, columnCount);
  }, [layout, columnCount, notebook, progressItems]);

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
          <button type="button" className="danger" onClick={() => {
            void confirmAction({
              title: "清空精灵笔记？",
              message: "设施、孵蛋与培养记录都会移除。",
              confirmLabel: "清空",
              danger: true,
            }).then((ok) => {
              if (!ok) return;
              replaceNotes([]);
              prog.clear();
            });
          }}>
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

        <div className="tracker-cards" ref={gridRef}>
          {!prog.items.length && !notebook.length && (
            <div className="empty">从左侧添加孵蛋、培养目标或设施，也可以从毕业搭配与毕业牛马导入。</div>
          )}
          {!noteData && notebook.some(n => n.kind !== 'egg') && (
            <div className="empty">{noteError ? `培养数据加载失败：${noteError}` : '正在加载培养资料…'}</div>
          )}
          {dragKey && zoneRect && (
            <>
              <div
                className={`drag-scroll-zone up ${activeZone === "up" ? "is-active" : ""}`}
                style={{ left: zoneRect.left, width: zoneRect.width, top: zoneRect.top }}
                onDragEnter={scrollFromZone("up")}
                onDragOver={scrollFromZone("up")}
                onDragLeave={leaveZone}
                onDrop={(event) => {
                  event.preventDefault();
                  stopScroll();
                  setActiveZone(null);
                  setDragKey(null);
                  setZoneRect(null);
                }}
              >
                <span>↑ 悬停向上滚动</span>
              </div>
              <div
                className={`drag-scroll-zone down ${activeZone === "down" ? "is-active" : ""}`}
                style={{ left: zoneRect.left, width: zoneRect.width, bottom: 0 }}
                onDragEnter={scrollFromZone("down")}
                onDragOver={scrollFromZone("down")}
                onDragLeave={leaveZone}
                onDrop={(event) => {
                  event.preventDefault();
                  stopScroll();
                  setActiveZone(null);
                  setDragKey(null);
                  setZoneRect(null);
                }}
              >
                <span>↓ 悬停向下滚动</span>
              </div>
            </>
          )}
          <div className="tracker-columns">
            {displayColumns.map((column, columnIndex) => (
              <div className="tracker-column" key={columnIndex}>
                {column.map((key) => {
                  const drop = dropTarget?.key === key ? (dropTarget.before ? "drop-before" : "drop-after") : "";
                  return (
                    <div
                      key={key}
                      data-key={key}
                      className={`note-sortable ${dragKey === key ? "is-dragging" : ""} ${drop}`}
                      onDragEnter={(event) => {
                        if (!dragKey || dragKey === key) return;
                        event.preventDefault();
                        const rect = event.currentTarget.getBoundingClientRect();
                        setDropTarget({ key, before: event.clientY < rect.top + rect.height / 2 });
                      }}
                      onDragOver={(event) => {
                        if (!dragKey || dragKey === key) return;
                        event.preventDefault();
                        const rect = event.currentTarget.getBoundingClientRect();
                        setDropTarget({ key, before: event.clientY < rect.top + rect.height / 2 });
                      }}
                      onDragLeave={(event) => {
                        if (event.currentTarget.contains(event.relatedTarget as Node)) return;
                        setDropTarget((target) => (target?.key === key ? null : target));
                      }}
                      onDrop={(event) => {
                        event.preventDefault();
                        if (!dragKey || dragKey === key) {
                          setDragKey(null);
                          setDropTarget(null);
                          return;
                        }
                        const before = dropTarget?.key === key ? dropTarget.before : true;
                        moveLayout(dragKey, key, before);
                        setDragKey(null);
                        setDropTarget(null);
                        setZoneRect(null);
                        setActiveZone(null);
                        stopScroll();
                      }}
                    >
                      {cardByKey.get(key)}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
