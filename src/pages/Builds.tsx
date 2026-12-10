import { useEffect, useMemo, useState } from "react";
import {
  loadHeroSkills,
  loadLoadout,
  loadEnemies,
  enemyDefense,
  enemyElements,
  PROFESSION_NAMES,
  SLOT_NAMES,
  type Enemy,
  type Equipment,
  type HeroData,
  type HeroSkillsMap,
  type LoadoutData,
} from "../logic/loadout";
import { computeMainStats, computeStats, type BuildSelection, type StatBundle } from "../logic/stats";
import { parseSkill, type ParsedSkill } from "../logic/skills";
import { computeDamage, computeHeal, DEFAULT_TARGET, elementAdvantage, mergeTeamMods, type TargetProfile } from "../logic/damage";
import {
  elementsFromTags,
  loadPetSkills,
  petTeamBuffs,
  type PetSkillsMap,
} from "../logic/team";
import { collectTeamContext, solveTeam } from "../logic/teamSolve";
import Combobox from "../components/Combobox";
import Term from "../components/Term";
import PetBuildCard from "../components/PetBuildCard";
import { loadPetBuildData, type PetBuild, type PetBuildData } from "../logic/petBuild";
import { loadSoulessence, soulSkillText, soulSubstatValue, SOUL_MAX_STAR, type SoulessenceData, type SoulChoice } from "../logic/soulessence";
import { recommendPetBuild } from "../logic/petRecommend";
import { buildOutputActions } from "../logic/outputObjective";
import { attrIcon, MARK_ICON } from "../logic/icons";

const ATTR_ROWS: { id: string; label: string; pct?: boolean }[] = [
  { id: "1", label: "攻击" },
  { id: "3", label: "防御" },
  { id: "5", label: "生命" },
  { id: "7", label: "暴击率", pct: true },
  { id: "8", label: "暴击伤害", pct: true },
  { id: "229", label: "超限强度" },
  { id: "231", label: "超限会心", pct: true },
  { id: "230", label: "破韧值" },
  { id: "21", label: "伤害增幅", pct: true },
  { id: "29", label: "防御穿透", pct: true },
  { id: "107", label: "固定穿透" },
];

interface Member {
  heroId: string;
  level: number;
  grade: number;
  pet: string | null;
  petBuild?: PetBuild;
  equipment: (BuildSelection["equipment"][number])[];
  soul?: SoulChoice | null;
}

function newMember(heroId: string): Member {
  return {
    heroId,
    level: 100,
    grade: 0,
    pet: null,
    equipment: [null, null, null, null, null],
  };
}

function fmt(v: number, pct?: boolean) {
  if (!Number.isFinite(v)) return "—";
  if (pct) return `${(v / 100).toFixed(2)}%`;
  return Math.round(v).toLocaleString("zh-CN");
}

export default function Builds() {
  const [data, setData] = useState<LoadoutData | null>(null);
  const [skillsMap, setSkillsMap] = useState<HeroSkillsMap | null>(null);
  const [petMap, setPetMap] = useState<PetSkillsMap | null>(null);
  const [petBuildData, setPetBuildData] = useState<PetBuildData | null>(null);
  const [soulData, setSoulData] = useState<SoulessenceData | null>(null);
  const [enemies, setEnemies] = useState<Enemy[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const [team, setTeam] = useState<Member[] | null>(null);
  const active = 0;
  const [skillLevels, setSkillLevels] = useState<Record<string, number>>({});
  const [target, setTarget] = useState<TargetProfile>(DEFAULT_TARGET);
  const [enemyId, setEnemyId] = useState("");
  const [enemyLevel, setEnemyLevel] = useState(60);
  const [objectiveKey, setObjectiveKey] = useState("overall");
  const [solving, setSolving] = useState(false);
  const [solveMsg, setSolveMsg] = useState("");
  const [teamResult, setTeamResult] = useState<{ score: number; heroScore: number; petScore: number; coverage: number; team: Member[]; objectiveKey: string; parsed: ParsedSkill[]; targetKey: string } | null>(null);
  const [solveError, setSolveError] = useState("");

  useEffect(() => {
    Promise.all([loadLoadout(), loadHeroSkills(), loadPetSkills(), loadEnemies(), loadPetBuildData(), loadSoulessence()])
      .then(([l, s, p, e, builds, souls]) => {
        setData(l);
        setSkillsMap(s);
        setPetMap(p);
        setPetBuildData(builds);
        setSoulData(souls);
        setEnemies(e);
        const first = l.heroes.find((h) => h.id === "107001")?.id ?? l.heroes[0]?.id ?? "";
        setTeam([newMember(first), newMember(""), newMember("")]);
        const def = e.find((x) => x.name === "迅狼") ?? e[0];
        if (def) setEnemyId(def.id);
      })
      .catch((e) => setErr(String(e)));
  }, []);

  const petOptions = useMemo(() => {
    if (!petMap) return [];
    return Object.entries(petMap)
      .map(([id, p]) => ({ value: id, label: p.name, hint: p.element, icon: `/pets/${id}.webp` }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
  }, [petMap]);

  /* ---------- 团队增益 ---------- */
  const ctx = useMemo(() => {
    if (!petMap || !team || !data || !skillsMap) {
      return {
        bundles: [] as StatBundle[],
        mods: {},
        modEntries: [],
        marks: {} as Record<string, number>,
        markSources: [],
      };
    }
    return collectTeamContext(data, team, petMap, skillsMap, active, petBuildData ?? undefined, soulData);
  }, [petMap, team, data, skillsMap, active, petBuildData, soulData]);

  const extraBundles: StatBundle[] = ctx.bundles;

  /** 属性 id → 名称与单位（百分比 / 固定值） */
  const attrIndex = useMemo(() => {
    const m = new Map<string, { name: string; pct: boolean }>();
    for (const a of data?.attributes ?? []) m.set(a.id, { name: a.name, pct: a.groupType === 0 || a.groupType === 2 });
    return m;
  }, [data]);

  const fmtAttr = (id: string, v: number) => {
    const meta = attrIndex.get(id);
    const pct = meta ? meta.pct : !id.startsWith("2");
    const name = meta?.name ?? id;
    const value = (pct ? v / 100 : v).toLocaleString("zh-CN", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
    return `${name} ${value}${pct ? "%" : " 点"}`;
  };

  /** 主控元素（判断奇波/队友的「X属性搭档」是否适用） */
  const mainElements = useMemo(
    () => elementsFromTags(team ? skillsMap?.[team[active].heroId]?.tags : undefined),
    [skillsMap, team, active]
  );

  const hero: HeroData | null = useMemo(() => {
    if (!data || !team) return null;
    return data.heroes.find((h) => h.id === team[active].heroId) ?? null;
  }, [data, team, active]);

  const stats = useMemo(
    () =>
      data && hero && team
        ? computeStats(
            data,
            hero,
            {
              level: team[active].level,
              favorability: 1,
              grade: team[active].grade,
              equipment: team[active].equipment,
              soul: team[active].soul,
            },
            extraBundles,
            soulData
          )
        : null,
    [data, hero, team, active, extraBundles, soulData]
  );

  /** 每名角色各自的套装与词条（只算自己的装备，不叠队友增益） */
  const memberStats = useMemo(
    () => (team && data ? team.map((m) => {
      const h = data.heroes.find((x) => x.id === m.heroId);
      return h
        ? computeStats(data, h, { level: m.level, favorability: 1, grade: m.grade, equipment: m.equipment, soul: m.soul }, [], soulData)
        : null;
    }) : []),
    [data, team, soulData]
  );
  const affixEffect = (ms: (typeof memberStats)[number]) =>
    ms?.effects.filter((e) => e.source === "装备词条") ?? [];

  const teamMods = mergeTeamMods(ctx.mods, stats?.selfMods);

  const heroSkills = skillsMap?.[team?.[active]?.heroId ?? ""];

  const parsed: ParsedSkill[] = useMemo(() => {
    if (!heroSkills) return [];
    return heroSkills.skills
      .map((skill) => {
        const maxLv = skill.levels[skill.levels.length - 1]?.level ?? 1;
        const lv = skillLevels[skill.id] ?? maxLv;
        const rec = skill.levels.find((l) => l.level === lv) ?? skill.levels[0];
        if (!rec) return null;
        return parseSkill(skill, rec.description, lv);
      })
      .filter((x): x is ParsedSkill => !!x && (x.damage.length > 0 || x.heal.length > 0));
  }, [heroSkills, skillLevels]);

  const objectives = useMemo(() => {
    const list: { key: string; label: string; hint: string; component: (typeof parsed)[number]["damage"][number] }[] = [];
    for (const p of parsed) {
      for (const d of p.damage) {
        const type = d.type === "overload" ? "超限" : d.type === "true" ? "真伤" : "常规";
        list.push({
          key: `${p.id}|${d.key}`,
          label: `${p.title} · ${d.name} ${d.ratio}%`,
          hint: `${type} · ${d.element}`,
          component: d,
        });
      }
    }
    return list;
  }, [parsed]);

  const defaultObjective = hero?.id === "107001"
    ? objectives.find(({ component: d }) => d.category === "重击" && d.element === "风" && !d.requiredMarks)
    : undefined;
  const activeObjective = objectives.find((o) => o.key === objectiveKey) ?? defaultObjective ?? objectives[0] ?? null;

  const enemy = enemies.find((e) => e.id === enemyId) ?? null;
  const enemyEls = enemy ? enemyElements(enemy) : [];
  const enemyDef = enemy ? enemyDefense(enemy, enemyLevel) : target.defense;
  const targetKey = JSON.stringify([enemyId, enemyLevel, target]);
  const overall = objectiveKey === "overall";
  const outputActions = useMemo(() => buildOutputActions(parsed), [parsed]);
  const displayedResult = teamResult?.team === team && teamResult.objectiveKey === objectiveKey && teamResult.parsed === parsed && teamResult.targetKey === targetKey
    ? teamResult : null;

  /** 只看当前伤害段本身的消耗，普通重击不继承超限段的印记需求。 */
  const requiredMarks = overall ? {} : activeObjective?.component.requiredMarks ?? {};

  /** 按当前敌人 + 该技能段的元素，生成目标参数（含克制层数） */
  function targetFor(component: { element: string }): TargetProfile {
    if (!enemy) return { ...target, advantage: 0 };
    return {
      ...target,
      level: enemyLevel,
      defense: enemyDefense(enemy, enemyLevel),
      advantage: elementAdvantage(component.element, enemyElements(enemy)),
    };
  }

  async function runSolve() {
    if (!activeObjective || !data || !hero || !team || !petMap || !skillsMap) return;
    setSolving(true);
    setTeamResult(null);
    setSolveError("");
    setSolveMsg("准备中…");
    await new Promise((r) => setTimeout(r, 30));
    try {
      const objective = activeObjective.component;
      const suggestionsFor = (isPartner: boolean) => petBuildData ? Object.fromEntries(Object.entries(petMap).flatMap(([id, pet]) => {
        const profile = petBuildData.pets[id];
        if (!profile) return [];
        const stage = profile.stage;
        if (stage && stage !== "成熟期" && stage !== "超限体") return [];
        return [[id, recommendPetBuild(petBuildData, profile, pet, objective, { elements: mainElements, isPartner }, undefined, !overall, overall ? outputActions : undefined)]];
      })) : {};
      const partnerSuggestions = suggestionsFor(true);
      const teammateSuggestions = suggestionsFor(false);
      const out = solveTeam({
        data,
        petMap,
        petBuildData: petBuildData ?? undefined,
        soulData: soulData ?? undefined,
        currentTeam: team,
        petSuggestions: team.map((_, i) => i === active ? partnerSuggestions : teammateSuggestions),
        heroSkills: skillsMap,
        hero,
        mainIndex: active,
        component: activeObjective.component,
        target: targetFor(activeObjective.component),
        output: overall ? { actions: outputActions, enemyElements: enemyEls } : undefined,
        refinePets: 8,
        requiredMarks,
        onlyMatched: false,
        level: team[active].level,
        grade: team[active].grade,
        beamWidth: 28,
        passes: 2,
        onProgress: (m) => setSolveMsg(m),
      });
      setTeam(out.team);
      setTeamResult({ score: out.score, heroScore: out.heroScore, petScore: out.petScore, coverage: out.coverage, team: out.team, objectiveKey, parsed, targetKey });
    } catch (error) {
      setSolveError(String(error));
    } finally {
      setSolving(false);
      setSolveMsg("");
    }
  }

  function patchMember(index: number, patch: Partial<Member>) {
    setTeam((t) => {
      if (!t || (patch.heroId && t.some((m, i) => i !== index && m.heroId === patch.heroId))) return t;
      return t.map((m, i) => (i === index ? { ...m, ...patch } : m));
    });
  }

  function setEquip(mi: number, slot: number, id: string) {
    setTeam((t) => {
      if (!t) return t;
      const m = t[mi];
      const eq = data?.equipment.find((e) => e.id === id);
      const equipment = [...m.equipment];
      equipment[slot - 1] = id
        ? { id, level: eq?.maxLevel ?? 15, star: eq?.maxStar ?? 6, quality: eq?.quality?.length ?? 5 }
        : null;
      return t.map((x, i) => (i === mi ? { ...x, equipment } : x));
    });
  }

  function patchEquip(mi: number, slot: number, patch: Partial<{ level: number; star: number; quality: number }>) {
    setTeam((t) => {
      if (!t) return t;
      const m = t[mi];
      const cur = m.equipment[slot - 1];
      if (!cur) return t;
      const equipment = [...m.equipment];
      equipment[slot - 1] = { ...cur, ...patch };
      return t.map((x, i) => (i === mi ? { ...x, equipment } : x));
    });
  }

  function setSoul(mi: number, id: string, patch?: Partial<SoulChoice>) {
    setTeam((t) => {
      if (!t) return t;
      const item = id ? soulData?.items[id] : null;
      const current = t[mi].soul;
      const soul = id && item
        ? {
            id,
            level: Math.min(item.maxLevel, current?.level ?? item.maxLevel),
            star: Math.min(SOUL_MAX_STAR, current?.star ?? soulData?.maxStar ?? SOUL_MAX_STAR),
            ...patch,
          }
        : undefined;
      return t.map((x, i) => (i === mi ? { ...x, soul } : x));
    });
  }

  function h2prof(heroId: string): string {
    const hero = data?.heroes.find((h) => h.id === heroId);
    return (hero && PROFESSION_NAMES[hero.profession]) || "";
  }

  function equipOptions(slot: number): Equipment[] {
    if (!data) return [];
    const list = data.equipment.filter((e) => e.slot === slot);
    const rarity = (e: Equipment) => Number((e.rarityLabel || "").replace(/[^\d]/g, "")) || 0;
    return [...list].sort((a, b) => rarity(b) - rarity(a) || a.name.localeCompare(b.name, "zh-CN"));
  }

  if (err) return <div className="empty">数据加载失败：{err}</div>;
  if (!data || !skillsMap || !petMap || !team || !soulData) return <div className="empty">正在加载装备、角色、奇波与灵子数据…</div>;

  const heroName = (id: string) => skillsMap[id]?.name || data.heroes.find((h) => h.id === id)?.name || "—";

  const petDamageDeltas = team.map((m, mi) => {
    if (overall || !m.heroId || !m.pet || !hero || !stats || !activeObjective) return null;
    const without = team.map((member, i) => i === mi ? { ...member, pet: null } : member);
    const context = collectTeamContext(data, without, petMap, skillsMap, active, petBuildData ?? undefined, soulData);
    const main = team[active];
    const baseline = computeStats(data, hero, { ...main, favorability: 1, soul: main.soul }, context.bundles, soulData);
    const component = activeObjective.component;
    const t = targetFor(component);
    const before = computeDamage(component, baseline.totals, main.level, t, mergeTeamMods(context.mods, baseline.selfMods)).expected;
    const after = computeDamage(component, stats.totals, main.level, t, teamMods).expected;
    return after - before;
  });

  const renderMember = (m: Member, mi: number, selectionOnly = false) => {
    const ms = memberStats[mi];
    const mh = data.heroes.find((h) => h.id === m.heroId);
            return (
              <div key={mi} className={`member-card ${mi === active ? "active" : ""}`}>
                <div className="member-head">
                  <span className="member-role">{mi === 0 ? "主控" : `队友 ${mi}`}</span>
                  {!selectionOnly && mi === active && (
                    <>
                      {skillsMap[m.heroId]?.avatar && <img className="member-avatar" src={skillsMap[m.heroId].avatar!} alt="" />}
                      <b>{heroName(m.heroId)}</b>
                    </>
                  )}
                  {(selectionOnly || mi !== active) && <Combobox
                    className="member-hero"
                    value={m.heroId}
                    options={data.heroes.filter((h) => !team.some((other, i) => i !== mi && other.heroId === h.id)).map((h) => ({
                      value: h.id,
                      label: heroName(h.id),
                      icon: skillsMap[h.id]?.avatar ?? null,
                      hint: PROFESSION_NAMES[h.profession] ?? "",
                      keywords: PROFESSION_NAMES[h.profession] ?? "",
                    }))}
                    onChange={(v) => patchMember(mi, { heroId: v, equipment: [null, null, null, null, null], soul: undefined })}
                    emptyLabel="— 未选择 —"
                    placeholder="选择角色"
                  />}
                  {selectionOnly && mainElements.length > 0 && <span className="member-badge">{mainElements.join(" / ")}</span>}
                </div>

                {!selectionOnly && <>
                <div className="member-meta">
                  <label>等级<input type="number" min={1} max={100} value={m.level} onChange={(e) => patchMember(mi, { level: Number(e.target.value) })} /></label>
                  <span className="grade-label">定弦</span>
                  <div className="grade-grid">
                    {(mh?.grades ?? []).map((g) => (
                      <button
                        key={g.grade}
                        type="button"
                        className={`grade-btn ${m.grade >= g.grade ? "on" : ""}`}
                        onClick={() => patchMember(mi, { grade: m.grade === g.grade ? 0 : g.grade })}
                      >
                        <Term tip={`${g.name}\n${g.description}`}>{g.grade}</Term>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="soul-row">
                  <div className="soul-main">
                    <span className="eq-slot">灵子</span>
                    <Combobox
                      className="eq-combo"
                      value={m.soul?.id ?? ""}
                      options={(() => {
                        const prof = h2prof(m.heroId);
                        return Object.entries(soulData?.items ?? {})
                          .filter(([, s]) => !s.profession || s.profession === "全职业通用" || s.profession === prof)
                          .sort((a, b) => b[1].rarity - a[1].rarity || a[1].name.localeCompare(b[1].name, "zh-CN"))
                          .map(([id, s]) => ({
                            value: id,
                            label: s.name,
                            icon: s.icon,
                            hint: `${s.rarity}星 · ${s.substat?.name ?? ""}`,
                            keywords: `${s.rarity}星 ${s.profession ?? ""} ${s.substat?.name ?? ""}`,
                          }));
                      })()}
                      onChange={(v) => setSoul(mi, v)}
                      emptyLabel="未携带"
                      placeholder="选择灵子"
                    />
                  </div>
                  {m.soul && soulData?.items[m.soul.id] && (() => {
                    const soul = soulData.items[m.soul.id];
                    const sub = soulSubstatValue(soul, m.soul.level);
                    return (
                      <div className="soul-meta">
                        {sub && <span className="soul-chip">{sub.name} {sub.text}</span>}
                        {soul.skill && (
                          <Term tip={soulSkillText(soul, m.soul.star)}>
                            <span className="soul-chip skill">{soul.skill.title} · {m.soul.star} 星</span>
                          </Term>
                        )}
                        <label className="soul-level">等级<input type="number" min={1} max={soul.maxLevel} value={m.soul.level} onChange={(e) => setSoul(mi, m.soul!.id, { level: Number(e.target.value) })} /></label>
                        <div className="soul-stars" role="group" aria-label="灵子技能星级">
                          {Array.from({ length: SOUL_MAX_STAR }, (_, i) => i + 1).map((star) => (
                            <button
                              key={star}
                              type="button"
                              aria-pressed={m.soul!.star >= star}
                              className={m.soul!.star >= star ? "on" : ""}
                              onClick={() => setSoul(mi, m.soul!.id, { star })}
                            >{star}</button>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="eq-grid">
                  {[1, 2, 3, 4, 5].map((slot) => {
                    const choice = m.equipment[slot - 1];
                    const eq = choice ? data.equipment.find((e) => e.id === choice.id) : null;
                    return (
                      <div key={slot} className="eq-line">
                        <div className="eq-main">
                          <span className="eq-slot">{SLOT_NAMES[slot]}</span>
                          <Combobox
                            className="eq-combo"
                            value={choice?.id ?? ""}
                            options={equipOptions(slot).map((o) => ({
                              value: o.id,
                              label: o.name,
                              icon: o.icon ?? null,
                              hint: o.rarityLabel,
                              keywords: o.attributeNames?.join(" ") ?? "",
                            }))}
                            onChange={(v) => setEquip(mi, slot, v)}
                            emptyLabel="未装备"
                            placeholder="选择装备"
                          />
                        </div>
                        <div className="eq-sliders">
                          <label>强化<input type="range" min={0} max={eq?.maxLevel ?? 15} value={choice?.level ?? 0} disabled={!choice} onChange={(e) => patchEquip(mi, slot, { level: Number(e.target.value) })} /><b>{choice?.level ?? 0}</b></label>
                          <label>品阶<input type="range" min={choice ? 1 : 0} max={eq?.quality.length ?? 5} value={choice?.quality ?? 0} disabled={!choice} onChange={(e) => patchEquip(mi, slot, { quality: Number(e.target.value) })} /><b>{choice?.quality ?? 0}</b></label>
                          <label>升星<input type="range" min={0} max={eq?.maxStar ?? 6} value={choice?.star ?? 0} disabled={!choice} onChange={(e) => patchEquip(mi, slot, { star: Number(e.target.value) })} /><b>{choice?.star ?? 0}</b></label>
                        </div>
                        <div className="eq-detail">
                          {choice && eq && mh ? (() => {
                            const mains = computeMainStats(eq, choice, mh.profession);
                            const offElement = mains.filter((m) => {
                              const hit = /^([火风地木冰水雷光暗])属性伤害增幅$/.exec(m.name);
                              return hit && !mainElements.includes(hit[1]);
                            });
                            type Tier = { star: number; level: number; desc: string };
                            const grouped = new Map<string, { name: string; active?: Tier; next?: Tier }>();
                            for (const ref of eq.entries) {
                              const def = data.entries.find((x) => x.id === ref.id && x.level === ref.level);
                              const g = grouped.get(ref.id) ?? { name: def?.name ?? ref.id };
                              const tier: Tier = { star: ref.star, level: ref.level, desc: def?.description ?? "" };
                              if (choice.star >= ref.star) {
                                if (!g.active || ref.star > g.active.star) g.active = tier;
                              } else if (!g.next || ref.star < g.next.star) {
                                g.next = tier;
                              }
                              grouped.set(ref.id, g);
                            }
                            const tiers = [...grouped.values()];
                            return (
                              <>
                                <div className="eq-main-stats">
                                  {mains.map((m) => `${m.name.replace(/%$/, "")} ${m.ratio ? `${(m.total / 100).toFixed(1)}%` : Math.round(m.total).toLocaleString("zh-CN")}`).join(" · ")}
                                  {eq.set ? ` · 套装 ${eq.set.name}` : ""}
                                </div>
                                {offElement.length > 0 && (
                                  <div className="eq-warn">
                                    属性不符：{offElement.map((m) => m.name).join("、")} 对当前主控（{mainElements.join(" / ")}）无效，只作为超限强度等载体；会放弃该属性的其他段。
                                  </div>
                                )}
                                <div className="eq-affixes">
                                  {tiers.map((g) => {
                                    const shown = g.active ?? g.next;
                                    if (!shown) return null;
                                    const tip = g.active
                                      ? `当前 Lv${g.active.level}${g.next ? `；升星 ★${g.next.star} → Lv${g.next.level}` : ""}\n${g.active.desc}`
                                      : `★${g.next!.star} 解锁 Lv${g.next!.level}\n${g.next!.desc}`;
                                    return (
                                      <Term key={g.name} tip={tip}>
                                        <span className={`eq-affix ${g.active ? "on" : "off"}`}>
                                          {g.name} Lv{shown.level}{g.active ? "" : <small>★{shown.star}</small>}
                                        </span>
                                      </Term>
                                    );
                                  })}
                                  {tiers.length === 0 && <span className="muted">无词条</span>}
                                </div>
                              </>
                            );
                          })() : <span className="muted">未装备 · 选择后显示主属性、升星词条与套装</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="member-footer">
                  {m.heroId && ms ? (
                    <>
                      <div className="member-sets">
                        {ms.sets.length === 0 && <span className="muted">未装备套装</span>}
                        {ms.sets.map((s) => (
                          <div key={s.id} className="member-set">
                            <Term tip={s.effects.map((e) => `${e.pieces}件：${e.description}`).join("\n")}>
                              <b>{s.name}</b>
                            </Term>
                            {s.effects.map((e) => (
                              <Term key={e.id} tip={`${s.name} ${e.pieces}件：${e.description}`}>
                                <span className={`set-piece ${e.active ? "on" : ""}`}>
                                  {e.pieces}件{e.active ? " ✓" : ""}
                                </span>
                              </Term>
                            ))}
                          </div>
                        ))}
                      </div>
                      <div className="affix-list">
                        {affixEffect(ms).length === 0 && <span className="muted">没有装备词条</span>}
                        {affixEffect(ms).map((e) => (
                          <Term key={e.name + e.combinedLevel} tip={e.description}>
                            <span className="affix-chip">
                              {e.name} <b>Lv{e.combinedLevel}</b>
                            </span>
                          </Term>
                        ))}
                      </div>
                    </>
                  ) : (
                    <span className="muted">未选择角色</span>
                  )}
                </div>

                </>}
              </div>
            );
  };

  const shownBundles = ctx.bundles.filter((b) => Object.keys(b.attributes).length > 0);
  const selfModCount = stats
    ? (["damage", "overloadDamage", "allElement"] as const).filter((k) => stats.selfMods[k]).length +
      Object.keys(stats.selfMods.overloadElement ?? {}).length
    : 0;

  return (
    <>
      <p className="lede">
        左侧是主控与目标，右侧先显示三名角色的装备与灵子，下一行是各自的奇波与培养方案，再往下是主控面板和技能段伤害。
        奇波、灵子、队友技能与套装中真正作用于<b>友方 / 队伍 / 主控</b>的增益才会计入，且在界面标出来源。
        改动右侧任一装备、灵子、星级、奇波或等级，下方面板与技能段伤害都会立即重算；「搜索最优解」只是先填一套方案。
      </p>

      <div className="build-toolbar">
        <button
          type="button"
          onClick={() => {
            setTeam([newMember(team[0].heroId), newMember(""), newMember("")]);
            setTeamResult(null);
          }}
        >
          清空配装
        </button>
      </div>

      <div className="build-controls-shortcut">
        <a href="#build-controls">回到求解设置 ↑</a>
      </div>

      <div className="build-layout">
        <section className="build-left" id="build-controls" aria-label="求解设置">
          {renderMember(team[active], active, true)}

          <div className="panel">
            <h3>目标敌人</h3>
            <div className="enemy-row">
              <Combobox
                className="enemy-combo"
                value={enemyId}
                options={enemies.map((e) => ({
                  value: e.id,
                  label: e.name,
                  icon: e.icon,
                  hint: `${e.category} · ${e.element}`,
                  keywords: `${e.category} ${e.element}`,
                }))}
                onChange={setEnemyId}
                emptyLabel="自定义目标"
                placeholder="选择敌人"
              />
              <label className="enemy-level">
                等级
                <input
                  type="number"
                  min={1}
                  max={enemy?.maxLevel ?? 110}
                  value={enemyLevel}
                  onChange={(e) => setEnemyLevel(Number(e.target.value))}
                />
              </label>
            </div>

            {enemy ? (
              <div className="enemy-meta">
                <span>{enemy.category}</span>
                <span>属性 {enemy.element}</span>
                <span>防御 {Math.round(enemyDef)}</span>
                <span>
                  {overall ? "克制按各段元素分别计算" : "克制 "}
                  {(() => {
                    const adv = !overall && activeObjective
                      ? elementAdvantage(activeObjective.component.element, enemyEls)
                      : 0;
                    if (overall) return null;
                    if (adv === 0) return "无";
                    return `${adv > 0 ? "+" : ""}${adv} 层（×${(1 + 0.25 * adv).toFixed(2)}）`;
                  })()}
                </span>
                {enemy.world.length > 0 && (
                  <div className="enemy-presets">
                    {[...new Map(enemy.world.map((w) => [w.wl, w])).values()]
                      .sort((a, b) => a.wl - b.wl)
                      .map((w) => (
                        <button
                          key={w.wl}
                          type="button"
                          className={enemyLevel === w.lv ? "on" : ""}
                          onClick={() => setEnemyLevel(w.lv)}
                          title={`世界等级 ${w.wl}`}
                        >
                          W{w.wl}·{w.lv}
                        </button>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="target-row">
                <label>等级<input type="number" value={target.level} onChange={(e) => setTarget((t) => ({ ...t, level: Number(e.target.value) }))} /></label>
                <label>防御<input type="number" value={target.defense} onChange={(e) => setTarget((t) => ({ ...t, defense: Number(e.target.value) }))} /></label>
                <label>元素抗<input type="number" value={target.elementResistance} onChange={(e) => setTarget((t) => ({ ...t, elementResistance: Number(e.target.value) }))} /></label>
                <label>特殊<input type="number" value={target.resistance} onChange={(e) => setTarget((t) => ({ ...t, resistance: Number(e.target.value) }))} /></label>
              </div>
            )}
          </div>

          <div className="panel">
            <h3>求最优解</h3>
            <div className="solve-row">
              <label className="objective-label">
                评价基准
                <Combobox
                  className="objective-combo"
                  value={overall ? "overall" : activeObjective?.key ?? ""}
                  options={[{ value: "overall", label: "综合输出", hint: "主控＋奇波", icon: attrIcon("1") }, ...objectives.map((o) => ({
                    value: o.key,
                    label: o.label,
                    icon: skillsMap[team[active].heroId]?.skills.find((s) => s.id === o.key.split("|")[0])?.icon ?? null,
                    hint: o.hint,
                  }))]}
                  onChange={setObjectiveKey}
                  placeholder="选择技能段"
                />
              </label>
              <button type="button" onClick={runSolve} disabled={solving || !activeObjective}>
                {solving ? "计算中…" : "搜索最优解"}
              </button>
            </div>
            <div className="muted" style={{ marginTop: 6 }}>
              {!hero ? "请先选择主控角色。" : overall
                ? "主控 80%，主控自己的奇波 20%（分别按参考值换算）；队友奇波只按对主控的增益与印记参与，不靠自身伤害抢位置。主控各类动作等权，缺印记会降分；奇波按一次特技直伤估算，不是实战 DPS。"
                : "仅比较所选技能段的期望伤害；有印记需求时优先满足对应元素。"}
            </div>
            <div className="muted" style={{ marginTop: 4, fontSize: 10 }}>
              求解保证：主控装备先束搜索，再穷举所有整 4 件套并对每个部位做替换直到不再提高；队友、奇波、灵子为分阶段贪心，不保证全局最优。
              未纳入：敌方易伤、治疗与护盾、能量循环、队友自身输出。
            </div>

            {solveError && <p role="alert">求解失败：{solveError}</p>}
            {(solveMsg || teamResult) && (
              <div className="solve-summary" role="status">
                {solving && <span className="solve-msg">{solveMsg}</span>}
                {!solving && teamResult && (
                  <span className="solve-score">
                    {overall ? "综合评分" : teamResult.coverage < 1 ? "印记不足 · 触发时单段期望" : "本次搜索单段期望"}{" "}
                    <b>{Math.round(teamResult.score).toLocaleString("zh-CN")}</b>
                    {overall && `（主控 ${Math.round(teamResult.heroScore).toLocaleString("zh-CN")} ＋ 奇波 ${Math.round(teamResult.petScore).toLocaleString("zh-CN")}）`}
                    {displayedResult ? " · 已填入队伍配装" : " · 这是求解快照，右侧改动后请以下方面板与技能段伤害为准"}
                  </span>
                )}
              </div>
            )}
          </div>

        </section>

        {/* ================= 右：伤害 ================= */}
        <section className="build-right">
          <div className="team-row">
            {team.map((member, i) => renderMember(member, i))}
          </div>
          <div className="team-row pet-cards-row" aria-label="奇波培养">
            {team.map((member, i) => {
              const pet = member.pet ? petMap[member.pet] : undefined;
              const profile = member.pet ? petBuildData?.pets[member.pet] : undefined;
              const opts = { elements: mainElements, isPartner: i === active };
              const buffs = member.heroId && profile && petBuildData
                ? petTeamBuffs(pet, opts, { data: petBuildData, profile, build: member.petBuild }) : [];
              return <PetBuildCard key={i} role={i === active ? "主控" : `队友 ${i}`} hero={heroName(member.heroId)}
                petId={member.pet} pet={pet} options={petOptions} data={petBuildData} build={member.petBuild}
                objective={activeObjective?.component} target={opts} buffs={buffs} delta={petDamageDeltas[i]}
                onPet={(id) => {
                  const petSkill = id ? petMap[id] : undefined;
                  const profile = id ? petBuildData?.pets[id] : undefined;
                  const next = id && petSkill && profile && petBuildData && activeObjective
                    ? recommendPetBuild(petBuildData, profile, petSkill, activeObjective.component, opts, undefined, !overall && i !== active, overall ? outputActions : undefined)
                    : undefined;
                  patchMember(i, { pet: id || null, petBuild: next });
                }}
                onBuild={(petBuild) => patchMember(i, { petBuild })} />;
            })}
          </div>

          <div className="build-summary-row">
          <div className="panel">
            <h3>最终面板 · {heroName(team[active].heroId)}</h3>
            <div className="stat-grid">
              {ATTR_ROWS.map((a) => (
                <div key={a.id} className="stat-cell">
                  <span>
                    {attrIcon(a.id) && <img className="stat-icon" src={attrIcon(a.id)!} alt="" loading="lazy" />}
                    {a.label}
                  </span>
                  <b>{fmt(stats?.totals[a.id] ?? 0, a.pct)}</b>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <h3>印记供给</h3>
            <p className="muted">按描述统计，各技能只算一次触发；不推演冷却、轮转或队友消耗。</p>
            <div className="mark-row">
              {Object.entries(ctx.marks).length === 0 && (
                <span className="muted">未从当前队伍技能中识别到印记产出</span>
              )}
              {Object.entries(ctx.marks).map(([el, n]) => (
                <span key={el} className={`mark-chip ${requiredMarks[el] ? "need" : ""}`}>
                  {MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" loading="lazy" />}
                  {el}印记 <b>×{n}</b>
                </span>
              ))}
            </div>
            {Object.keys(requiredMarks).length > 0 && (
              <div className="muted" style={{ marginTop: 6 }}>
                当前基准需要：
                {Object.entries(requiredMarks).map(([el, n]) => {
                  const have = ctx.marks[el] || 0;
                  return `${el}印记 ×${n}（队伍 ${have}${have < n ? "，不足" : ""}）`;
                }).join(" · ")}
              </div>
            )}
            {ctx.markSources.length > 0 && (
              <ul className="mark-sources" aria-label="印记来源与冷却">
                {ctx.markSources.map(({ label, produces, cooldown, detail }, i) => {
                  const [seat, owner, ...skill] = label.split(" · ");
                  return (
                    <li key={`${label}:${i}`}>
                      <span className="mark-source-name">
                        <small>{seat} · {owner}</small>
                        <Term tip={detail.trim()}><b>{skill.join(" · ") || owner}</b></Term>
                      </span>
                      <span className="mark-source-values">
                        {Object.entries(produces).map(([el, count]) => (
                          <span key={el} className="mark-chip">
                            {MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" />}
                            {el} <b>×{count}</b>
                          </span>
                        ))}
                        <span className="combat-label">{cooldown && cooldown > 0 ? `冷却 ${cooldown} 秒` : "未列冷却"}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          </div>

          <div className="panel">
            <h3>技能段伤害 <span className="muted" style={{ fontWeight: 400, fontSize: 10 }}>· 随右侧配置实时重算</span></h3>
            {parsed.map((p) => (
              <div key={p.id} className="skill-block">
                <div className="skill-head">
                  {(() => {
                    const icon = heroSkills?.skills.find((s) => s.id === p.id)?.icon;
                    return icon ? <img className="skill-icon" src={icon} alt="" loading="lazy" /> : null;
                  })()}
                  <Term tip={p.description}><b>{p.title}</b></Term>
                  <span className="muted">{p.kind}</span>
                  {heroSkills?.skills.find((s) => s.id === p.id) && (
                    <Combobox
                      className="level-combo"
                      value={String(p.level)}
                      options={heroSkills.skills.find((s) => s.id === p.id)!.levels.map((l) => ({
                        value: String(l.level),
                        label: `Lv${l.level}`,
                        icon: heroSkills.skills.find((s) => s.id === p.id)!.icon ?? null,
                      }))}
                      onChange={(v) => setSkillLevels((m) => ({ ...m, [p.id]: Number(v) }))}
                    />
                  )}
                </div>
                <div className="table-wrap">
                <table className="dmg-table">
                  <thead>
                    <tr><th>段</th><th>倍率</th><th>类型</th><th className="r">非暴击</th><th className="r">暴击</th><th className="r">期望</th></tr>
                  </thead>
                  <tbody>
                    {p.damage.map((d) => {
                      const r = computeDamage(d, stats?.totals ?? {}, team[active].level, targetFor(d), teamMods);
                      return (
                        <tr key={d.key}>
                          <td><Term tip={d.sourceText}>{d.name}</Term></td>
                          <td>{d.ratio}%{d.hits > 1 ? ` ×${d.hits}` : ""}</td>
                          <td>
                            <span className={`ty ty-${d.type}`}>{d.type === "normal" ? "常规" : d.type === "overload" ? "超限" : "真伤"}</span>
                            <span className="el">{d.element}</span>
                          </td>
                          <td className="r">{r.normal.toLocaleString("zh-CN")}</td>
                          <td className="r">{r.critical.toLocaleString("zh-CN")}</td>
                          <td className="r strong">{r.expected.toLocaleString("zh-CN")}</td>
                        </tr>
                      );
                    })}
                    {p.heal.map((h) => (
                      <tr key={h.key}>
                        <td>治疗</td>
                        <td>{h.ratio}%</td>
                        <td><span className="ty ty-heal">治疗</span></td>
                        <td className="r" colSpan={2}>—</td>
                        <td className="r strong">{computeHeal(h, stats?.totals ?? {}).toLocaleString("zh-CN")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            ))}
          </div>

          <div className="panel">
            <h3>主控生效增益 · {shownBundles.length + ctx.modEntries.length + selfModCount} 条</h3>
            <div className="muted" style={{ marginBottom: 6 }}>
              列出模型计入的来源、属性和单位。条件按满层常驻估算；未确认可叠加的奇波同名增益只算一次。悬停来源可看原文。
            </div>
            <div className="buff-list">
              {shownBundles.length === 0 && ctx.modEntries.length === 0 && selfModCount === 0 && (
                <div className="muted">当前队伍没有能给主控的团队增益</div>
              )}
              {shownBundles.map((b, i) => (
                <div key={i} className="buff-row">
                  <div className="buff-top">
                    <Term tip={b.detail ?? ""}><span className="buff-src">{b.name}</span></Term>
                    <span className="buff-vals">
                      {Object.entries(b.attributes).map(([k, v]) => (
                        <em key={k}>
                          {attrIcon(k) && <img className="attr-icon" src={attrIcon(k)!} alt="" loading="lazy" />}
                          {fmtAttr(k, v)}
                        </em>
                      ))}
                    </span>
                  </div>
                </div>
              ))}

              {ctx.modEntries.length > 0 && (
                <div className="buff-group">
                  <div className="buff-group-title">伤害公式修正</div>
                  {ctx.modEntries.map((m, i) => (
                    <div key={i} className="buff-row">
                      <div className="buff-top">
                        <Term tip={m.detail}><span className="buff-src">{m.label}</span></Term>
                        <span className="buff-vals">
                          <em>
                            {m.kind === "damage"
                              ? "造成伤害"
                              : m.kind === "overloadDamage"
                                ? "超限伤害"
                                : m.kind === "overloadElement"
                                  ? `${m.element}超限伤害`
                                  : "全属性伤害"}{" "}
                            +{m.value}%
                          </em>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {stats && (stats.selfMods.damage || stats.selfMods.overloadDamage || stats.selfMods.allElement || stats.selfMods.overloadElement) && (
                <div className="buff-group">
                  <div className="buff-group-title">携带者自身乘区（套装 / 灵子）</div>
                  {([
                    ["造成伤害", stats.selfMods.damage],
                    ["超限伤害", stats.selfMods.overloadDamage],
                    ["全属性伤害", stats.selfMods.allElement],
                  ] as const).map(([label, value]) => value ? (
                    <div key={label} className="buff-row">
                      <div className="buff-top">
                        <span className="buff-src">{label}</span>
                        <span className="buff-vals"><em>+{value}%</em></span>
                      </div>
                    </div>
                  ) : null)}
                  {Object.entries(stats.selfMods.overloadElement ?? {}).map(([element, value]) => (
                    <div key={element} className="buff-row">
                      <div className="buff-top">
                        <span className="buff-src">{element}超限伤害</span>
                        <span className="buff-vals"><em>+{value}%</em></span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
