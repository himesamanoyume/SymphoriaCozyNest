// 求解器：在给定目标下搜索最优 5 件装备组合
// 策略：按部位做 beam search —— 每轮保留当前得分最高的若干半成品，
// 用真实伤害公式评估（不是启发式加权），所以词条联动、套装件数都会被正确计入。

import type { Equipment, HeroData, LoadoutData } from "./loadout";
import { computeStats, type BuildSelection, type StatsResult } from "./stats";
import { computeDamage, type DamageResult, type TargetProfile } from "./damage";
import type { DamageComponent } from "./skills";

export interface SolveInput {
  data: LoadoutData;
  hero: HeroData;
  base: Pick<BuildSelection, "level" | "favorability" | "grade">;
  component: DamageComponent;
  target: TargetProfile;
  /** 只看职业匹配装备 */
  onlyMatched: boolean;
  /** 每个部位进入下一轮的候选数 */
  beamWidth?: number;
  /** 返回结果数 */
  topN?: number;
}

export interface SolveEntry {
  selection: BuildSelection;
  score: number;
  stats: StatsResult;
  damage: DamageResult;
  mains: { slot: number; name: string; value: number }[];
}

export interface SolveOutput {
  entries: SolveEntry[];
  evaluated: number;
  candidatesPerSlot: number[];
}

const PROF: Record<string, string> = {
  "1": "增幅",
  "2": "破坏",
  "3": "猛攻",
  "4": "赋予",
  "5": "爆发",
};

function slotCandidates(
  data: LoadoutData,
  hero: HeroData,
  slot: number,
  onlyMatched: boolean
): Equipment[] {
  return data.equipment.filter((e) => {
    if (e.slot !== slot) return false;
    if (!onlyMatched) return true;
    return (
      e.professionName === "全职业通用" ||
      !e.professionName ||
      e.professionName === PROF[hero.profession]
    );
  });
}

function maxChoice(e: Equipment) {
  return {
    id: e.id,
    level: e.maxLevel,
    star: e.maxStar,
    quality: e.quality[e.quality.length - 1]?.grade ?? 1,
  };
}

function scoreOf(
  data: LoadoutData,
  hero: HeroData,
  base: SolveInput["base"],
  equipment: (ReturnType<typeof maxChoice> | null)[],
  component: DamageComponent,
  target: TargetProfile
) {
  const selection: BuildSelection = { ...base, equipment };
  const stats = computeStats(data, hero, selection);
  const damage = computeDamage(component, stats.totals, selection.level, target);
  return { selection, stats, damage, score: damage.expected };
}

export function solve(input: SolveInput): SolveOutput {
  const { data, hero, base, component, target, onlyMatched } = input;
  const beamWidth = input.beamWidth ?? 48;
  const topN = input.topN ?? 10;

  const perSlot = [1, 2, 3, 4, 5].map((slot) =>
    slotCandidates(data, hero, slot, onlyMatched)
  );

  // 每轮：把上一轮的半成品 × 该部位所有候选，算真实得分
  type Partial = {
    equipment: (ReturnType<typeof maxChoice> | null)[];
    score: number;
    stats: StatsResult;
    damage: DamageResult;
  };

  let beam: Partial[] = [
    {
      equipment: [null, null, null, null, null],
      score: -Infinity,
      stats: null as unknown as StatsResult,
      damage: null as unknown as DamageResult,
    },
  ];
  let evaluated = 0;

  for (let slot = 0; slot < 5; slot++) {
    const cands = perSlot[slot];
    const next: Partial[] = [];
    for (const partial of beam) {
      for (const eq of cands) {
        const equipment = [...partial.equipment];
        equipment[slot] = maxChoice(eq);
        const r = scoreOf(data, hero, base, equipment, component, target);
        evaluated++;
        next.push({
          equipment,
          score: r.score,
          stats: r.stats,
          damage: r.damage,
        });
      }
    }
    next.sort((a, b) => b.score - a.score);
    beam = next.slice(0, beamWidth);
  }

  const entries: SolveEntry[] = beam.slice(0, topN).map((p) => ({
    selection: { ...base, equipment: p.equipment },
    score: p.score,
    stats: p.stats,
    damage: p.damage,
    mains: p.stats.equipment.flatMap((e) =>
      e.main.map((m) => ({ slot: e.slot, name: m.name, value: Math.round(m.total) }))
    ),
  }));

  return {
    entries,
    evaluated,
    candidatesPerSlot: perSlot.map((l) => l.length),
  };
}
