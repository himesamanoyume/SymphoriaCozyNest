import { useEffect, useMemo, useRef, useState } from "react";
import {
  loadHeroSkills,
  selectedSkillLevel,
  loadLoadout,
  loadEnemies,
  loadEnemyBreak,
  enemyDefense,
  enemyElements,
  PROFESSION_NAMES,
  type Enemy,
  type EnemyBreak,
  type Equipment,
  type HeroData,
  type HeroSkillsMap,
  type LoadoutData,
} from "../logic/loadout";
import { computeStats, type StatBundle } from "../logic/stats";
import { parseSkill, type ParsedSkill } from "../logic/skills";
import { elementTone } from "../logic/richText";
import { explainDamage } from "../logic/damageExplain";
import { computeDamage, computeHeal, DEFAULT_TARGET, elementAdvantage, mergeTeamMods, type TargetProfile } from "../logic/damage";
import {
  elementsFromTags,
  heroDamageElements,
  loadPetSkills,
  petTeamBuffs,
  type PetSkillsMap,
} from "../logic/team";
import {
  collectTeamContext,
  type HeroSkillSelections,
  type TeamMemberState,
  type TeamSolveInput,
  type TeamSolveOutput,
} from "../logic/teamSolve";
import { SolverCancelledError, solveTeamInWorker, type SolverRun } from "../logic/solveWorker";
import type { TeamSolveSolution } from "../logic/teamSolve";
import { copyText } from "../ui/clipboard";
import { gradeFor, setHeroGrade, useHeroGrades } from "../stores/heroGrades";
import Combobox from "../components/Combobox";
import SkillText from "../components/SkillText";
import Term from "../components/Term";
import PetBuildCard from "../components/PetBuildCard";
import MemberCard from "../components/MemberCard";
import HeroGradesPanel from "../components/HeroGradesPanel";
import AxisResultList from "../components/AxisResultList";
import { BATTLE_STATES, type BattleState } from "../logic/conditions";
import { showHint } from "../ui/Hint";
import { evaluatePetTechnique } from "../logic/petOutput";
import { axisCastLayers } from "../logic/team";
import DamageSteps from "../components/DamageSteps";
import { loadPetBuildData, type PetBuildData } from "../logic/petBuild";
import { loadSoulessence, SOUL_MAX_STAR, type SoulessenceData, type SoulChoice } from "../logic/soulessence";
import { buildSegments, loadHeroSegments, mergeSegments, type HeroSegmentBundle } from "../logic/heroSegments";
import { collectSelfSkillBuffs } from "../logic/selfBuffs";
import { recommendPetBuild } from "../logic/petRecommend";
import AxisPanel from "../components/AxisPanel";
import AxisShareSummary from "../components/AxisShareSummary";
import { evaluateAxis, openingMarks, parseAxisShare, type AxisGroup, type AxisSegmentState, type AxisShare } from "../logic/axis";
import { readAxisShare, saveAxisShare } from "../stores/axis";
import { Panel } from "../ui/Panel";
import { confirmAction, toast } from "../ui/feedback";
import { attrIcon, MARK_ICON } from "../logic/icons";
import { computePetPanel, defaultPetBuild, selectedFactors } from "../logic/petBuild";
import { appendNotes, blankHeroGoal, blankPetGoal, petGoalFromBuild, noteId } from "../notebook";

const SKILL_KINDS = ["普攻", "星鸣技", "星决技", "星携技", "天赋技"] as const;

const ATTR_ROWS: { id: string; label: string; pct?: boolean; tip?: string }[] = [
  { id: "1", label: "攻击" },
  { id: "3", label: "防御" },
  { id: "5", label: "生命" },
  { id: "7", label: "暴击率", pct: true, tip: "常规伤害的暴击概率。超限伤害不看暴击率，只看超限会心。" },
  { id: "8", label: "暴击伤害", pct: true, tip: "常规伤害暴击时的倍率（150% 即 ×1.5）。超限伤害固定 ×2，不吃暴击伤害。" },
  { id: "229", label: "超限强度", tip: "常规伤害按 1 + 超限强度 / 4000 加成；超限伤害（印记超限）按 1 + 超限强度 / 100 加成。" },
  { id: "231", label: "超限会心", pct: true, tip: "超限伤害（印记超限）的暴击概率，超限伤害固定 ×2。只作用于超限伤害段，不作用于常规伤害。" },
  { id: "230", label: "破韧值" },
  { id: "21", label: "伤害增幅", pct: true },
  { id: "29", label: "防御穿透", pct: true },
  { id: "107", label: "固定穿透" },
];

type Member = TeamMemberState;

type AxisSolveSnapshot = Pick<TeamSolveOutput, "score" | "heroScore" | "petScore" | "coverage" | "missingMarks" | "team"> & {
  axisKey: string;
  parsed: ParsedSkill[];
  targetKey: string;
  skillSelections: HeroSkillSelections;
};

function newMember(heroId: string): Member {
  return {
    heroId,
    level: 100,
    grade: gradeFor(heroId),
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
  const [heroSegments, setHeroSegments] = useState<HeroSegmentBundle | null>(null);
  const [enemies, setEnemies] = useState<Enemy[]>([]);
  const [enemyBreak, setEnemyBreak] = useState<Record<string, EnemyBreak>>({});
  const [err, setErr] = useState<string | null>(null);

  const [team, setTeam] = useState<Member[] | null>(null);
  const active = 0;
  const [skillSelections, setSkillSelections] = useState<HeroSkillSelections>({});
  function changeSkillLevel(heroId: string, skillId: string, level: string) {
    setSkillSelections((current) => ({ ...current, [heroId]: { ...current[heroId], [skillId]: Number(level) } }));
  }
  const [target, setTarget] = useState<TargetProfile>(DEFAULT_TARGET);
  const [enemyId, setEnemyId] = useState("");
  const [enemyLevel, setEnemyLevel] = useState(60);
  const [savedAxis] = useState<AxisShare | null>(() => readAxisShare());
  const [axis, setAxis] = useState<AxisSegmentState[]>(() => savedAxis?.segments ?? []);
  const [axisGroups, setAxisGroups] = useState<AxisGroup[]>(() => savedAxis?.groups ?? []);
  const [axisReady, setAxisReady] = useState(false);
  const [battleStates, setBattleStates] = useState<BattleState>({});
  /** 战斗时长（秒）：0 = 不限，周期伤害按它截断跳数 */
  const [axisIoOpen, setAxisIoOpen] = useState(false);
  const [axisIoText, setAxisIoText] = useState("");
  const [axisIoHint, setAxisIoHint] = useState("—");
  const heroGrades = useHeroGrades();
  // 「调整角色定弦」里改了档位，已经在场上的同角色也跟着变。
  useEffect(() => {
    setTeam((t) => (t ? t.map((m) => (m.heroId && (heroGrades[m.heroId] ?? 0) !== m.grade ? { ...m, grade: heroGrades[m.heroId] ?? 0 } : m)) : t));
  }, [heroGrades]);
  const [solving, setSolving] = useState(false);
  /** 求解保留的前 10 个搭配；rank 是当前显示的那一个（0 = 手动改过，不对应任何候选）。 */
  const [solutions, setSolutions] = useState<TeamSolveSolution[]>([]);
  const [solutionRank, setSolutionRank] = useState(0);
  const solveRunRef = useRef<SolverRun | null>(null);
  const [solveMsg, setSolveMsg] = useState("");
  const [teamResult, setTeamResult] = useState<AxisSolveSnapshot | null>(null);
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
        const fallback = l.heroes.find((h) => h.id === "107001")?.id ?? l.heroes[0]?.id ?? "";
        const restored = savedAxis && l.heroes.some((h) => h.id === savedAxis.heroId) ? savedAxis.heroId : fallback;
        setTeam([newMember(restored), newMember(""), newMember("")]);
        if (savedAxis && restored === savedAxis.heroId && savedAxis.skillLevels) {
          setSkillSelections({ [restored]: savedAxis.skillLevels });
        }
        if (savedAxis && restored !== savedAxis.heroId) {
          setAxis([]);
          setAxisGroups([]);
        }
        setAxisReady(true);
        const def = e.find((x) => x.name === "迅狼") ?? e[0];
        if (def) setEnemyId(def.id);
      })
      .catch((e) => setErr(String(e)));
  }, [savedAxis]);

  useEffect(() => {
    let alive = true;
    loadHeroSegments()
      .then((bundle) => { if (alive) setHeroSegments(bundle); })
      .catch(() => { if (alive) setHeroSegments(null); });
    return () => { alive = false; };
  }, []);

  // 敌人架势条：缺这个文件不影响页面，只是不显示条长。
  useEffect(() => {
    let alive = true;
    loadEnemyBreak()
      .then((map) => { if (alive) setEnemyBreak(map); })
      .catch(() => { if (alive) setEnemyBreak({}); });
    return () => { alive = false; };
  }, []);

  const savedHeroId = team?.[active]?.heroId ?? "";
  useEffect(() => {
    if (!axisReady || !savedHeroId) return;
    saveAxisShare({
      version: 1,
      heroId: savedHeroId,
      heroName: skillsMap?.[savedHeroId]?.name,
      skillLevels: skillSelections[savedHeroId],
      segments: axis,
      groups: axisGroups,
    });
  }, [axis, axisGroups, axisReady, savedHeroId, skillSelections, skillsMap]);

  const petOptions = useMemo(() => {
    if (!petMap) return [];
    return Object.entries(petMap)
      .map(([id, p]) => ({ value: id, label: p.name, hint: p.element, icon: `/data/media/pets/${id}.webp` }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
  }, [petMap]);

  /** 战斗事实：破架势 + 敌人卡片上点亮的战斗状态。 */
  const battle = useMemo(() => ({
    broken: target.broken === true,
    breakable: enemyBreak[enemyId]?.canBreak,
    ...battleStates,
  }), [target.broken, enemyBreak, enemyId, battleStates]);

  /** 主控的施放/印记/追击都从输出轴来；没有轴就什么都不知道。 */
  const mainLayers = useMemo(() => {
    if (!axis.length || !skillsMap || !team) return {};
    const hero = skillsMap[team[active]?.heroId ?? ""];
    const gained = axis.reduce((sum, segment) => sum + Object.values(segment.produce).reduce((a, b) => a + b, 0), 0);
    const spent = axis.reduce((sum, segment) => sum + Object.values(segment.consume).reduce((a, b) => a + b, 0), 0);
    const usedKinds = new Set(axis.map((segment) => hero?.skills.find((s) => s.id === segment.componentKey.split(":")[0])?.kind ?? ""));
    return { ...axisCastLayers(hero?.skills ?? [], skillSelections[team[active]?.heroId ?? ""], usedKinds, { gained, spent }), eventAxis: true };
  }, [axis, skillsMap, team, active, skillSelections]);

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
    return collectTeamContext(data, team, petMap, skillsMap, active, petBuildData ?? undefined, soulData, skillSelections, mainLayers, battle);
  }, [petMap, team, data, skillsMap, active, petBuildData, soulData, skillSelections, mainLayers, battle]);

  // 主控自己技能里的「自身」面板效果
  const selfSkillBuffs = useMemo(
    () => collectSelfSkillBuffs(
      skillsMap?.[team?.[active]?.heroId ?? ""],
      skillSelections[team?.[active]?.heroId ?? ""],
      { ...mainLayers, ...battle },
    ),
    [skillsMap, team, active, skillSelections, mainLayers, battle],
  );
  const extraBundles = useMemo(
    () => [...ctx.bundles, ...selfSkillBuffs.bundles],
    [ctx.bundles, selfSkillBuffs],
  );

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
            soulData,
            heroDamageElements(skillsMap?.[team[active].heroId]),
            { ...mainLayers, ...battle },
          )
        : null,
    [data, hero, team, active, extraBundles, soulData, skillsMap, mainLayers, battle]
  );

  /** 每名角色各自的套装与词条（只算自己的装备，不叠队友增益） */
  const memberStats = useMemo(
    () => (team && data ? team.map((m) => {
      const h = data.heroes.find((x) => x.id === m.heroId);
      return h
        ? computeStats(data, h, { level: m.level, favorability: 1, grade: m.grade, equipment: m.equipment, soul: m.soul }, [], soulData, heroDamageElements(skillsMap?.[m.heroId]), battle)
        : null;
    }) : []),
    [data, team, soulData, skillsMap, battle]
  );
  const teamMods = mergeTeamMods(mergeTeamMods(ctx.mods, stats?.selfMods), selfSkillBuffs.mods);

  const mainHeroId = team?.[active]?.heroId ?? "";
  const heroSkills = skillsMap?.[mainHeroId];
  const mainSkillLevels = skillSelections[mainHeroId];
  const mainGrade = team?.[active]?.grade ?? 0;

  const parsed: ParsedSkill[] = useMemo(() => {
    if (!heroSkills) return [];
    const heroName = skillsMap?.[mainHeroId]?.name ?? "";
    return heroSkills.skills
      .map((skill) => {
        const rec = selectedSkillLevel(skill, mainSkillLevels);
        if (!rec) return null;
        const text = parseSkill(skill, rec.description, rec.level);
        if (!heroSegments) return text;
        // 逐段数值、段名与分组全部来自本地客户端元素表；
        // 正文里的合计行标「参考」，紧跟它在这个技能里的真实段。
        const segments = buildSegments(mainHeroId, skill.id, rec.level, text, heroSegments, heroName, mainGrade);
        if (!segments.length) return text;
        return { ...text, damage: mergeSegments(text, segments, heroSegments.attrs) };
      })
      .filter((x): x is ParsedSkill => !!x && (x.damage.length > 0 || x.heal.length > 0));
  }, [heroSkills, mainSkillLevels, heroSegments, mainHeroId, skillsMap, mainGrade]);

  const resolvedAxis = useMemo(() => axis.flatMap(segment => {
    for (const skill of parsed) {
      const found = skill.damage.find(d => d.key === segment.componentKey);
      if (found) return [{ ...segment, component: found, skillTitle: skill.title }];
    }
    return [];
  }), [axis, parsed]);
  // 旧分享中的键可能已经失效。保留存档，禁止拿一条被静默删段的轴求解。
  const unresolvedAxis = useMemo(() => {
    const resolved = new Set(resolvedAxis.map(s => s.id));
    return axis.filter(s => !resolved.has(s.id));
  }, [axis, resolvedAxis]);
  const axisEntries = useMemo(
    () => unresolvedAxis.length ? [] : resolvedAxis.map(s => ({ component: s.component, hits: s.hits ?? 1, consume: s.consume, produce: s.produce })),
    [resolvedAxis, unresolvedAxis]);
  const axisKey = JSON.stringify(axisEntries.map(e => [e.component.key, e.hits, e.consume, e.produce]));

  const enemy = enemies.find((e) => e.id === enemyId) ?? null;
  const enemyDef = enemy ? enemyDefense(enemy, enemyLevel) : target.defense;
  const enemyBreakInfo = enemy ? enemyBreak[enemy.id] : undefined;
  const targetKey = JSON.stringify([enemyId, enemyLevel, target, battle, heroGrades, team?.[active]?.level]);
  const solveVersion = useRef(0);
  useEffect(() => {
    solveVersion.current++;
    setSolutions([]);
    setSolutionRank(0);
    setTeamResult(null);
    return () => solveRunRef.current?.cancel();
  }, [axisKey, targetKey, parsed, skillSelections]);
  const displayedResult = teamResult?.team === team && teamResult.axisKey === axisKey && teamResult.parsed === parsed && teamResult.targetKey === targetKey && teamResult.skillSelections === skillSelections
    ? teamResult : null;
  const sampleComponent = resolvedAxis[0]?.component ?? parsed[0]?.damage[0];

  /** 按当前敌人 + 该技能段的元素，生成目标参数（含克制层数） */
  function targetFor(component: { element: string }): TargetProfile {
    if (!enemy) return { ...target, advantage: 0 };
    return {
      ...target,
      level: enemyLevel,
      defense: enemyDefense(enemy, enemyLevel),
      canBreak: enemyBreakInfo?.canBreak,
      advantage: elementAdvantage(component.element.split('/')[0], enemyElements(enemy)),
    };
  }

  async function runSolve() {
    if (!axisEntries.length || !data || !hero || !team || !petMap || !skillsMap || !sampleComponent) return;
    const version = ++solveVersion.current;
    setSolving(true);
    setSolutions([]);
    setTeamResult(null);
    setSolveError("");
    setSolveMsg("准备中…");
    await new Promise((r) => setTimeout(r, 30));
    try {
      if (version !== solveVersion.current) return;
      const objective = sampleComponent;
      const suggestionsFor = (isPartner: boolean) => petBuildData ? Object.fromEntries(Object.entries(petMap).flatMap(([id, pet]) => {
        const profile = petBuildData.pets[id];
        if (!profile) return [];
        const stage = profile.stage;
        if (stage && stage !== "成熟期" && stage !== "超限体") return [];
        return [[id, recommendPetBuild(petBuildData, profile, pet, objective, { elements: mainElements, isPartner }, undefined, false)]];
      })) : {};
      const partnerSuggestions = suggestionsFor(true);
      const teammateSuggestions = suggestionsFor(false);
      const input: Omit<TeamSolveInput, "onProgress"> = {
        data,
        petMap,
        petBuildData: petBuildData ?? undefined,
        soulData: soulData ?? undefined,
        currentTeam: team,
        skillSelections,
        petSuggestions: team.map((_, i) => i === active ? partnerSuggestions : teammateSuggestions),
        heroSkills: skillsMap,
        hero,
        mainIndex: active,
        component: objective,
        target: targetFor(objective),
        axis: axisEntries,
        axisEnemyElements: enemy ? enemyElements(enemy) : [],
        battleStates,
        refinePets: 4,
        requiredMarks: {},
        heroGrades,
        onlyMatched: false,
        level: team[active].level,
        grade: team[active].grade,
        beamWidth: 28,
        passes: 2,
      };
      const run = solveTeamInWorker(input, (message) => setSolveMsg(message));
      solveRunRef.current = run;
      const out = await run.promise;
      if (version !== solveVersion.current) return;
      setTeam(out.team);
      setSolutions(out.solutions ?? []);
      setSolutionRank(1);
      setTeamResult({ score: out.score, heroScore: out.heroScore, petScore: out.petScore, coverage: out.coverage, missingMarks: out.missingMarks, team: out.team, axisKey, parsed, targetKey, skillSelections });
    } catch (error) {
      if (error instanceof SolverCancelledError) {
        toast("已取消计算", "info");
        return;
      }
      setSolveError(String(error));
    } finally {
      solveRunRef.current = null;
      setSolving(false);
      setSolveMsg("");
    }
  }

  /** 切换到求解保留的某个搭配：整队一起换，下面的面板/奇波/增益都会按新队伍重算。 */
  function applySolution(solution: TeamSolveSolution) {
    setTeam(solution.team);
    setSolutionRank(solution.rank);
    setTeamResult({
      score: solution.score,
      heroScore: solution.heroScore,
      petScore: solution.petScore,
      coverage: solution.coverage,
      missingMarks: solution.missingMarks,
      team: solution.team,
      axisKey,
      parsed,
      targetKey,
      skillSelections,
    });
  }

  function patchMember(index: number, patch: Partial<Member>) {
    setSolutionRank(0);
    const current = team?.[index];
    // 角色卡上点了定弦也写回预设，两张卡片始终是同一份数据。
    if (patch.grade !== undefined && current?.heroId) setHeroGrade(current.heroId, patch.grade);
    // 换人时套用这个角色预设的定弦。
    const next = patch.heroId ? { ...patch, grade: gradeFor(patch.heroId) } : patch;
    setTeam((t) => {
      if (!t || (next.heroId && t.some((m, i) => i !== index && m.heroId === next.heroId))) return t;
      return t.map((m, i) => (i === index ? { ...m, ...next } : m));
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

  async function importTeamToNotes(currentTeam: Member[], currentSkills: HeroSkillsMap, builds: PetBuildData) {
    const team = currentTeam;
    const skillsMap = currentSkills;
    const petBuildData = builds;
    if (!data) return;
    const heroNotes = team.flatMap(m => {
      const hero = data.heroes.find(h => h.id === m.heroId);
      if (!hero) return [];
      const target = blankHeroGoal();
      target.level = String(m.level);
      target.grade = String(m.grade);
      target.equipment = m.equipment;
      target.soul = m.soul ?? null;
      target.skills = Object.fromEntries((skillsMap[m.heroId]?.skills ?? [])
        .filter(s => SKILL_KINDS.includes(s.kind as typeof SKILL_KINDS[number]))
        .flatMap(s => [[s.id, String(selectedSkillLevel(s, skillSelections[m.heroId])?.level ?? 1)]]));
      return [{ id: noteId(), kind: 'hero' as const, heroId: m.heroId, current: blankHeroGoal(), target }];
    });
    const petNotes = team.flatMap(m => {
      if (!m.pet || !petBuildData.pets[m.pet]) return [];
      const profile = petBuildData.pets[m.pet];
      const build = m.petBuild ?? defaultPetBuild(profile);
      const panel = computePetPanel(petBuildData, profile, build, selectedFactors(petBuildData, profile, build));
      return [{ id: noteId(), kind: 'pet' as const, petId: m.pet, current: blankPetGoal(), target: petGoalFromBuild(build, panel.total) }];
    });
    const notes = [...heroNotes, ...petNotes];
    if (!notes.length) return;
    const ok = await confirmAction({
      title: '导入精灵笔记？',
      message: `把当前队伍的 ${heroNotes.length} 个角色与 ${petNotes.length} 只奇波作为目标加入精灵笔记，已有笔记不会删除。`,
      confirmLabel: '导入',
    });
    if (!ok) return;
    appendNotes(notes);
    toast('已导入精灵笔记');
  }

  function exportAxis() {
    if (!team) return;
    const heroId = team[active].heroId;
    const share: AxisShare = {
      version: 1,
      heroId,
      heroName: skillsMap?.[heroId]?.name,
      skillLevels: skillSelections[heroId],
      segments: axis,
      groups: axisGroups,
    };
    const txt = JSON.stringify(share);
    setAxisIoText(txt);
    setAxisIoOpen(true);
    setAxisIoHint(`已生成 ${txt.length} 字符，正在复制…`);
    void copyText(txt).then(
      (ok) => setAxisIoHint(ok ? `已复制到剪贴板（${txt.length} 字符）` : "自动复制失败，可点「复制」或手动全选")
    );
  }

  /** 手动复制文本框里的内容（自动复制失败的兜底）。 */
  function copyIoText(label: string) {
    if (!axisIoText) {
      setAxisIoHint("还没有可复制的内容");
      return;
    }
    void copyText(axisIoText).then(
      (ok) => setAxisIoHint(ok ? `已复制${label}（${axisIoText.length} 字符）` : "复制失败，请手动全选复制")
    );
  }

  function openAxisImport() {
    setAxisIoText("");
    setAxisIoOpen(true);
    setAxisIoHint("把导出的 JSON 粘贴进来，再点「确认导入」");
  }

  function confirmAxisImport() {
    if (!data || !team) return;
    try {
      const share = parseAxisShare(JSON.parse(axisIoText));
      if (!share) throw new Error("不是有效的输出轴 JSON");
      if (!data.heroes.some(h => h.id === share.heroId)) throw new Error("JSON 中的主控角色不在当前数据里");
      if (team.some((m, i) => i !== active && m.heroId === share.heroId)) throw new Error("JSON 中的主控角色已在队友位置");
      const sameHero = team[active].heroId === share.heroId;
      setTeam(t => t ? t.map((m, i) => i === active ? {
        ...m,
        heroId: share.heroId,
        equipment: sameHero ? m.equipment : [null, null, null, null, null],
        soul: sameHero ? m.soul : undefined,
      } : m) : t);
      if (share.skillLevels) setSkillSelections(prev => ({ ...prev, [share.heroId]: share.skillLevels! }));
      setAxis(share.segments);
      setAxisGroups(share.groups);
      setTeamResult(null);
      setAxisIoHint(`导入成功：${share.segments.length} 个伤害段`);
    } catch (error) {
      setAxisIoHint(`导入失败：${error instanceof Error ? error.message : String(error)}`);
    }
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
  const mainHeroName = heroName(team[active].heroId);
  const opening = openingMarks(ctx.markSources, mainHeroName);
  const axisTarget = (element: string) => targetFor({ element });
  const axisResult = stats && team
    ? evaluateAxis(axisEntries, stats.totals, team[active].level, axisTarget, teamMods, opening, undefined, { stats, ...battle })
    : null;

  const mainPet = team[active];
  const mainPetSkill = mainPet.pet ? petMap[mainPet.pet] : undefined;
  const technique = axisEntries.length
    ? evaluatePetTechnique(petBuildData ?? undefined, mainPet.pet, mainPetSkill, mainPet.petBuild, axisTarget)
    : { total: 0, parts: [] };
  const techniqueTitle = `${mainPetSkill?.name} · ${technique.parts[0]?.component.name}`;

  const petDamageDeltas = team.map((m, mi) => {
    if (!m.heroId || !m.pet || !hero || !stats || !axisEntries.length) return null;
    const without = team.map((member, i) => i === mi ? { ...member, pet: null } : member);
    const context = collectTeamContext(data, without, petMap, skillsMap, active, petBuildData ?? undefined, soulData, skillSelections, mainLayers, battle);
    const main = team[active];
    const baseline = computeStats(data, hero, { ...main, favorability: 1, soul: main.soul }, [...context.bundles, ...selfSkillBuffs.bundles], soulData, heroDamageElements(skillsMap[main.heroId]), { ...mainLayers, ...battle });
    const before = evaluateAxis(axisEntries, baseline.totals, main.level, axisTarget, mergeTeamMods(mergeTeamMods(context.mods, baseline.selfMods), selfSkillBuffs.mods), openingMarks(context.markSources, heroName(main.heroId)), undefined, { stats: baseline, ...battle });
    return (axisResult?.total ?? 0) - before.total + (mi === active ? technique.total : 0);
  });

  const renderMember = (member: Member, index: number, selectionOnly = false) => (
    <MemberCard
      key={index}
      member={member}
      index={index}
      active={index === active}
      selectionOnly={selectionOnly}
      data={data}
      team={team}
      skillsMap={skillsMap}
      soulData={soulData}
      memberStat={memberStats[index] ?? null}
      mainElements={mainElements}
      battle={battle}
      skillSelections={skillSelections}
      heroName={heroName}
      h2prof={h2prof}
      equipOptions={equipOptions}
      onPatch={patchMember}
      onHeroChange={(mi, heroId) => {
        patchMember(mi, { heroId, equipment: [null, null, null, null, null], soul: undefined });
        if (mi === active) {
          setAxis([]);
          setAxisGroups([]);
        }
      }}
      onEquip={setEquip}
      onEquipPatch={patchEquip}
      onSoul={setSoul}
      onSkillLevel={changeSkillLevel}
    />
  );

  // 展示层：队伍增益 + 主控自己技能的「自身」增益（后者已并入面板，这里只做说明）
  const end = axisEntries.length ? axisResult?.final : undefined;
  const shownBundles = [...ctx.bundles, ...selfSkillBuffs.bundles, ...(end?.bonuses ?? [])].filter((b) => Object.keys(b.attributes).length > 0);
  const previewPanel = end?.panel ?? stats?.totals ?? {};
  const previewMods = end?.mods ?? teamMods;
  const selfMods = mergeTeamMods(stats?.selfMods, { overloadDamage: end?.overloadDamage });
  const selfModCount = stats
    ? (["damage", "overloadDamage", "allElement"] as const).filter((k) => selfMods[k]).length +
      Object.keys(selfMods.overloadElement ?? {}).length
    : 0;
  /** 只要当前这套配队供不上输出轴的印记需求，就把「印记供给」面板描红。 */
  const markShort = !!axisResult && axisResult.failures.length > 0;

  return (
    <>
      <p className="lede">
        左侧是主控与目标，右侧先显示三名角色的装备与灵子，下一行是各自的奇波与培养方案，再往下是主控面板和技能段伤害。
        奇波、灵子、队友技能与套装中真正作用于<b>友方 / 队伍 / 主控</b>的增益才会计入，且在界面标出来源。
        「调整角色定弦」用来预设每个角色拥有的定弦档位，换人或求解都会按它套用。
        改动右侧任一装备、灵子、星级、奇波或等级，下方面板与技能段伤害都会立即重算；「搜索最优解」只是先填一套方案。
      </p>

      <div className="build-toolbar">
        <button
          type="button"
          onClick={() => {
            setTeam([newMember(team[0].heroId), newMember(""), newMember("")]);
            setTeamResult(null);
            setSolutions([]);
            setSolutionRank(0);
          }}
        >
          清空配装
        </button>
        <button type="button" onClick={() => {
          if (team && petBuildData && skillsMap && data) void importTeamToNotes(team, skillsMap, petBuildData);
        }} disabled={!team?.some(m => m.heroId) || !petBuildData || !skillsMap || !data}>
          导入精灵笔记
        </button>
      </div>

      <div className="build-controls-shortcut">
        <a href="#build-controls">回到求解设置 ↑</a>
      </div>

      {data && skillsMap && <HeroGradesPanel heroes={data.heroes} skillsMap={skillsMap} heroName={heroName} />}

      <div className="build-layout">
        <section className="build-left" id="build-controls" aria-label="求解设置">
          {renderMember(team[active], active, true)}

          <Panel title="目标敌人">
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

            {/* 条件增益的战斗状态：点亮后，这一类条件全部按成立计入。 */}
            <div className="battle-states" role="group" aria-label="战斗状态">
              <span className="battle-states-label">战斗状态</span>
              <button
                type="button"
                className={`pill-toggle${target.broken ? " on" : ""}`}
                aria-pressed={target.broken ?? false}
                aria-label="全程破架势：按敌人全程处于破架势计算，吃 221/234 与伤害上限，并让「破坏架势后」类增益成立"
                onClick={(event) => {
                  const next = !(target.broken ?? false);
                  setTarget((t) => ({ ...t, broken: next }));
                  if (next) showHint(enemyBreakInfo?.canBreak === false ? "当前敌人不可破架势，不计入破架势增益。" : "全程破架势：按目标已破架势估算增伤，不模拟实际破架势时点。", event.currentTarget);
                }}
              >
                全程破架势
              </button>
              {BATTLE_STATES.map((state) => (
                <button
                  key={state.id}
                  type="button"
                  className={`pill-toggle${battleStates[state.id] ? " on" : ""}`}
                  aria-pressed={battleStates[state.id] ?? false}
                  aria-label={state.title}
                  onClick={(event) => {
                    const next = !battleStates[state.id];
                    setBattleStates((prev) => ({ ...prev, [state.id]: next }));
                    if (next) showHint(state.title, event.currentTarget);
                  }}
                >
                  {state.label}
                </button>
              ))}
            </div>

            {enemy ? (
              <div className="enemy-meta">
                <span>{enemy.category}</span>
                <span>属性 {enemy.element}</span>
                <span>防御 {Math.round(enemyDef)}</span>
                {enemyBreakInfo && (
                  <span
                    role="note"
                    onClick={(event) => showHint(
                      enemyBreakInfo.canBreak && enemyBreakInfo.break > 0
                        ? `架势条 ${enemyBreakInfo.break}（本地 TDEnemyTable）。只有条长，没有每段削韧值，所以不算「几刀破一次」`
                        : "这只敌人不能破架势（本地 TDEnemyTable）",
                      event.currentTarget,
                    )}
                  >
                    架势 {enemyBreakInfo.canBreak && enemyBreakInfo.break > 0 ? enemyBreakInfo.break : "不可破"}
                  </span>
                )}
                <span>克制按输出轴各段的元素分别计算</span>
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
          </Panel>

          <Panel title="输出轴 · 求最优解">
            <AxisPanel segments={axis} groups={axisGroups} parsed={parsed} heroSkills={heroSkills} heroId={team[active].heroId}
              onChange={setAxis} onGroups={setAxisGroups}
              onExport={exportAxis} onImport={openAxisImport}
              ioPanel={axisIoOpen && (
                <div className="io-panel axis-io">
                  <div className="io-head">
                    <span>输出轴数据（JSON）</span>
                    <span className="io-actions">
                      <button type="button" onClick={() => copyIoText("输出轴")}>复制</button>
                      <button type="button" className="primary" onClick={confirmAxisImport}>确认导入</button>
                      <button type="button" onClick={() => setAxisIoOpen(false)}>关闭</button>
                    </span>
                  </div>
                  <textarea
                    value={axisIoText}
                    onChange={(e) => setAxisIoText(e.target.value)}
                    spellCheck={false}
                    placeholder="在这里粘贴导出的输出轴 JSON"
                  />
                  <div className="io-foot">
                    <span>{axisIoHint}</span>
                  </div>
                </div>
              )}
              actions={(
                <div className="solve-row axis-solve-row">
                  <button type="button" onClick={runSolve} disabled={solving || !axisEntries.length}>
                    {solving ? "计算中…" : "搜索最优解"}
                  </button>
                  {solving && (
                    <button type="button" onClick={() => solveRunRef.current?.cancel()}>
                      取消计算
                    </button>
                  )}
                </div>
              )}
            />
            <div className="muted" style={{ marginTop: 6 }}>
              {!hero ? "请先选择主控角色。" : unresolvedAxis.length
                ? `有 ${unresolvedAxis.length} 行无法匹配当前技能数据（${unresolvedAxis[0].componentKey}），已保留原轴，暂不结算。请核对技能等级或重新选择对应段。`
                : axisEntries.length
                ? "按这套轴的总期望伤害求最优；每段按自己的元素计算克制；印记按轴顺序结算，前面的段不能用后面才产出的印记。"
                : "先添加至少一个伤害段；然后按这套轴搜索装备、灵子、队友与奇波。"}
            </div>
            <div className="muted" style={{ marginTop: 4, fontSize: 10 }}>
              每轮遍历所有队友排列，再分阶段优化装备、奇波和灵子，不保证全部配装的全局最优。
              计分为主控轴与主控奇波特技，不含队友自身输出；未完整模拟能量循环和战斗时长。
            </div>

            {solveError && <p role="alert">求解失败：{solveError}</p>}
            {(solveMsg || teamResult) && (
              <div className="solve-summary" role="status">
                {solving && <span className="solve-msg">{solveMsg}</span>}
                {!solving && teamResult && (
                  <span className="solve-score">
                    {teamResult.coverage < 1
                      ? `印记缺口 ${Object.entries(teamResult.missingMarks ?? {}).map(([el, n]) => `${el}×${n}`).join("、") || `${Math.round((1 - teamResult.coverage) * 100)}%`} · 轴总伤`
                      : "输出轴总伤"}{" "}
                    <b>{Math.round(teamResult.score).toLocaleString("zh-CN")}</b>
                    {displayedResult ? " · 已填入队伍配装" : " · 这是求解快照，右侧改动后请以下方面板与轴结算为准"}
                  </span>
                )}
              </div>
            )}
          </Panel>

        </section>

        {/* ================= 右：伤害 ================= */}
        <section className="build-right">
          {solutions.length > 1 && (
            <div className="solution-row" aria-label="求解结果候选">
              <div className="solution-row-head">
                <b>求解结果</b>
                <span className="muted">保留前 {solutions.length} 个搭配（按印记满足率与伤害排序），点一个切换整套队伍</span>
              </div>
              <div className="solution-cards">
                {solutions.map((sol) => (
                  <button
                    key={sol.rank}
                    type="button"
                    className={`solution-card${sol.rank === solutionRank ? " on" : ""}`}
                    onClick={() => applySolution(sol)}
                  >
                    <span className="solution-rank">#{sol.rank}</span>
                    <b>{Math.round(sol.score).toLocaleString("zh-CN")}</b>
                    <span className="solution-team">{sol.team.map((m) => heroName(m.heroId)).join(" · ")}</span>
                    <span className="solution-pets">{sol.team.map((m) => (m.pet ? petMap[m.pet]?.name ?? m.pet : "无奇波")).join(" / ")}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="team-row">
            {team.map((member, i) => renderMember(member, i))}
          </div>
          <div className="team-row pet-cards-row" aria-label="奇波培养">
            {team.map((member, i) => {
              const pet = member.pet ? petMap[member.pet] : undefined;
              const profile = member.pet ? petBuildData?.pets[member.pet] : undefined;
              const opts = { elements: mainElements, isPartner: i === active };
              const buffs = member.heroId && profile && petBuildData
                ? petTeamBuffs(pet, opts, { data: petBuildData, profile, build: member.petBuild }, battle) : [];
              return <PetBuildCard key={i} role={i === active ? "主控" : `队友 ${i}`}
                petId={member.pet} pet={pet} options={petOptions} data={petBuildData} build={member.petBuild}
                objective={sampleComponent} target={opts} battle={battle} buffs={buffs} delta={petDamageDeltas[i]}
                onPet={(id) => {
                  const petSkill = id ? petMap[id] : undefined;
                  const profile = id ? petBuildData?.pets[id] : undefined;
                  const next = id && petSkill && profile && petBuildData && sampleComponent
                    ? recommendPetBuild(petBuildData, profile, petSkill, sampleComponent, opts, undefined, false)
                    : undefined;
                  patchMember(i, { pet: id || null, petBuild: next });
                }}
                onBuild={(petBuild) => patchMember(i, { petBuild })} />;
            })}
          </div>

          <Panel title={`主控生效增益 · ${shownBundles.length + ctx.modEntries.length + selfModCount} 条`}>
            <div className="muted" style={{ marginBottom: 6 }}>
              列出模型计入的增益。同名具名增益只算一次；奇波只放特技，队友默认放星鸣技和星决技，明确有多次充能的按原文计算。悬停来源可看原文。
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
                                  : m.kind === "vulnerability"
                                    ? "敌方易伤"
                                    : m.kind === "breakDamage"
                                      ? "架势破坏增伤"
                                      : m.kind === "breakNonOverload"
                                        ? "架势破坏·非超限增伤"
                                        : "全属性伤害"}{" "}
                            +{m.value}%
                          </em>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {stats && (selfMods.damage || selfMods.overloadDamage || selfMods.allElement || selfMods.overloadElement) && (
                <div className="buff-group">
                  <div className="buff-group-title">携带者自身乘区（套装 / 灵子）</div>
                  {([
                    ["造成伤害", selfMods.damage],
                    ["超限伤害", selfMods.overloadDamage],
                    ["全属性伤害", selfMods.allElement],
                    ["敌方易伤", selfMods.vulnerability],
                    ["架势破坏增伤", selfMods.breakDamage],
                    ["架势破坏·非超限", selfMods.breakNonOverload],
                  ] as const).map(([label, value]) => value ? (
                    <div key={label} className="buff-row">
                      <div className="buff-top">
                        <span className="buff-src">{label}</span>
                        <span className="buff-vals"><em>+{value}%</em></span>
                      </div>
                    </div>
                  ) : null)}
                  {Object.entries(selfMods.overloadElement ?? {}).map(([element, value]) => (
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
          </Panel>

          <div className="build-summary-row">
          <Panel title={`最终面板 · ${heroName(team[active].heroId)}`}>
            <div className="stat-grid">
              {ATTR_ROWS.map((a) => (
                <div key={a.id} className="stat-cell">
                  <span>
                    {attrIcon(a.id) && <img className="stat-icon" src={attrIcon(a.id)!} alt="" loading="lazy" />}
                    {a.tip ? <Term tip={a.tip}>{a.label}</Term> : a.label}
                  </span>
                  <b>{fmt(previewPanel[a.id] ?? 0, a.pct)}</b>
                </div>
              ))}
            </div>
            <p className="muted stat-note">
              数值是<b>最终面板</b>：{end ? '面板和单段预览取轴末状态，各行伤害使用该行实际状态。' : '未配置输出轴时按静态预览。'}
              {!!axisResult?.uncertain.length && '输出轴没有时间戳，限时增益按触发后未过期估算。'}<br />
              <b>暴击率 / 暴击伤害</b>只作用于常规伤害；<b>超限会心</b>只作用于超限伤害（印记超限），按固定 2 倍暴击结算、不吃暴击伤害。
            </p>
          </Panel>

          <Panel title="印记供给" className={markShort ? "panel-danger" : ""}>
            <p className="muted">队友与奇波来源按开场可用计入；主控技能产出请在输出轴里填写。轴按顺序结算，不借未来印记。</p>
            {axisResult && (
              <div className="axis-mark-summary">
                <div className="axis-mark-line"><span className="muted">开场库存</span>{Object.entries(opening).length ? Object.entries(opening).map(([el, n]) => <span key={el} className="mark-chip">{MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" />}{el} <b>×{n}</b></span>) : <span className="muted">无</span>}</div>
                <div className="axis-mark-line"><span className="muted">轴内消耗</span>{Object.entries(axisResult.consumption).length ? Object.entries(axisResult.consumption).map(([el, n]) => <span key={el} className="mark-chip need">{MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" />}{el} <b>×{n}</b></span>) : <span className="muted">无</span>}</div>
                <div className="axis-mark-line"><span className="muted">轴内产出</span>{Object.entries(axisResult.production).length ? Object.entries(axisResult.production).map(([el, n]) => <span key={el} className="mark-chip">{MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" />}{el} <b>×{n}</b></span>) : <span className="muted">无</span>}</div>
                {axisResult.failures.length > 0
                  ? <div className="t-gap">印记不足：{axisResult.failures.map(f => `${f.component.name}（${f.missing.join("、")}）`).join("；")}</div>
                  : <div className="t-gap ok">✓ 按顺序结算通过</div>}
              </div>
            )}
            <div className="mark-row">
              {Object.entries(ctx.marks).length === 0 && (
                <span className="muted">未从当前队伍技能中识别到印记产出</span>
              )}
              {Object.entries(ctx.marks).map(([el, n]) => (
                <span key={el} className="mark-chip">
                  {MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" loading="lazy" />}
                  {el}印记 <b>×{n}</b>
                </span>
              ))}
            </div>
            {ctx.markSources.length > 0 && (
              <ul className="mark-sources" aria-label="印记来源与冷却">
                {ctx.markSources.map(({ label, produces, cooldown, detail, skillLevel }, i) => {
                  const [seat, owner, ...skill] = label.split(" · ");
                  return (
                    <li key={`${label}:${i}`}>
                      <span className="mark-source-name">
                        <small>{seat} · {owner}</small>
                        <Term tip={detail.trim()} content={detail.trim() ? <SkillText text={detail.trim()} /> : undefined}>
                          <b>{skill.join(" · ") || owner}{skillLevel !== undefined && ` · Lv${skillLevel}`}</b>
                        </Term>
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
          </Panel>
          </div>

          {axisResult && axisEntries.length > 0 && (
            <Panel title={`输出轴结算 · ${Math.round(axisResult.total + technique.total).toLocaleString("zh-CN")}`}>
              <p className="muted">按轴顺序逐段结算，未成功支付的印记不产生对应超限。第 0 条为主控奇波特技。总伤不是循环 DPS。{axisResult.rows.some(row => row.derived === '绽放') && '绽放按第 4 次有效命中触发估算，范围人数沿用对应印记段。'}</p>
              <AxisShareSummary
                entries={[
                  ...technique.parts.map(({ component }) => ({ component, groupId: 'main-pet-technique', skillTitle: techniqueTitle, rowNumber: 0 })),
                  ...axisResult.rows.map((row, index) => {
                    const segment = resolvedAxis[row.parent ?? index];
                    return { component: row.component, groupId: segment.groupId, skillTitle: segment.skillTitle, rowNumber: index + 1 };
                  }),
                ]}
                rows={[
                  ...technique.parts.map(({ component, damage }) => ({ component, damage, before: {}, after: {}, failed: [], ok: true })),
                  ...axisResult.rows,
                ]}
                groups={technique.parts.length ? [{ id: 'main-pet-technique', name: '主控奇波特技', description: '', color: 'var(--violet)' }, ...axisGroups] : axisGroups}
              />
              <AxisResultList rows={[
                ...(technique.parts.length ? [
                  <div key="main-pet-technique" className="axis-result-row">
                    <span className="axis-result-order">0</span>
                    <span className="axis-result-name">{techniqueTitle}（特技）</span>
                    <span className={`axis-result-element skill-text-${elementTone(technique.parts[0].component.element) ?? 'neutral'}`}>
                      {[...new Set(technique.parts.map(({ component }) => component.element))].join('/')}
                    </span>
                    <span className="axis-result-damage">{Math.round(technique.total).toLocaleString("zh-CN")}</span>
                    <span className="axis-result-marks">
                      <span className="axis-result-held" role="note" onClick={(event) => showHint("奇波特技不占用轴里的印记", event.currentTarget)}>
                        <span className="axis-result-held-label">持有</span>
                        <span className="axis-result-held-empty">—</span>
                      </span>
                      <Term
                        tip=""
                        content={
                          <div className="pet-technique-steps">
                            {technique.parts.map(({ component, result }) => (
                              <div key={component.key}>
                                <p className="muted">
                                  {component.name} · {component.ratio}%
                                  {component.hits > 1 ? ` ×${component.hits}` : ""} · {component.element}
                                </p>
                                <DamageSteps result={result} />
                              </div>
                            ))}
                          </div>
                        }
                      >
                        <button type="button" className="axis-result-calc">查看计算过程</button>
                      </Term>
                    </span>
                  </div>,
                ] : []),
                ...axisResult.rows.map((row, i) => {
                // 只列这一行真正变化了的印记；第二行始终保留，保证每段高度一致。
                const changes = Array.from(new Set([...Object.keys(row.before), ...Object.keys(row.after)]))
                  .map((element) => ({ element, from: row.before[element] ?? 0, to: row.after[element] ?? 0 }))
                  .filter((change) => change.from !== change.to);
                // 这一段结算完还捏在手里的印记（轴按顺序记账，后面的段只能用这些）。
                const held = Object.entries(row.after).filter(([, count]) => count > 0);
                const tone = elementTone(row.component.element);
                // 与结算同源：这里重算一次只为拿到代入数字的过程。
                const snapshot = row.snapshot;
                const rowDamage = stats && !row.skipped
                  ? computeDamage(row.component, snapshot?.panel ?? stats.totals, team[active].level, axisTarget(row.component.element), snapshot?.mods ?? teamMods)
                  : null;
                const rowStats = stats && snapshot ? {
                  ...stats, totals: snapshot.panel, bundles: [...stats.bundles, ...snapshot.bonuses],
                  selfMods: mergeTeamMods(stats.selfMods, { overloadDamage: snapshot.overloadDamage }),
                } : stats;
                const rowExplain = rowStats && data ? explainDamage(data.attributes, rowStats, row.component, ctx.modEntries) : undefined;
                // 命中多名敌人时，显示「单段伤害 ×N」，而不是把倍数揉进一个数字里。
                const rowHits = row.targets ?? 1;
                const perHit = rowHits > 1 ? row.damage / rowHits : row.damage;
                return (
                  <div key={`${row.component.key}:${i}`} className={`axis-result-row ${row.ok ? "" : "bad"}`}>
                    <span className="axis-result-order">{i + 1}</span>
                    <span className="axis-result-name">{resolvedAxis[row.parent ?? i]?.skillTitle} · {row.component.name}</span>
                    <span className={`axis-result-element ${tone ? `skill-text-${tone}` : "muted"}`}>{row.component.element}</span>
                    <span className="axis-result-damage">
                      {Math.round(perHit).toLocaleString("zh-CN")}
                      {rowHits > 1 && <em className="axis-result-hits">×{rowHits}</em>}
                    </span>
                    <span className="axis-result-marks">
                      {changes.map((change) => {
                        const spend = change.to < change.from;
                        return (
                          <span
                            key={change.element}
                            className={`mark-chip axis-mark-chip ${spend ? "spend" : "gain"}`}
                            onClick={(event) => showHint(`${change.element}印记 ${change.from} → ${change.to}`, event.currentTarget)}
                          >
                            {MARK_ICON[change.element] && (
                              <img className="mark-icon" src={MARK_ICON[change.element]} alt="" loading="lazy" />
                            )}
                            {change.element}
                            <b>{spend ? "−" : "+"}{Math.abs(change.to - change.from)}</b>
                          </span>
                        );
                      })}
                      {!row.ok && row.failed.map((failure) => {
                        const element = failure.charAt(0);
                        const amount = failure.split(/\s+/).pop() ?? failure;
                        return (
                          <span key={failure} className="mark-chip axis-mark-chip lack" onClick={(event) => showHint(failure, event.currentTarget)}>
                            {MARK_ICON[element] && <img className="mark-icon" src={MARK_ICON[element]} alt="" loading="lazy" />}
                            {element} <b>缺 {amount}</b>
                          </span>
                        );
                      })}
                      {/* 结算后的当前持有量：轴按顺序记账，这就是下一段能用的库存。 */}
                      <span className="axis-result-held" role="note" onClick={(event) => showHint("这一段结算后当前持有的印记", event.currentTarget)}>
                        <span className="axis-result-held-label">持有</span>
                        {held.length ? held.map(([element, count]) => (
                          <span key={element} className="axis-held-chip">
                            {MARK_ICON[element] && <img className="mark-icon" src={MARK_ICON[element]} alt="" loading="lazy" />}
                            {element}<b>{count}</b>
                          </span>
                        )) : <span className="axis-result-held-empty">—</span>}
                      </span>
                      {row.skipped && <span className="t-gap">{row.skipped}</span>}
                      {rowDamage && (
                        <Term
                          tip=""
                          content={
                            <DamageSteps
                              result={rowDamage}
                              explanation={rowExplain}
                              overloadCritRate={(rowStats?.totals["231"] ?? 0) / 1e4}
                            />
                          }
                        >
                          <button type="button" className="axis-result-calc">查看计算过程</button>
                        </Term>
                      )}
                    </span>
                  </div>
                );
              })]} />
            </Panel>
          )}

          <Panel
            title="技能段伤害"
            extra={<span className="muted" style={{ fontWeight: 400, fontSize: 10 }}>· 随右侧配置实时重算</span>}
          >
            {parsed.map((p) => (
              <div key={p.id} className="skill-block">
                <div className="skill-head">
                  {(() => {
                    const icon = heroSkills?.skills.find((s) => s.id === p.id)?.icon;
                    return icon ? <img className="skill-icon" src={icon} alt="" loading="lazy" /> : null;
                  })()}
                  <Term tip={p.description} content={<SkillText text={p.description} />}><b>{p.title}</b></Term>
                  <span className="muted">{p.kind} · Lv{p.level}</span>
                </div>
                <p className="muted skill-dmg-note">
    
                </p>
                <div className="table-wrap">
                <table className="dmg-table">
                  <thead>
                    <tr><th>段</th><th>倍率</th><th>类型</th><th className="r">非暴击</th><th className="r">暴击</th><th className="r">期望</th></tr>
                  </thead>
                  <tbody>
                    {p.damage.map((d) => {
                      const r = computeDamage(d, previewPanel, team[active].level, targetFor(d), previewMods);
                      return (
                        <tr key={d.key} className={d.reference ? "is-reference" : undefined}>
                          <td>
                            <Term tip={d.sourceText}>{d.name}</Term>
                            {d.reference ? <span className="ref-tag">参考</span> : null}
                          </td>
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
          </Panel>

        </section>
      </div>
    </>
  );
}
