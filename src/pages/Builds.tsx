import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  loadHeroSkills,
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
import { computeStats } from '../logic/stats';
import { DataVersionError } from '../data/client';
import type { DamageComponent, ParsedSkill } from '../logic/skills';
import { compileSkills, pinLevelKeys, resolveAxis, suggestedProduction } from '../combat/axisCompiler';
import { shortfallText } from '../combat/engine/shortfall';
import { preparationText, receiptText } from '../combat/engine/resourceReport';
import { rowFactsText } from '../combat/engine/rowFacts';
import { markSupplyText } from '../combat/engine/markSupply';
import { targetAtHit } from '../combat/engine/timeline';
import { preparationNotes } from '../combat/rules/preparation';
import { favorabilityOf } from '../combat/rules/favorability';
import { bondBundle } from '../combat/engine/petBond';
import { elementTone } from "../logic/richText";
import { explainDamage } from "../logic/damageExplain";
import { computeDamage, computeHeal, DEFAULT_TARGET, elementAdvantage, type TargetProfile } from "../logic/damage";
import {
  elementsFromTags,
  heroDamageElements,
  loadPetSkills,
  type PetSkillsMap,
} from "../logic/team";
import {
  type HeroSkillSelections,
  type TeamMemberState,
  type TeamSolveInput,
  type TeamSolveOutput,
  type TeamSolveSolution,
} from "../combat/contracts";
import { SolverCancelledError, solveTeamInWorker, type SolverRun } from "../logic/solveWorker";
import type { ComputeBackend } from "../logic/computeBackend";
import SolveStatusSummary from "../components/SolveStatusSummary";
import { copyText } from "../ui/clipboard";
import { gradeFor, setHeroGrade, useHeroGrades } from "../stores/heroGrades";
import Combobox from "../components/Combobox";
import SkillText from "../components/SkillText";
import Term from "../components/Term";
import PetBuildCard from "../components/PetBuildCard";
import MemberCard from "../components/MemberCard";
import HeroGradesPanel from "../components/HeroGradesPanel";
import TeamToolbar from "../components/TeamToolbar";
import SkillDamageCard from "../components/SkillDamageCard";
import TeamLocks from "../components/TeamLocks";
import AxisResultList from "../components/AxisResultList";
import { BATTLE_STATES, type BattleState } from "../logic/conditions";
import { showHint } from "../ui/Hint";
import { confirmAction, toast } from "../ui/feedback";
import { teamReplay } from '../combat/replayTeam';
import { memberEffects } from '../combat/engine/memberEffects';
import DamageSteps from "../components/DamageSteps";
import { loadPetBuildData, type PetBuildData } from "../logic/petBuild";
import { loadSoulessence, SOUL_MAX_STAR, type SoulessenceData, type SoulChoice } from "../logic/soulessence";
import { loadHeroSegments, type HeroSegmentBundle } from '../logic/heroSegments';
import { recommendPetBuild } from "../logic/petRecommend";
import { axisWeights } from '../combat/optimizer/gearSearch';
import AxisPanel from "../components/AxisPanel";
import AxisShareSummary from "../components/AxisShareSummary";
import { parseAxisShare, type AxisGroup, type AxisSegmentState, type AxisShare } from "../logic/axis";
import { readAxisShare, saveAxisShare } from "../stores/axis";
import { buildSolveStore } from "../stores/solveResults";
import { buildTargetStore } from "../stores/targetConfig";
import { loadTeamConfig, saveTeamConfig } from "../stores/rotationTeam";
import { Panel } from "../ui/Panel";
import { attrIcon, MARK_ICON } from "../logic/icons";
import { importTeamToNotes } from "../logic/teamNotes";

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

type AxisSolveSnapshot = Pick<TeamSolveOutput, "score" | "heroScore" | "petScore" | "coverage" | "missingMarks" | "blockedRows" | "team"> & {
  axisKey: string;
  targetKey: string;
  skillSelections: HeroSkillSelections;
  computeBackend?: ComputeBackend;
};

function summaryOf(snapshot: Pick<AxisSolveSnapshot, "score" | "heroScore" | "petScore" | "coverage" | "missingMarks" | "blockedRows" | "computeBackend">) {
  return {
    score: snapshot.score, heroScore: snapshot.heroScore, petScore: snapshot.petScore,
    coverage: snapshot.coverage, missingMarks: snapshot.missingMarks, blockedRows: snapshot.blockedRows,
    computeBackend: snapshot.computeBackend,
  };
}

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
  const [lockedTeammates, setLockedTeammates] = useState<[string | null, string | null]>([null, null]);
  const [lockedPets, setLockedPets] = useState<[string | null, string | null, string | null]>([null, null, null]);
  const active = 0;
  const [skillSelections, setSkillSelections] = useState<HeroSkillSelections>({});
  function changeSkillLevel(heroId: string, skillId: string, level: string) {
    if (heroId === mainHeroId && skillId === '10101422') setAxis(rows => pinLevelKeys(rows, parsed));
    setSkillSelections((current) => ({ ...current, [heroId]: { ...current[heroId], [skillId]: Number(level) } }));
  }
  const [target, setTarget] = useState<TargetProfile>(DEFAULT_TARGET);
  const [enemyId, setEnemyId] = useState("");
  const [enemyLevel, setEnemyLevel] = useState(60);
  const [savedAxis] = useState<AxisShare | null>(() => readAxisShare());
  const [axis, setAxis] = useState<AxisSegmentState[]>(() => savedAxis?.segments ?? []);
  const [axisGroups, setAxisGroups] = useState<AxisGroup[]>(() => savedAxis?.groups ?? []);
  const [petFacts, setPetFacts] = useState<AxisShare['petFacts']>(() => savedAxis?.petFacts);
  const [supportFacts, setSupportFacts] = useState<AxisShare['supportFacts']>(() => savedAxis?.supportFacts);
  const [favorability, setFavorability] = useState<AxisShare['favorability']>(() => savedAxis?.favorability);
  const [axisReady, setAxisReady] = useState(false);
  const [battleStates, setBattleStates] = useState<BattleState>({});
  const [axisIoOpen, setAxisIoOpen] = useState(false);
  const [axisIoText, setAxisIoText] = useState("");
  const [axisIoHint, setAxisIoHint] = useState("—");
  const heroGrades = useHeroGrades();
  // 「调整角色定弦」里改了档位，已经在场上的同角色也跟着变。
  useEffect(() => {
    setTeam((t) => (t ? t.map((m) => (m.heroId && (heroGrades[m.heroId] ?? 0) !== m.grade ? { ...m, grade: heroGrades[m.heroId] ?? 0 } : m)) : t));
  }, [heroGrades]);
  useEffect(() => {
    if (data && team) saveTeamConfig('builds', team);
  }, [data, team]);
  useEffect(() => {
    // 主控换人后，原先锁定的队友若与主控同角色必须解除，避免不可满足的配队约束。
    const mainHeroId = team?.[active]?.heroId;
    setLockedTeammates(previous => previous.some(id => id && id === mainHeroId)
      ? previous.map(id => id === mainHeroId ? null : id) as [string | null, string | null]
      : previous);
  }, [team, active]);
  useEffect(() => {
    if (!data) return;
    // 配队锁定与右侧角色/奇波卡双向同步：选角色/奇波即填入卡片，选「不锁定」即清空对应卡片。
    setTeam(current => {
      if (!current) return current;
      let changed = false;
      const next = current.map((member, index) => {
        let picked = member;
        if (index > 0) {
          const lockedHero = lockedTeammates[index - 1] ?? "";
          if (picked.heroId !== lockedHero) {
            picked = { ...newMember(lockedHero), pet: picked.pet, ...(picked.petBuild ? { petBuild: picked.petBuild } : {}) };
            changed = true;
          }
        }
        const lockedPet = lockedPets[index] ?? null;
        if (picked.pet !== lockedPet) {
          picked = { ...picked, pet: lockedPet, petBuild: undefined };
          changed = true;
        }
        return picked;
      });
      return changed ? next : current;
    });
  }, [data, lockedTeammates, lockedPets]);
  const [solving, setSolving] = useState(false);
  /** 当前显示的候选排名，0 表示手动改过。 */
  const [solutions, setSolutions] = useState<TeamSolveSolution[]>([]);
  const [solutionRank, setSolutionRank] = useState(0);
  const solveRunRef = useRef<SolverRun | null>(null);
  const [solveMsg, setSolveMsg] = useState("");
  const [solveBackend, setSolveBackend] = useState<ComputeBackend | null>(null);
  const [teamResult, setTeamResult] = useState<AxisSolveSnapshot | null>(null);
  const [solveError, setSolveError] = useState("");
  const restoreSolveRef = useRef<{ key: string } | null>(null);
  const solveKeyRef = useRef<string | null>(null);

  useEffect(() => {
    // 所有批次检查通过后再恢复队伍，避免临时用正文回退求解或覆盖旧存档。
    const enemyData = loadEnemyBreak().catch(error => {
      if (error instanceof DataVersionError) throw error;
      return {};
    });
    Promise.all([loadLoadout(), loadHeroSkills(), loadPetSkills(), loadEnemies(), loadPetBuildData(), loadSoulessence(), loadHeroSegments(), enemyData])
      .then(([l, s, p, e, builds, souls, segments, breaks]) => {
        setHeroSegments(segments);
        setEnemyBreak(breaks);
        setData(l);
        setSkillsMap(s);
        setPetMap(p);
        setPetBuildData(builds);
        setSoulData(souls);
        setEnemies(e);
        const fallback = l.heroes.find((h) => h.id === "107001")?.id ?? l.heroes[0]?.id ?? "";
        const restored = savedAxis && l.heroes.some((h) => h.id === savedAxis.heroId) ? savedAxis.heroId : fallback;
        const def = e.find((x) => x.name === "迅狼") ?? e[0];
        const savedSolve = buildSolveStore.get();
        const canRestore = !!savedSolve && savedSolve.heroId === restored &&
          savedSolve.team.every(member => !member.heroId || l.heroes.some(h => h.id === member.heroId));
        const ownTeam = loadTeamConfig('builds');
        const canRestoreOwn = !!ownTeam && ownTeam.every(member => !member.heroId || l.heroes.some(h => h.id === member.heroId));
        const savedTarget = buildTargetStore.get();
        const validTarget = savedTarget && (savedTarget.enemyId === "" || e.some(x => x.id === savedTarget.enemyId))
          ? savedTarget : null;
        const fallbackTarget = savedSolve && canRestore ? savedSolve : null;
        setEnemyId(validTarget?.enemyId ?? (fallbackTarget && e.some(x => x.id === fallbackTarget.enemyId)
          ? fallbackTarget.enemyId : (def?.id ?? "")));
        setEnemyLevel(validTarget?.enemyLevel ?? fallbackTarget?.enemyLevel ?? 60);
        if (validTarget) {
          setTarget(validTarget.target);
          setBattleStates(validTarget.battleStates);
        } else if (fallbackTarget) {
          setTarget(fallbackTarget.target);
          setBattleStates(fallbackTarget.battleStates);
        }
        if (savedSolve && canRestore) {
          setTeam(savedSolve.team);
          setSkillSelections(savedSolve.skillSelections);
          // 恢复存档里保存的锁定约束；旧存档没有锁定时才按队伍槽位推导，避免与保存键不一致而清空结果。
          setLockedTeammates(savedSolve.lockedTeammates
            ?? [savedSolve.team[1]?.heroId || null, savedSolve.team[2]?.heroId || null]);
          setLockedPets(savedSolve.lockedPets
            ?? [savedSolve.team[0]?.pet ?? null, savedSolve.team[1]?.pet ?? null, savedSolve.team[2]?.pet ?? null]);
          setSolutions(savedSolve.solutions);
          setSolutionRank(savedSolve.solutionRank);
          setSolveBackend(savedSolve.summary.computeBackend ?? null);
          setTeamResult({
            ...savedSolve.summary,
            blockedRows: savedSolve.summary.blockedRows ?? [],
            team: savedSolve.team,
            axisKey: savedSolve.axisKey,
            targetKey: savedSolve.targetKey,
            skillSelections: savedSolve.skillSelections,
            computeBackend: savedSolve.summary.computeBackend,
          });
          restoreSolveRef.current = { key: savedSolve.key };
        } else if (ownTeam && canRestoreOwn) {
          setTeam(ownTeam);
          setLockedTeammates([ownTeam[1]?.heroId || null, ownTeam[2]?.heroId || null]);
          setLockedPets([ownTeam[0]?.pet ?? null, ownTeam[1]?.pet ?? null, ownTeam[2]?.pet ?? null]);
          if (savedAxis && restored === savedAxis.heroId && savedAxis.skillLevels) {
            setSkillSelections({ [restored]: savedAxis.skillLevels });
          }
        } else {
          setTeam([newMember(restored), newMember(""), newMember("")]);
          if (savedAxis && restored === savedAxis.heroId && savedAxis.skillLevels) {
            setSkillSelections({ [restored]: savedAxis.skillLevels });
          }
        }
        if (savedAxis && restored !== savedAxis.heroId) {
          setAxis([]);
          setAxisGroups([]);
          setPetFacts(undefined);
          setSupportFacts(undefined);
          setFavorability(undefined);
        }
        setAxisReady(true);
      })
      .catch((e) => setErr(String(e)));
  }, [savedAxis]);

  useEffect(() => {
    if (!axisReady) return;
    buildTargetStore.set({ enemyId, enemyLevel, target, battleStates });
  }, [axisReady, enemyId, enemyLevel, target, battleStates]);

  const savedHeroId = team?.[active]?.heroId ?? "";
  useEffect(() => {
    if (!axisReady || !savedHeroId) return;
    saveAxisShare({
      version: 1,
      heroId: savedHeroId,
      heroName: skillsMap?.[savedHeroId]?.name,
      skillLevels: skillSelections[savedHeroId], petFacts, supportFacts, favorability,
      segments: axis,
      groups: axisGroups,
    });
  }, [axis, axisGroups, axisReady, savedHeroId, skillSelections, skillsMap, petFacts, supportFacts, favorability]);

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

  // 先解析动作，再由页面与 Worker 共用的计数规则提取施放事实。
  const mainHeroId = team?.[active]?.heroId ?? '';
  const heroSkills = skillsMap?.[mainHeroId];
  const mainSkillLevels = skillSelections[mainHeroId];
  const mainGrade = team?.[active]?.grade ?? 0;
  const parsed = useMemo(() => compileSkills(mainHeroId, heroSkills, mainSkillLevels, heroSegments, mainGrade),
    [mainHeroId, heroSkills, mainSkillLevels, heroSegments, mainGrade]);
  const { resolvedAxis, unresolvedAxis, axisEntries } = useMemo(() => resolveAxis(axis, parsed), [axis, parsed]);

  const enemy = enemies.find((e) => e.id === enemyId) ?? null;
  const enemyDef = enemy ? enemyDefense(enemy, enemyLevel) : target.defense;
  const enemyBreakInfo = enemy ? enemyBreak[enemy.id] : undefined;
  const axisTarget = useMemo(() => (element: string): TargetProfile => enemy ? {
    ...target, level: enemyLevel, defense: enemyDef, canBreak: enemyBreakInfo?.canBreak,
    enemyCategory: enemy.category, enemyElements: enemyElements(enemy),
    advantage: elementAdvantage(element.split('/')[0], enemyElements(enemy)),
  } : { ...target, advantage: 0 }, [enemy, enemyLevel, enemyDef, enemyBreakInfo, target]);

  /** 属性 id → 名称与单位（百分比 / 固定值） */
  const attrIndex = useMemo(() => {
    const m = new Map<string, { name: string; pct: boolean }>();
    for (const a of data?.attributes ?? []) m.set(a.id, { name: a.name, pct: a.groupType === 0 || a.groupType === 2 });
    return m;
  }, [data]);

  const fmtAttr = (id: string, v: number) => {
    const meta = attrIndex.get(id);
    const pct = meta ? meta.pct : !id.startsWith("2");
    const name = meta?.name ?? '其他属性';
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

  const evaluateTeam = useMemo(() => {
    if (!data || !hero || !petMap || !skillsMap) return null;
    return teamReplay({ data, hero, petMap, heroSkills: skillsMap, mainIndex: active, axis: axisEntries, favorability, preparation: { petFacts, supportFacts },
      petBuildData: petBuildData ?? undefined, soulData: soulData ?? undefined, skillSelections, battle, targetFor: axisTarget }, 'page');
  }, [data, hero, petMap, skillsMap, axisEntries, active, petBuildData, skillSelections, soulData, battle, axisTarget, petFacts, supportFacts, favorability]);
  const evaluation = useMemo(() => team && evaluateTeam?.(team), [team, evaluateTeam]);
  // Worker 的进度、弹层和导出框也会触发渲染。只有队伍或结算条件改变时才重选三次撤宠分支。
  const petDamageDeltas = useMemo(() => {
    if (!team || !evaluateTeam || !evaluation || !axisEntries.length) return [null, null, null];
    return team.map((m, mi) => {
      if (!m.heroId || !m.pet) return null;
      const without = team.map((member, i) => i === mi ? { ...member, pet: null, petBuild: undefined } : member);
      return evaluation.score - evaluateTeam(without).score;
    });
  }, [team, evaluateTeam, evaluation, axisEntries.length]);

  /** 每名角色各自的套装与词条（只算自己的装备，不叠队友增益） */
  const memberStats = useMemo(
    () => (team && data ? team.map((m, i) => {
      const h = data.heroes.find((x) => x.id === m.heroId);
      const bond = evaluation?.bonds[i];
      return h
        ? computeStats(data, h, { ...m, favorability: favorabilityOf(h, favorability) }, bond ? [bondBundle(bond)] : [], soulData, heroDamageElements(skillsMap?.[m.heroId]), { eventAxis: true })
        : null;
    }) : []),
    [data, team, soulData, skillsMap, favorability, evaluation]
  );
  const axisKey = JSON.stringify(axisEntries.map(e => [e.component.key, e.hits, e.consume, e.produce, e.delayMs, e.breakAfterHit, e.restoreBefore, e.beforeAction]));
  function teamLocks(teamNext: Member[]) {
    return {
      teammates: [teamNext[1]?.heroId || null, teamNext[2]?.heroId || null] as [string | null, string | null],
      pets: [teamNext[0]?.pet ?? null, teamNext[1]?.pet ?? null, teamNext[2]?.pet ?? null] as [string | null, string | null, string | null],
    };
  }
  function solveKeysFor(
    teamNext: Member[] | null | undefined,
    lockTeammates: [string | null, string | null],
    lockPets: [string | null, string | null, string | null],
  ) {
    const nextTargetKey = JSON.stringify([
      enemyId, enemyLevel, target, battle, heroGrades, teamNext?.[active]?.level,
      petFacts, supportFacts, favorability, lockTeammates, lockPets,
    ]);
    return {
      targetKey: nextTargetKey,
      solveKey: JSON.stringify([axisKey, nextTargetKey, skillSelections, mainHeroId, mainGrade]),
    };
  }
  const { targetKey, solveKey: buildSolveKey } = solveKeysFor(team, lockedTeammates, lockedPets);
  const solveVersion = useRef(0);
  function invalidateSolve() {
    // 点击后到 Worker 创建前也可取消。旧任务迟到的进度、异常与 finally 均不得影响新任务。
    solveVersion.current++;
    solveRunRef.current?.cancel();
    solveRunRef.current = null;
  }
  function resetSolve() {
    setSolving(false);
    setSolveMsg('');
  }
  function clearSolveState() {
    resetSolve();
    setSolveError('');
    setSolveBackend(null);
    setSolutions([]);
    setSolutionRank(0);
    setTeamResult(null);
  }
  useEffect(() => {
    if (!axisReady) return;
    if (solveKeyRef.current === null) {
      solveKeyRef.current = buildSolveKey;
      const restored = restoreSolveRef.current;
      restoreSolveRef.current = null;
      if (restored && restored.key !== buildSolveKey) {
        clearSolveState();
        buildSolveStore.set(null);
      }
      return;
    }
    if (solveKeyRef.current === buildSolveKey) return;
    solveKeyRef.current = buildSolveKey;
    invalidateSolve();
    clearSolveState();
    buildSolveStore.set(null);
    // 清理函数只负责取消未完成任务，不把刚恢复的结果清掉。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [axisReady, buildSolveKey]);
  useEffect(() => () => invalidateSolve(), []);
  const displayedResult = teamResult?.team === team && teamResult.axisKey === axisKey && teamResult.targetKey === targetKey && teamResult.skillSelections === skillSelections
    ? teamResult : null;
  const sampleComponent = resolvedAxis[0]?.component ?? parsed[0]?.damage[0];

  /** 按当前敌人 + 该技能段的元素，生成目标参数（含克制层数） */
  function targetFor(component: { element: string }): TargetProfile {
    return axisTarget(component.element);
  }

  function persistSolve(
    solutionsNext: TeamSolveSolution[], rank: number, teamNext: Member[],
    summary: ReturnType<typeof summaryOf>,
    locks: ReturnType<typeof teamLocks>,
    keys: ReturnType<typeof solveKeysFor>,
  ) {
    buildSolveStore.set({
      heroId: teamNext[active]?.heroId ?? mainHeroId,
      key: keys.solveKey,
      axisKey,
      targetKey: keys.targetKey,
      solutions: solutionsNext,
      solutionRank: rank,
      team: teamNext,
      summary,
      skillSelections,
      enemyId,
      enemyLevel,
      target,
      battleStates,
      lockedTeammates: locks.teammates,
      lockedPets: locks.pets,
    });
  }

  async function runSolve() {
    if (!axisEntries.length || !data || !hero || !team || !petMap || !skillsMap || !sampleComponent) return;
    const version = ++solveVersion.current;
    setSolving(true);
    setSolutions([]);
    setSolutionRank(0);
    setTeamResult(null);
    setSolveBackend(null);
    buildSolveStore.set(null);
    setSolveError("");
    setSolveMsg("准备中…");
    await new Promise((r) => setTimeout(r, 30));
    try {
      if (version !== solveVersion.current) return;
      const objective = sampleComponent;
      const input: Omit<TeamSolveInput, "onProgress"> = {
        data,
        petMap,
        petBuildData: petBuildData ?? undefined,
        soulData: soulData ?? undefined,
        currentTeam: team,
        locks: { teammates: [null, lockedTeammates[0], lockedTeammates[1]], pets: lockedPets },
        skillSelections,
        heroSkills: skillsMap,
        hero,
        mainIndex: active,
        component: objective,
        target: targetFor(objective),
        axis: axisEntries,
        axisEnemyElements: enemy ? enemyElements(enemy) : [],
        battleStates, favorability, preparation: { petFacts, supportFacts },
        refinePets: 4,
        requiredMarks: {},
        heroGrades,
        onlyMatched: false,
        level: team[active].level,
        grade: team[active].grade,
        beamWidth: 28,
        passes: 2,
      };
      const run = solveTeamInWorker(input, (message) => {
        if (version === solveVersion.current) setSolveMsg(message);
      }, (status) => {
        if (version === solveVersion.current) setSolveBackend(status.compute?.backend ?? status.backend);
      });
      solveRunRef.current = run;
      const out = await run.promise;
      if (version !== solveVersion.current) return;
      setSolveBackend(out.compute.backend);
      // 右侧卡片填入求解队伍后，配队锁定与卡片保持镜像，存档键也按镜像后的锁定计算。
      const locks = teamLocks(out.team);
      const keys = solveKeysFor(out.team, locks.teammates, locks.pets);
      solveKeyRef.current = keys.solveKey;
      setLockedTeammates(locks.teammates);
      setLockedPets(locks.pets);
      const snapshot: AxisSolveSnapshot = {
        score: out.score, heroScore: out.heroScore, petScore: out.petScore,
        coverage: out.coverage, missingMarks: out.missingMarks, blockedRows: out.blockedRows,
        team: out.team, axisKey, targetKey: keys.targetKey, skillSelections, computeBackend: out.compute.backend,
      };
      setTeam(out.team);
      setSolutions(out.recommendations);
      setSolutionRank(1);
      setTeamResult(snapshot);
      persistSolve(out.recommendations, 1, out.team, summaryOf(snapshot), locks, keys);
    } catch (error) {
      if (version === solveVersion.current && !(error instanceof SolverCancelledError)) {
        setSolveBackend(null);
        setSolveError(String(error));
      }
    } finally {
      if (version === solveVersion.current) {
        solveRunRef.current = null;
        resetSolve();
      }
    }
  }

  /** 切换到求解保留的某个搭配：整队一起换，下面的面板/奇波/增益都会按新队伍重算。 */
  function applySolution(solution: TeamSolveSolution) {
    const locks = teamLocks(solution.team);
    const keys = solveKeysFor(solution.team, locks.teammates, locks.pets);
    solveKeyRef.current = keys.solveKey;
    setLockedTeammates(locks.teammates);
    setLockedPets(locks.pets);
    const snapshot: AxisSolveSnapshot = {
      score: solution.score, heroScore: solution.heroScore, petScore: solution.petScore,
      coverage: solution.coverage, missingMarks: solution.missingMarks, blockedRows: solution.blockedRows,
      team: solution.team, axisKey, targetKey: keys.targetKey, skillSelections,
      computeBackend: teamResult?.computeBackend ?? solveBackend ?? undefined,
    };
    setTeam(solution.team);
    setSolutionRank(solution.rank);
    setTeamResult(snapshot);
    persistSolve(solutions, solution.rank, solution.team, summaryOf(snapshot), locks, keys);
  }

  /** 从技能段伤害卡直接加入主控输出轴，沿用添加伤害段的默认印记收支。 */
  function addSkillComponent(skill: ParsedSkill, component: DamageComponent) {
    const previous = resolvedAxis.map(item => item.component);
    const segment: AxisSegmentState = {
      id: `axis-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      componentKey: component.key,
      hits: 1,
      consume: { ...(component.requiredMarks ?? {}) },
      produce: suggestedProduction(skill, component, previous),
      groupId: null,
      delayMs: 0,
    };
    setAxis(current => [...current, segment]);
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

  function exportAxis() {
    if (!team) return;
    const heroId = team[active].heroId;
    const share: AxisShare = {
      version: 1,
      heroId,
      heroName: skillsMap?.[heroId]?.name,
      skillLevels: skillSelections[heroId], petFacts, supportFacts, favorability,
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
        grade: gradeFor(share.heroId),
        equipment: sameHero ? m.equipment : [null, null, null, null, null],
        soul: sameHero ? m.soul : undefined,
      } : m) : t);
      // v1 未指定等级时按默认最高档读旧序号，不能沿用页面此前选中的低等级解码兰香子反击。
      if (share.skillLevels || share.segments.some(s => s.componentKey.startsWith('10101422:seg:'))) {
        setSkillSelections(prev => ({ ...prev, [share.heroId]: share.skillLevels ?? {} }));
      }
      setPetFacts(share.petFacts);
      setSupportFacts(share.supportFacts);
      setFavorability(share.favorability);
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
  if (!evaluation || !evaluateTeam) return <div className="empty">没有可用的主控角色数据</div>;
  const { ctx, stats, teamMods, opening, axisResult, selfSkillBuffs } = evaluation;

  const mainPet = team[active];
  const mainPetSkill = mainPet.pet ? petMap[mainPet.pet] : undefined;
  const { technique, energy, shields, healing, echo } = evaluation;
  const techniqueTitle = `${mainPetSkill?.name} · ${technique.parts[0]?.component.name}`;

  const applied = memberEffects(ctx, selfSkillBuffs.bundles, axisResult, active, battle.broken && battle.breakable !== false);
  const renderMember = (member: Member, index: number, selectionOnly = false, extra?: ReactNode) => (
    <MemberCard
      key={index}
      member={member}
      index={index}
      active={index === active}
      selectionOnly={selectionOnly}
      extra={extra}
      data={data}
      team={team}
      skillsMap={skillsMap}
      soulData={soulData}
      memberStat={memberStats[index] ?? null}
      settled={{ facts: ctx.memberLayerInputs[index], effects: applied.get(index) ?? new Map(), preview: !axisEntries.length }}
      mainElements={mainElements}
      skillSelections={skillSelections}
      heroName={heroName}
      h2prof={h2prof}
      equipOptions={equipOptions}
      onPatch={patchMember}
      onHeroChange={(mi, heroId) => {
        patchMember(mi, { heroId, equipment: [null, null, null, null, null], soul: undefined });
        if (mi > 0) setLockedTeammates(previous => {
          const next: [string | null, string | null] = [...previous];
          next[mi - 1] = heroId || null;
          return next;
        });
        if (mi === active) {
          setAxis([]);
          setAxisGroups([]);
          setPetFacts(undefined);
          setSupportFacts(undefined);
          setFavorability(undefined);
        }
      }}
      onEquip={setEquip}
      onEquipPatch={patchEquip}
      onSoul={setSoul}
      onSkillLevel={changeSkillLevel}
    />
  );

  // 空轴取准备完成时，非空轴取最后一次事件后的状态。
  const end = axisResult.final;
  const shownBundles = [...ctx.bundles, ...(end?.bonuses ?? [])].filter((b) => Object.keys(b.attributes).length > 0);
  const previewPanel = end?.panel ?? stats?.totals ?? {};
  const previewMods = end?.mods ?? teamMods;
  const selfMods = stats.selfMods;
  const shownMods = [...ctx.modEntries.filter(m => !end?.pursuitCleared || m.kind !== 'breakNonOverload'), ...(end?.modifiers ?? [])].filter(m =>
    (m.kind !== 'breakDamage' && m.kind !== 'breakNonOverload') || ((end?.broken ?? battle.broken) && battle.breakable !== false));
  const selfModCount = stats
    ? (["damage", "overloadDamage", "allElement"] as const).filter((k) => selfMods[k]).length +
      Object.keys(selfMods.overloadElement ?? {}).length
    : 0;
  /** 只要当前这套配队供不上输出轴的印记需求，就把「印记供给」面板描红。 */
  const markShort = !!axisResult && axisResult.failures.length > 0;

  async function importRotationTeam() {
    const source = loadTeamConfig('rotation');
    if (!source) {
      toast("排轴模拟里还没有可导入的角色或奇波配置");
      return;
    }
    const nextTeam: Member[] = source.map(member => {
      const heroId = member.heroId && data?.heroes.some(h => h.id === member.heroId) ? member.heroId : "";
      const pet = member.pet && petMap?.[member.pet] ? member.pet : null;
      return {
        heroId,
        level: Number.isFinite(member.level) && member.level >= 1 ? member.level : 100,
        grade: heroId ? member.grade ?? gradeFor(heroId) : 0,
        equipment: Array.from({ length: 5 }, (_, i) => member.equipment?.[i] ?? null),
        ...(member.soul ? { soul: member.soul } : {}),
        pet,
        ...(pet && member.petBuild ? { petBuild: member.petBuild } : {}),
      };
    });
    if (!nextTeam.some(member => member.heroId || member.pet)) {
      toast("排轴模拟里没有可导入的角色或奇波配置");
      return;
    }
    const ok = await confirmAction({
      title: "导入排轴模拟配置？",
      message: "只把排轴模拟中的 3 名角色与 3 只奇波配置覆盖到毕业搭配的队伍卡片；不会导入输出轴、目标敌人或求解结果。",
      confirmLabel: "导入",
    });
    if (!ok) return;
    const mainChanged = nextTeam[active]?.heroId !== team?.[active]?.heroId;
    invalidateSolve();
    clearSolveState();
    buildSolveStore.set(null);
    setTeam(nextTeam);
    setLockedTeammates([nextTeam[1]?.heroId || null, nextTeam[2]?.heroId || null]);
    setLockedPets([nextTeam[0]?.pet ?? null, nextTeam[1]?.pet ?? null, nextTeam[2]?.pet ?? null]);
    if (mainChanged) {
      setAxis([]);
      setAxisGroups([]);
      setPetFacts(undefined);
      setSupportFacts(undefined);
      setFavorability(undefined);
    }
    toast("已导入排轴模拟的角色与奇波配置");
  }

  const canImportRotation = !!loadTeamConfig('rotation')?.some(member => member.heroId || member.pet);

  return (
    <>
      <p className="lede">
        左侧是主控与目标，右侧先显示三名角色的装备与灵子，下一行是各自的奇波与培养方案，再往下是主控面板和技能段伤害。
        奇波、灵子、队友技能与套装中真正作用于<b>友方 / 队伍 / 主控</b>的增益才会计入，且在界面标出来源。
        「调整角色定弦」用来预设每个角色拥有的定弦档位，换人或求解都会按它套用。
        改动右侧任一装备、灵子、星级、奇波或等级，下方面板与技能段伤害都会立即重算；「搜索最优解」只是先填一套方案。
      </p>

      <TeamToolbar
        onClear={() => {
          setTeam([newMember(team[0].heroId), newMember(""), newMember("")]);
          setLockedTeammates([null, null]);
          setLockedPets([null, null, null]);
          setTeamResult(null);
          setSolveBackend(null);
          setSolutions([]);
          setSolutionRank(0);
          buildSolveStore.set(null);
        }}
        onImportNotes={() => {
          if (team && petBuildData && skillsMap && data) void importTeamToNotes({
            data, team, skillsMap, skillSelections, petBuildData,
            petBondOf: (i) => evaluation?.bonds[i]?.pet,
          });
        }}
        canImportNotes={!!team?.some(m => m.heroId) && !!petBuildData && !!skillsMap && !!data}
        hasAxis={axisEntries.length > 0}
        solving={solving}
        onImportRotation={importRotationTeam}
        canImportRotation={canImportRotation}
      />

      <div className="build-controls-shortcut">
        <a href="#build-controls">回到求解设置 ↑</a>
      </div>

      {data && skillsMap && <HeroGradesPanel heroes={data.heroes} skillsMap={skillsMap} heroName={heroName} />}

      <div className="build-layout">
        <section className="build-left" id="build-controls" aria-label="求解设置">
          {renderMember(team[active], active, true, <TeamLocks
            heroes={data.heroes}
            skillsMap={skillsMap}
            mainHeroId={team[active].heroId}
            teamHeroIds={team.map(member => member.heroId)}
            lockedTeammates={lockedTeammates}
            onTeammates={setLockedTeammates}
            petOptions={petOptions}
            lockedPets={lockedPets}
            onPets={setLockedPets}
          />)}

          <Panel title="目标敌人" className="build-target">
            <div className="enemy-row">
              <Combobox
                className="enemy-combo"
                value={enemyId}
                options={enemies.map((e) => ({
                  value: e.id,
                  enemyId: e.id,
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
                aria-label="全程破架势：按目标已破架势估算增伤，不代表携带者主动破坏架势"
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
                        ? [`架势条 ${enemyBreakInfo.break}。缺少完整逐击削韧依据，不估算破坏时点。`,
                          ...evaluation.stagger.map(s => {
                            if (s.windows) return `${s.label}（${s.element ?? '全部'}）：` + s.windows.map(w =>
                              `${w.row ? `第${w.row}行` : '准备期'} ${w.start}秒起 ${s.percent}% × ${w.stacks}层，刷新至${Number(w.end.toFixed(3))}秒`).join('；');
                            const rows = s.rows.map(row => row ? `第${row}行` : '准备期').join('、');
                            const value = s.rows.length > 1 ? `${s.percent}% × ${s.rows.length}层` : `${s.percent}%`;
                            return `${s.label}（${rows}）：敌方${s.element ? `${s.element}属性` : ''}架势被破坏效率提高${value}，持续${s.seconds}秒。`;
                          }),
                          ...(evaluation.stagger.length ? ['按命中同一目标、无时间戳时未过期估算；同组奇波取最高档，不合计跨来源增幅，不作为伤害易伤。'] : []),
                        ].join('\n')
                        : "这只敌人不能破架势",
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

          <Panel title="输出轴 · 求最优解" className="build-axis">
            <AxisPanel segments={axis} groups={axisGroups} parsed={parsed} ledger={axisResult.rows} heroSkills={heroSkills} heroId={team[active].heroId}
              onChange={setAxis} onGroups={setAxisGroups} petFacts={petFacts} onPetFacts={setPetFacts}
              supportFacts={supportFacts} onSupportFacts={setSupportFacts}
              favorability={favorability} onFavorability={setFavorability}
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
                    <button type="button" onClick={() => { invalidateSolve(); resetSolve(); setSolveBackend(null); }}>
                      取消计算
                    </button>
                  )}
                </div>
              )}
            />
            <div className="muted" style={{ marginTop: 6 }}>
              {!hero ? "请先选择主控角色。" : unresolvedAxis.length
                ? `有 ${unresolvedAxis.length} 行无法匹配当前技能数据，已保留原轴，暂不结算。请核对技能等级或重新选择对应段。`
                : axisEntries.length
                ? "按这套轴的总期望伤害求最优；每段按自己的元素计算克制；印记按轴顺序结算，前面的段不能用后面才产出的印记。"
                : "先添加至少一个伤害段；然后按这套轴搜索装备、灵子、队友与奇波。"}
            </div>
            <div className="muted" style={{ marginTop: 4, fontSize: 10 }}>
              每轮遍历所有队友排列，再分阶段优化装备、奇波和灵子，不保证全部配装的全局最优。
              计分为主控轴与主控奇波特技，不含队友自身输出；未完整模拟能量循环和战斗时长。
            </div>

            {solveError && <p role="alert">求解失败：{solveError}</p>}
          </Panel>

        </section>

        {/* ================= 右：伤害 ================= */}
        <section className="build-right">
          <section className="solution-row" aria-label="求解结果候选">
            <div className="solution-row-head">
              <b>求解结果</b>
              <span className="muted" role="status">
                {solving ? '正在搜索配队方案…' : solutions.length
                  ? `按站位、角色与奇波组合取最优配装，展示前 ${solutions.length} 组（依次比较印记满足率、未触发行数与伤害），点击切换整队`
                  : '配置输出轴并点击「搜索最优解」后，这里会显示多套配队方案，点击即可切换。'}
              </span>
            </div>
            {(solveMsg || teamResult) && (
              <SolveStatusSummary
                backend={(solving ? solveBackend : teamResult?.computeBackend ?? solveBackend) ?? null}
                pending={solving}
                className="build-solution-summary"
              >
                {solving && <span className="solve-msg">{solveMsg}</span>}
                {!solving && teamResult && (
                  <span className="solve-score">
                    {!!teamResult.blockedRows?.length && <Term tip={teamResult.blockedRows.map(r => `编辑轴第 ${r.line} 行：${r.reason}`).join('\n')}>有 {teamResult.blockedRows.length} 行未触发 · </Term>}
                    {teamResult.coverage < 1
                      ? `印记缺口 ${Object.entries(teamResult.missingMarks ?? {}).map(([el, n]) => `${el}×${n}`).join("、") || `${Math.round((1 - teamResult.coverage) * 100)}%`} · 轴总伤`
                      : "输出轴总伤"}{" "}
                    <b>{Math.round(teamResult.score).toLocaleString("zh-CN")}</b>
                    {displayedResult ? " · 已填入队伍配装" : " · 这是求解快照，右侧改动后请以下方面板与轴结算为准"}
                  </span>
                )}
              </SolveStatusSummary>
            )}
            {solutions.length > 0 && (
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
                    <span className="solution-pets">{sol.team.map((m) => (m.pet ? petMap[m.pet]?.name ?? '未知奇波' : "无奇波")).join(" / ")}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
          <div className="team-row">
            {team.map((member, i) => renderMember(member, i))}
          </div>
          <div className="team-row pet-cards-row" aria-label="奇波培养">
            {team.map((member, i) => {
              const pet = member.pet ? petMap[member.pet] : undefined;
              const opts = { elements: mainElements, isPartner: i === active };
              const buffs = ctx.petBuffs[i];
              return <PetBuildCard key={i} role={i === active ? "主控" : `队友 ${i}`}
                petId={member.pet} pet={pet} options={petOptions} data={petBuildData} build={member.petBuild}
                objective={sampleComponent} target={opts} battle={battle} buffs={buffs} delta={petDamageDeltas[i]}
                openingParts={i === active ? technique.parts : undefined} report={evaluation.petReports[i]}
                recipients={memberStats.flatMap((stats, j) => stats ? [{ name: heroName(team[j].heroId), hp: stats.totals['5'], partner: i === j }] : [])}
                onPet={(id) => {
                  const petSkill = id ? petMap[id] : undefined;
                  const profile = id ? petBuildData?.pets[id] : undefined;
                  const next = id && petSkill && profile && petBuildData && sampleComponent
                    ? recommendPetBuild(petBuildData, profile, petSkill, sampleComponent, opts, undefined, false, axisWeights(axisEntries), petFacts?.[id])
                    : undefined;
                  patchMember(i, { pet: id || null, petBuild: next });
                  setLockedPets(previous => {
                    const updated: [string | null, string | null, string | null] = [...previous];
                    updated[i] = id || null;
                    return updated;
                  });
                }}
                onBuild={(petBuild) => patchMember(i, { petBuild })} />;
            })}
          </div>

          <Panel className="build-buffs" title={`主控生效增益 · ${shownBundles.length + shownMods.length + selfModCount} 条`}>
            <div className="muted" style={{ marginBottom: 6 }}>
              列出模型计入的增益。奇波只放轴首特技；队友按星携、星鸣和星决准备。推荐的拾取、追击和重击需要手动操作，具体顺序见下方印记面板的计划。悬停来源可看原文。
            </div>
            <div className="buff-list">
              {shownBundles.length === 0 && shownMods.length === 0 && selfModCount === 0 && (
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

              {shownMods.length > 0 && (
                <div className="buff-group">
                  <div className="buff-group-title">伤害公式修正</div>
                  {shownMods.map((m, i) => (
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
                                  : m.kind === 'defenseReduction' || m.kind === 'flatDefenseReduction' ? '敌方防御降低'
                                  : m.kind === "vulnerability"
                                    ? `${'element' in m ? m.element ?? '' : ''}敌方易伤`
                                    : m.kind === "breakDamage"
                                      ? "架势破坏增伤"
                                      : m.kind === "breakNonOverload"
                                        ? "架势破坏·非超限增伤"
                                        : "全属性伤害"}{" "}
                            +{m.value}{m.kind === 'flatDefenseReduction' ? ' 点' : '%'}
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
              <Term tip={'导入输出轴时可为每位角色指定 0–10 级好感度，未指定时按 1 级计算。星临者无好感加成。换人或求解时保留各角色自己的好感等级。'}>好感度</Term>：{team.flatMap(m => {
                const h = data.heroes.find(h => h.id === m.heroId);
                return h ? [`${h.name} ${h.favorability.length ? `Lv${favorabilityOf(h, favorability)}` : '无加成'}`] : [];
              }).join('、')}。<br />
              数值是<b>最终面板</b>：{axisEntries.length ? '面板和单段预览取轴末状态，各行伤害使用该行实际状态。' : '未配置输出轴时展示队友常规准备后的入场状态，保留可选印记，不预付主控技能。'}
              {axisResult.rows[0]?.time !== undefined ? '按导入的行前间隔推进主控状态，未填间隔按零处理。队友、奇波及装备的限时增益从交接开始计时，未注明时长的效果按持续有效估算。'
                : !!axisResult?.uncertain.length && '输出轴没有时间戳，限时增益按触发后未过期估算。'}
              {!!ctx.preparedGear?.active.length && '同一套装或灵子的同一效果暂取已触发的最高值。'}
              {axisResult.uncertain.includes('1901100:time') && '点滴积累缺少经过秒数，未计入叠层。'}
              {axisResult.uncertain.includes('11200213:healTime') && '艾妮丝星决按完整周期列出治疗，轴内无法确定首次治疗时点，不预付其增益。'}
              {axisResult.uncertain.includes('critical') && '暴击叠层按每击独立概率计算，面板不展示未确定的层数。'}<br />
              <b>暴击率 / 暴击伤害</b>只作用于常规伤害；<b>超限会心</b>只作用于超限伤害（印记超限），按固定 2 倍暴击结算、不吃暴击伤害。
            </p>
          </Panel>

          <Panel title="印记供给" className={markShort ? "panel-danger" : ""}>
            <p className="muted">印记全队共享。按队友奇波先放特技、主控奇波随后命中同一目标估算。再由队友依次入场，默认星鸣后星决再离场，例外顺序见计划。优先保留主控所需印记。开场库存已扣除奇波及队友消费。
              {ctx.support && preparationNotes(ctx.support).map(note => `计划：${note}`)}
              {ctx.support?.payments.filter(p => !['10101001', '10700301', '11200101', '10900101', '10900112', '10900121'].includes(p.skill)).map(p => `${heroName(team[p.member].heroId)}${p.skill === '11100101' ? '追击' : ''}消耗${p.count}枚${p.element}印记。`)}
            </p>
            {axisResult && (
              <div className="axis-mark-summary">
                {!!evaluation.supply.length && <div className="axis-mark-line">
                  <span className="muted"><Term tip={markSupplyText(evaluation.supply)}>供给效率</Term></span>
                  {evaluation.supply.map(s => <span className={`combat-label${s.missing ? ' warn' : ''}`} key={s.element}>
                    {s.element} · {s.missing ? `第 ${s.firstMissing} 行起缺 ${s.missing} 枚` : `轴末余 ${s.closing} 枚`}
                  </span>)}
                </div>}
                <div className="axis-mark-line"><span className="muted"><Term tip={preparationText(evaluation.resources)}>开场库存</Term></span>{Object.entries(opening).length ? Object.entries(opening).map(([el, n]) => <span key={el} className="mark-chip">{MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" />}{el} <b>×{n}</b></span>) : <span className="muted">无</span>}</div>
                <div className="axis-mark-line"><span className="muted">轴内实付</span>{Object.entries(axisResult.paid).length ? Object.entries(axisResult.paid).map(([el, n]) => <span key={el} className="mark-chip need">{MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" />}{el} <b>×{n}</b></span>) : <span className="muted">无</span>}</div>
                <div className="axis-mark-line"><span className="muted">轴内到账</span>{Object.entries(axisResult.gained).length ? Object.entries(axisResult.gained).map(([el, n]) => <span key={el} className="mark-chip">{MARK_ICON[el] && <img className="mark-icon" src={MARK_ICON[el]} alt="" />}{el} <b>×{n}</b></span>) : <span className="muted">无</span>}</div>
                {Object.keys(axisResult.overflow).length > 0 && <div className="muted">轴内溢出：{Object.entries(axisResult.overflow).map(([el, n]) => `${el} ×${n}`).join('、')}，不算获得。</div>}
                {evaluation.shortfall && <div className="muted"><Term tip={shortfallText(evaluation.shortfall)}>补印对照</Term>：
                  当前 {evaluation.shortfall.actual.toLocaleString('zh-CN')}，补足后 {evaluation.shortfall.funded.toLocaleString('zh-CN')}，
                  差额 {evaluation.shortfall.difference.toLocaleString('zh-CN', { signDisplay: 'exceptZero' })}，不计入排名。</div>}
                {axisResult.failures.length > 0
                  ? <div className="t-gap">{axisResult.failures.some(f => f.missing.some(m => !m.includes('印记'))) ? '未满足条件' : '印记不足'}：{axisResult.failures.map(f => `${f.component.name}（${f.missing.join("、")}）`).join("；")}</div>
                  : <div className="t-gap ok">✓ 按顺序结算通过</div>}
              </div>
            )}
            <div className="mark-row">
              {ctx.support && <span className="muted">准备阶段产出（扣除消费和溢出前）</span>}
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
                {ctx.markSources.map(({ label, produces, cooldown, detail, skillLevel, echoMember, carry }, i) => {
                  const [seat, owner, ...skill] = label.split(" · ");
                  const timing = echoMember === undefined ? undefined : echo.skills.find(s => s.member === echoMember);
                  const seconds = timing?.seconds ?? cooldown;
                  const interval = carry || echoMember === undefined;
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
                        <span className="combat-label">{seconds && seconds > 0 ? `${interval ? '参考间隔' : '冷却'} ${Number(seconds.toFixed(3))} 秒` : "未列冷却"}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
          </div>

          {axisResult && axisEntries.length > 0 && (
            <Panel className="build-settlement" title={`输出轴结算 · ${Math.round(axisResult.total + technique.total).toLocaleString("zh-CN")}`}>
              <p className="muted">按轴顺序逐段结算，未成功支付的印记不产生对应超限。第 0 条为主控奇波特技，明确逐枚计伤的特技按全部命中估算。总伤不是循环 DPS。{axisResult.rows.some(row => row.derived === '绽放') && '绽放按第 4 次有效命中触发估算，范围人数沿用对应印记段。'}</p>
              {healing.length > 0 && <p className="muted"><Term tip={healing.map(h => {
                const timing = h.time !== undefined ? `入场后 ${h.time} 秒` : h.row ? `编辑轴第 ${h.row} 行` : '准备期或轴首';
                const targets = h.recipients.map(r => `${heroName(team[r.member].heroId)} ${r.unit}${r.receivedBp ? `（受疗 +${r.receivedBp / 100}%）` : ''}${r.talentBp ? '（我不会害怕 +30%）' : ''}`).join('、');
                const period = h.ticks ? `（完整周期 ${h.ticks} 次，${h.row || h.time !== undefined ? '按已到达的治疗时点' : '准备期只按首跳'}）` : '';
                return `${timing} · ${heroName(team[h.source].heroId)} · ${h.label} Lv${h.level}，${h.basis} × ${h.ratio}%，单次：${targets}，共 ${h.count} 次${period}。`;
              }).join('\n') + '\n按来源治疗加成与各自受疗加成相乘估算，最后取整。奇波领域按范围内估算，限时增益有时刻时按治疗当时的状态，否则按未过期估算；涟漪和领域的同名受疗增益只取一次。'
                + (team.some(m => m.heroId === '112002') ? '\n艾妮丝「我不会害怕」需要受益者当时生命低于50%，按最近一次逐人生命记录独立乘算，未提供时不预付30%。' : '')}>角色与装备治疗</Term>：预计触发 {healing.reduce((n, h) => n + h.count, 0)} 次，按各角色受疗加成估算，不扣除溢出，不计入伤害。</p>}
              {evaluation.utility.length > 0 && <p className="muted"><Term tip={evaluation.utility.map(u => {
                const when = u.line ? `编辑轴第 ${u.line} 行` : '准备期';
                const duration = u.seconds ? `，持续${u.seconds}秒` : '';
                const end = u.activeAtEnd === undefined ? '' : u.activeAtEnd ? '，轴末有效' : `，${Number((u.endsAt ?? u.expires!).toFixed(3))}秒结束`;
                return `${when} · ${heroName(team[u.member].heroId)} → ${u.target}：${u.effect}${duration}${end}。`;
              }).join('\n')}>控制与动作状态</Term>：记录 {evaluation.utility.length} 次，不额外折算伤害。</p>}
              {shields.length > 0 && <p className="muted"><Term tip={shields.map(s => {
                const timing = s.row ? `编辑轴第 ${s.row} 行` : '准备期或轴首';
                const targets = s.targets.map(i => heroName(team[i].heroId)).join('、');
                return `${timing} · ${heroName(team[s.source].heroId)}：${s.detail}。${targets}各获得 ${s.amount} 点，按${heroName(team[s.active].heroId)}在场估算。`;
              }).join('\n')}>角色与装备护盾</Term>：记录 {shields.length} 次授予，按单次理论值展示，不累加为剩余盾量或伤害。</p>}
              {(echo.skills.length > 0 || echo.changes.length > 0 || echo.carries.length > 0) && <p className="muted"><Term tip={[
                ...echo.skills.map(s => {
                  const base = s.base === s.duration ? `基础 ${s.base}` : `基础 ${s.base}，触发后续攻击改为 ${s.duration}`;
                  const reductions = [s.generalBp && `通用 ${s.generalBp / 100}%`, s.panelBp && `星鸣 ${s.panelBp / 100}%`, s.gradeBp && `定弦 ${s.gradeBp / 100}%`].filter(Boolean);
                  const follow = s.follows ? `，另接第二段 ${s.follows} 次` : '';
                  const extra = s.waits?.map(w => `第 ${w.row} 行还需等待约 ${w.seconds} 秒。`).join('')
                    ?? (s.unproven.length ? `第 ${s.unproven.join('、')} 行需要额外充能或等待，间隔待核。` : '');
                  return `${heroName(team[s.member].heroId)} · 星鸣 Lv${s.level}：${base} 秒${reductions.length ? `，${reductions.join(' + ')} 缩减后约 ${s.seconds} 秒` : ''}。初始按 ${s.charges} 次充能估算，施放 ${s.casts} 次${follow}。${extra}`;
                }),
                ...echo.changes.map(c => {
                  const targets = c.targets.map(i => heroName(team[i].heroId)).join('、');
                  const effect = c.change === 'refresh' ? '刷新（恢复几次充能待核）' : `减少 ${c.change} 秒`;
                  const limit = c.lockout ? `，${c.lockout} 秒内限一次` : '';
                  return `${c.row ? `第 ${c.row} 行` : '准备期'} · ${c.reason}：${effect}${limit}。${c.uncertain ? '间隔未知，不重复计入。' : targets ? `此前已施放：${targets}，实际剩余时间未知。` : '此前无已记录的冷却，不留给后续施放。'}`;
                }),
                ...echo.carries.map(c => {
                  const when = c.rows[0] === 0 ? '准备期' : `第 ${c.rows.join('、')} 行`;
                  const interval = c.wikiSeconds ? `参考间隔 ${c.wikiSeconds} 秒` : '间隔未知';
                  return `${heroName(team[c.member].heroId)} · ${c.phase === 'enter' ? '入场' : '离场'}星携 Lv${c.level}：${when}，${interval}。`;
                }),
                ...(echo.carries.length ? ['重复施放星携需要切换角色，星鸣减秒不抵扣星携间隔。'] : []),
                '通用和星鸣专属缩减暂按加算，按基础冷却的 25% 保底。',
                axisResult.rows[0]?.time !== undefined ? '按行前间隔、各格独立充能和刷新全部充能估算，冷却不足只提示，不增删动作或扣分。'
                  : '没有时间戳，不能确认剩余冷却和充能恢复；不增删动作，不影响排名。',
              ].join('\n')}>{echo.skills.length || echo.changes.length ? '星鸣冷却' : '星携间隔'}</Term>：{echo.carries.some(c => c.rows.length > 1)
                ? '重复星携需要切换角色，间隔待核。' : echo.skills.some(s => s.waits?.length) ? '部分施放还需等待，详见冷却明细。'
                  : echo.skills.some(s => s.unproven.length) ? '有施放超出初始充能，间隔待核。' : '按已录入动作核对，不额外补放。'}</p>}
              {energy.supports.length > 0 && <p className="muted"><Term tip={energy.supports.map(s =>
                `${heroName(s.heroId)}：消耗 ${s.cost}，已知恢复 ${s.knownRecovery}，最大前缀缺口 ${s.uncovered}。\n${s.events.map(e => `${e.reason} ${e.amount > 0 ? '+' : ''}${e.amount}`).join('、')}${s.uncertain.length ? `。待确认：${s.uncertain.join('、')}` : ''}`
              ).join('\n')}>队友星决蓄能</Term>：准备按队友可施放星决估算，分角色记账，不与主控共用蓄能。</p>}
              {(energy.casts > 0 || energy.events.length > 0 || energy.uncertain.length > 0) && (
                <p className="muted"><Term tip={[
                  ...energy.events.map(e => `${e.row ? `编辑轴第 ${e.row} 行` : '队友准备'} · ${e.reason} ${e.amount > 0 ? '+' : ''}${e.amount}`),
                  `按顺序尚需开场或其他来源补足 ${energy.uncovered} 点。未模拟初始值、容量、自然恢复与全部回能，不作为伤害或排名扣分。`,
                  ...energy.uncertain.map(note => `待确认：${note}`),
                ].join('\n')}>主控星决蓄能</Term>：施放 {energy.casts} 次，消耗 {energy.cost} 点，已知恢复 {energy.knownRecovery} 点。印记满足不代表蓄能充足。</p>
              )}
              {mainHeroId === '108003' && <p className="muted">米蒂弱球按6跳，强球和精准防御反击球按12跳估算。放电单算雷伤，不按重击叠层。蓄电满蓄力按3箭全中生成3个球，额外两箭没有独立倍率，暂不计其直伤。</p>}
              {mainHeroId === '103002' && <p className="muted">红宝石初始弹药按0估算，非无限弹药期间每段强化普攻扣1发。重击补弹后须在4秒内起手，产火冷却10秒；未提供间隔时只自动产火一次。长按只展开本轮可用段。</p>}
              {mainHeroId === '104001' && <p className="muted">源千代从零层业火开始，鬼手需在对应普攻或跃击后手动添加。普攻第三段可接四次，其余各一次。多段攻击按全中估算；业火增益按实际获得和消耗的层数计算，六定弦星决按消耗后回满估算。</p>}
              {mainHeroId === '109002' && <p className="muted">夏儿投枪需有勇毅。持有至少两枚水印记或两枚光印记时强化，星鸣或星决后8秒内改用更高倍率。一定弦连击随普攻等级成长。</p>}
              {mainHeroId === '101008' && <p className="muted">佩佩按施放时持有的地、光印记判断引爆，替换对应地伤，不重复追加。星决第一段缺少完整次数依据，暂只计一次。</p>}
              {mainHeroId === '199008' && <p className="muted">喵喵连击持续期间，本体每击追加真伤，法阵保留十跳。二定弦攻击加成按基础攻击的8%估算，爆炸每次按四击、冷却10秒；未提供间隔时只计首次。</p>}
              {mainHeroId === '109001' && <p className="muted">末音的「最终超限伤害」暂与普通超限增伤相加，是否独立相乘待核。璀璨按8秒估算，六定弦强度在星决施放时清空。</p>}
              {axisResult.rows.some(r => r.derived === '焰火引爆') && <p className="muted">焰火按星鸣命中后逐目标保留10秒估算，两段重击均可引爆。引爆人数按目标重合估算，增益从后续攻击开始生效。</p>}
              <AxisShareSummary
                entries={[
                  ...technique.parts.map(({ component }) => ({ component, groupId: 'main-pet-technique', skillTitle: techniqueTitle, rowNumber: 0 })),
                  ...axisResult.rows.map((row, index) => {
                    const segment = resolvedAxis[row.parent ?? index];
                    return { component: row.component, groupId: segment.groupId,
                      skillTitle: row.derived === '继承连击' ? '喵喵连击（继承）' : segment.skillTitle, rowNumber: index + 1 };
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
                      <span className="axis-result-held" role="note" onClick={(event) => showHint(ctx.support?.petPaid ? `主控奇波已消耗1枚${ctx.support.petPaid.element}印记，已从开场库存扣除。` : '本次奇波特技未消费印记', event.currentTarget)}>
                        <span className="axis-result-held-label">持有</span>
                        <span className="axis-result-held-empty">—</span>
                      </span>
                      <Term
                        tip=""
                        content={
                          <div className="pet-technique-steps">
                            {technique.parts.map(({ component, outcomes, damage, note }) => (
                              <div key={component.key}>
                                <p className="muted">
                                  {component.name} · {component.ratio}%
                                  {component.hits > 1 ? ` ×${component.hits}` : ""} · {component.element}
                                  {(note || outcomes.length > 1) && ` · 加权期望 ${damage.toLocaleString('zh-CN')}`}
                                </p>
                                {note && <p className="muted">{note} 未触发时为0，不单列。</p>}
                                {outcomes.map(({ result, probability, labels }, i) => (
                                  <div key={i}>
                                    {(note || outcomes.length > 1) && <p className="muted">分支概率 {Number((probability * 100).toFixed(2))}%</p>}
                                    {!!labels.length && <p className="muted">轴首生效：{labels.join('、')}</p>}
                                    <DamageSteps result={result} />
                                  </div>
                                ))}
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
                // 直接展示引擎结算时的分击结果，不能用第一击面板重算整行。
                const parts = row.parts ?? [];
                const events = [rowFactsText(row.beforeAction, heroName), ...receiptText(row)].filter(Boolean);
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
                        if (!MARK_ICON[element] || !failure.includes('印记 ')) return (
                          <span key={failure} className="mark-chip axis-mark-chip lack" onClick={(event) => showHint(failure, event.currentTarget)}>未触发</span>
                        );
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
                      {row.component.castOnly && !row.skipped && <Term tip={[row.note ?? row.component.sourceText, ...events].join('\n')}>{row.seed ? '拾取' : '仅施放'}</Term>}
                      {row.skipped && (
                        <Term tip="" content={
                          <span className="dmg-steps">
                            <b className="dmg-steps-note">{row.skipped} · 本段期望伤害 0</b>
                            {row.note && <span>{row.note}</span>}
                            {events.map((line, j) => <span key={j}>{line}</span>)}
                            <span>{row.failed.join('、')}。未触发的伤害不计入总伤，也不触发命中增益。</span>
                            {row.component.type === 'overload' && <span>若成功触发，使用超限会心，固定 2 倍，不吃暴击率/暴击伤害。</span>}
                          </span>
                        }>
                          <button type="button" className="axis-result-calc">查看计算过程</button>
                        </Term>
                      )}
                      {parts.length > 0 && (
                        <Term
                          tip=""
                          content={<>
                            {row.note && <b className="dmg-steps-note">{row.note}</b>}
                            {events.map((line, j) => <p className="muted" key={j}>{line}</p>)}
                            {parts.map(({ result, snapshot, probability }, partIndex) => {
                              const rowStats = { ...stats, totals: snapshot.panel, bundles: [...stats.bundles, ...snapshot.bonuses] };
                              return <span key={partIndex}>
                                {parts.length > 1 && <b>第 {partIndex + 1} 组 · {result.component.hits} 击{probability < 1 && ` · 状态概率 ${(100 * probability).toFixed(2)}%`}</b>}
                                <DamageSteps result={result} explanation={explainDamage(data.attributes, rowStats, result.component, [...ctx.modEntries.filter(m => !snapshot.pursuitCleared || m.kind !== 'breakNonOverload'), ...snapshot.modifiers])}
                                  overloadCritRate={(snapshot.panel['231'] ?? 0) / 1e4} />
                              </span>;
                            })}
                            {parts.length > 1 && <b>每个目标合计 {perHit.toLocaleString('zh-CN')}</b>}
                          </>}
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
            className="build-skills"
            title="技能段伤害"
            extra={<span className="muted" style={{ fontWeight: 400, fontSize: 10 }}>· 随右侧配置实时重算</span>}
          >
            {parsed.map((p) => (
              <SkillDamageCard
                key={p.id}
                skill={p}
                icon={heroSkills?.skills.find((s) => s.id === p.id)?.icon}
                damageOf={(d) => computeDamage(d, previewPanel, team[active].level, end ? targetAtHit(targetFor(d), end) : targetFor(d), previewMods)}
                healOf={(h) => computeHeal(h, stats?.totals ?? {})}
                onAdd={addSkillComponent}
              />
            ))}
          </Panel>

        </section>
      </div>
    </>
  );
}
