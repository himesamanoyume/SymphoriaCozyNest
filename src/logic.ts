import petsJson from "./data/pets.json";
import talentsJson from "./data/talents.json";
import facilitiesJson from "./data/facilities.json";
import efficiency from "./data/labor-efficiency.json";
import ranchJson from "./data/ranch.json";
import type {
  EvaluatedPet,
  Facility,
  Pet,
  RanchData,
  Talent,
  TalentKind,
} from "./types";
import { registerGlossary } from "./glossary";

export const pets = petsJson as unknown as Pet[];
export const talents = talentsJson as unknown as Talent[];
export const facilities = facilitiesJson as unknown as Facility[];
export const ranch = ranchJson as unknown as RanchData;

export const PET_BY_ID = new Map(pets.map((p) => [p.id, p]));
export const TALENT_BY_ID = new Map(talents.map((t) => [t.id, t]));
export const FACILITY_BY_ID = new Map(facilities.map((f) => [f.id, f]));

registerGlossary(talents.map((t) => {
  const levels = t.sec.some((n) => n > 0)
    ? t.sec.map((n, i) => `${i + 1}级 -${n}秒`).join(" · ")
    : t.pct.map((n, i) => `${i + 1}级 ${n}%`).join(" · ");
  return [t.name, { title: `天赋 · ${t.name}`, body: `${t.desc}\n${levels}` }] as const;
}));

export const LABOR_NAME: Record<string, string> = {
  "1": "燃火",
  "2": "手工",
  "3": "伐木",
  "4": "元素",
  "5": "耕作",
  "6": "浇水",
  "7": "采矿",
  "9": "照料",
  "11": "锻造",
};

/** 工种图标，来自 promilia.wiki 的家园工种原生图标。 */
export const LABOR_ICON: Record<string, string> = {
  "1": "/data/media/labor/1.png",
  "2": "/data/media/labor/2.png",
  "3": "/data/media/labor/3.png",
  "4": "/data/media/labor/4.png",
  "5": "/data/media/labor/5.png",
  "6": "/data/media/labor/6.png",
  "7": "/data/media/labor/7.png",
  "9": "/data/media/labor/9.png",
  "11": "/data/media/labor/11.png",
};

export const SIZE_NAME: Record<number, string> = {
  0: "体型待确认",
  1: "小",
  2: "中",
  3: "大",
  4: "超大",
};

export const AVAL_LABEL: Record<number, string> = {
  1: "野外",
  2: "Boss",
  3: "孵蛋",
  4: "非野外",
};

export const WANT_LABEL: Record<TalentKind, string> = {
  satiety: "小胃口的好帮手",
  return: "天性（返还材料）",
  double: "元素能手",
  interval: "先锋（减间隔）",
  duration: "先锋（减时间）",
  hatch: "促进孵化",
  other: "—",
};

export const WANT_HINT: Record<TalentKind, string> = {
  satiety: "降低饱腹值消耗",
  return: "加工完成后有概率返还一个基础材料",
  double: "对应元素的产物有概率翻倍",
  interval: "压缩采集间隔",
  duration: "压缩加工 / 成熟时间",
  hatch: "按秒直接减少孵化时间",
  other: "",
};

export function petImage(id: string): string {
  return `/data/media/pets/${id}.webp`;
}

/** home_labor_efficiency 的列含义不同，不把缩时、返料、额外种子合成一个产出分。 */
function laborEffect(cat: Facility['cat'], labor: string, slot?: string): [keyof typeof efficiency, string] {
  if (cat === 'hatch') return ['EggTimeReduct', '孵化减时'];
  if (cat === 'collection') return ['GatherTimeReduct', '间隔缩短'];
  if (cat === 'farm') {
    if (slot === 'water') return ['WaterTimeReduct', '生长减时'];
    if (slot === 'harvest') return ['SeedHarvest', '获种概率提升'];
    return ['SeedRecycle', '省种概率提升'];
  }
  return labor === '11' ? ['AccessoryTimeReduct', '锻造减时'] : ['TimeReduct', '加工减时'];
}

/**
 * 候选规则：
 * 1) 门槛 = 可野外获取奇波中的最高基础资质
 * 2) 保留所有基础资质 >= 门槛的奇波（不看来源）
 * 3) 同演化线且同资质只留最低阶段
 */
export function pickCandidates(list: EvaluatedPet[]): EvaluatedPet[] {
  if (!list.length) return [];

  const wild = list.filter((e) => e.pet.avail === 1);
  if (!wild.length) {
    return [[...list].sort((a, b) => b.baseScore - a.baseScore)[0]].filter(Boolean);
  }

  const threshold = Math.max(...wild.map((e) => e.baseScore));
  const qual = list.filter((e) => e.baseScore >= threshold);

  const STAGE_ORDER: Record<string, number> = {
    幼年期: 0,
    成长期: 1,
    成熟期: 2,
    超限体: 3,
  };
  const stage = (p: Pet) => STAGE_ORDER[p.stage] ?? 9;

  const map = new Map<string, EvaluatedPet>();
  for (const e of qual) {
    const key = `${e.pet.line}|${e.baseScore}`;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, e);
      continue;
    }
    const better =
      stage(e.pet) < stage(cur.pet) ||
      (stage(e.pet) === stage(cur.pet) && e.pet.avail < cur.pet.avail);
    if (better) map.set(key, e);
  }

  return [...map.values()].sort(
    (a, b) =>
      b.baseScore - a.baseScore ||
      a.pet.avail - b.pet.avail ||
      stage(a.pet) - stage(b.pet)
  );
}

/** 某设施在某工种下的候选（含设施体型过滤） */
export function candidatesFor(fac: Facility, bonus: number, key: string | null = null): EvaluatedPet[] {
  const slot = fac.slots?.find(s => s.key === key);
  const labor = slot?.labor ?? fac.labor;
  if (!labor) return [];
  const want = slot?.want ?? fac.want;
  const [field, unit] = laborEffect(fac.cat, labor, slot?.key);
  const pool: EvaluatedPet[] = [];
  for (const pet of pets) {
    const baseScore = pet.labor[labor];
    if (pet.sizeType > fac.size || (!pet.sizeType && fac.size < 4) || baseScore == null) continue;
    const score = baseScore + bonus;
    const bp = efficiency[field][score - 1];
    const value = bp == null ? null : bp / 100;
    const options = pet.talents.map(id => TALENT_BY_ID.get(id)).filter((t): t is Talent =>
      !!t && t.laborId === labor && t.kind === want && (!fac.prefer || t.name.includes(fac.prefer)));
    pool.push({ pet, baseScore, score, talents: options, value, display: value == null ? '—' : `${value}%`, unit });
  }
  return pickCandidates(pool);
}

export interface OverviewCard {
  key: string;
  facilities: { id: string; name: string }[];
  laborId: string;
  labor: string;
  want: TalentKind;
  candidates: EvaluatedPet[];
}

/** 同工种、同效果、同天赋的设施合并；播种和收获共用耕作资质，但效果不同。 */
export function buildOverview(bonus: number): OverviewCard[] {
  const grouped = new Map<string, OverviewCard>();
  for (const fac of facilities) {
    for (const slot of fac.slots ?? [null]) {
      const laborId = slot?.labor ?? fac.labor!;
      const want = slot?.want ?? fac.want;
      const candidates = candidatesFor(fac, bonus, slot?.key);
      const key = [fac.cat, laborId, fac.size, slot?.key, want, fac.prefer, ...candidates.map(c => c.pet.id)].join('|');
      const entry = { id: fac.id, name: slot ? `${fac.name}·${slot.label}` : fac.name };
      const card = grouped.get(key);
      if (card) card.facilities.push(entry);
      else grouped.set(key, { key, facilities: [entry], laborId, labor: LABOR_NAME[laborId] ?? laborId, want, candidates });
    }
  }
  return [...grouped.values()];
}

export const LABOR_ORDER = ["燃火", "手工", "伐木", "元素", "耕作", "浇水", "采矿", "照料", "锻造"];

export interface SlotGrade {
  ok: boolean;
  okScore: boolean;
  okTalent: boolean;
  okLv: boolean;
  need: number;
  cand: EvaluatedPet | null;
  reasons: string[];
}

export function gradeSlot(
  cands: EvaluatedPet[],
  slot: { pet: string | null; score: string; talent: string; lv: number },
  bonus: number
): SlotGrade {
  // 未选择奇波时不要偷偷套用第一个候选；只有明确选过才给出毕业目标。
  const cand = slot.pet ? cands.find((c) => c.pet.id === slot.pet) ?? null : null;
  if (!cand) {
    return {
      ok: false,
      okScore: false,
      okTalent: false,
      okLv: false,
      need: 0,
      cand: null,
      reasons: [slot.pet ? "所选奇波不在该设施的候选里" : "未选择奇波"],
    };
  }
  const need = cand.baseScore + bonus;
  const score = slot.score === "" ? null : Number(slot.score);
  const okScore = score !== null && Number.isFinite(score) && score >= need;
  const okTalent = !cand.talents.length || cand.talents.some(t => slot.talent === t.id);
  const okLv = !cand.talents.length || Number(slot.lv) === 3;

  const reasons: string[] = [];
  if (!okScore) reasons.push(`资质 ${slot.score === "" ? "未填" : slot.score} / 上界 ${need}`);
  if (!okTalent) reasons.push(`天赋需为「${cand.talents.map(t => t.name).join('」或「')}」`);
  if (!okLv) reasons.push(`天赋等级 ${slot.lv} / 3`);

  return {
    ok: okScore && okTalent && okLv,
    okScore,
    okTalent,
    okLv,
    need,
    cand,
    reasons,
  };
}
