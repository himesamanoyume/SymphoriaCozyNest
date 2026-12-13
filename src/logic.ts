import petsJson from "./data/pets.json";
import talentsJson from "./data/talents.json";
import facilitiesJson from "./data/facilities.json";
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
  1: "小",
  2: "中",
  3: "大",
  4: "超大",
};

export const AVAL_LABEL: Record<number, string> = {
  1: "野外",
  2: "Boss",
  3: "孵蛋",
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
  satiety: "省饱食消耗，奇波不干活就不吃饭",
  return: "加工完成返还基础材料",
  double: "元素祭坛产物概率翻倍",
  interval: "压缩采集间隔",
  duration: "压缩加工 / 成熟时间",
  hatch: "按秒直接减少孵化时间",
  other: "",
};

export function petImage(id: string): string {
  return `/data/media/pets/${id}.webp`;
}

/** 该奇波在指定工种下、符合设施要求的天赋 */
export function pickTalent(
  pet: Pet,
  laborId: string,
  want: TalentKind,
  prefer: string | null
): Talent | null {
  const mine = pet.talents
    .map((id) => TALENT_BY_ID.get(id))
    .filter((t): t is Talent => !!t && t.laborId === laborId && t.kind === want);
  if (!mine.length) return null;
  if (prefer) {
    const hit = mine.find((t) => t.name.includes(prefer));
    if (hit) return hit;
  }
  return mine[0];
}

/** 单只奇波在该设施里的表现 */
export function evaluatePet(
  pet: Pet,
  laborId: string,
  want: TalentKind,
  prefer: string | null,
  cat: Facility["cat"],
  bonus: number
): EvaluatedPet | null {
  const base = pet.labor[laborId];
  if (base == null) return null;

  const talent = pickTalent(pet, laborId, want, prefer);
  const score = base + bonus;

  if (cat === "hatch") {
    if (!talent) return null;
    const sec = talent.sec[2];
    return {
      pet,
      baseScore: base,
      score,
      talent,
      value: sec,
      display: `-${sec}秒`,
      unit: "孵化加速",
    };
  }

  if (cat === "collection" || cat === "farm") {
    // 采集每 3 点资质 = 1% 速度；浇水 / 种植每 6 点 = 1%（朋友的勘误，原实现两者都按 3）。
    const divisor = cat === "farm" ? 6 : 3;
    const speed = Math.ceil(score / divisor);
    let v = speed;
    if (talent) {
      if (talent.kind === "double" || talent.kind === "return") {
        v = speed * (1 + talent.pct[2] / 100);
      } else {
        v = speed / (1 - talent.pct[2] / 100);
      }
    }
    v = Math.round(v * 10) / 10;
    return { pet, baseScore: base, score, talent, value: v, display: String(v), unit: "速度" };
  }

  const red =
    talent && (talent.kind === "duration" || talent.kind === "interval")
      ? talent.pct[2] / 100
      : 0;
  const den = 1 - score / 100 - red;
  if (den <= 0.02) return null;
  let v = score / den;
  if (talent && (talent.kind === "return" || talent.kind === "double")) {
    v *= 1 + talent.pct[2] / 100;
  }
  const out = Math.round(v);
  return { pet, baseScore: base, score, talent, value: out, display: String(out), unit: "产出" };
}

/**
 * 候选规则：
 * 1) 门槛 = 可野外获取奇波中的最高基础资质
 * 2) 保留所有基础资质 >= 门槛的奇波（不看来源）
 * 3) 同演化线且同资质只留最低阶段
 */
export function pickCandidates(list: EvaluatedPet[], cat: Facility["cat"]): EvaluatedPet[] {
  if (!list.length) return [];

  if (cat === "hatch") {
    // 孵化桩所有人的减秒相同，不看资质；但仍需一个确定的次级排序，
    // 否则同来源的奇波顺序取决于数据顺序（曾因此错误地选到苗鸡）。
    const sorted = [...list].sort(
      (a, b) => a.pet.avail - b.pet.avail || b.baseScore - a.baseScore
    );
    return sorted.length ? [sorted[0]] : [];
  }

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
export function candidatesFor(
  fac: Facility,
  laborId: string,
  want: TalentKind,
  prefer: string | null,
  bonus: number
): EvaluatedPet[] {
  const pool: EvaluatedPet[] = [];
  for (const pet of pets) {
    if (pet.sizeType > fac.size) continue;
    const e = evaluatePet(pet, laborId, want, prefer, fac.cat, bonus);
    if (e) pool.push(e);
  }
  return pickCandidates(pool, fac.cat);
}

export interface OverviewCard {
  key: string;
  facilities: { id: string; name: string }[];
  laborId: string;
  labor: string;
  cat: Facility["cat"];
  size: number;
  want: TalentKind;
  prefer: string | null;
  candidates: EvaluatedPet[];
}

/**
 * 总览用的分组：把结果完全相同的设施合并成一张卡。
 * 耕作小屋拆成「播种/收获」和「浇水」两块。
 */
export function buildOverview(bonus: number): OverviewCard[] {
  type Raw = Omit<OverviewCard, "key" | "candidates"> & { sig: string };
  const raw: Raw[] = [];

  for (const fac of facilities) {
    if (fac.slots) {
      for (const slot of fac.slots) {
        if (slot.key === "water") continue; // 合并到下面统一处理
        const cands = candidatesFor(fac, slot.labor, slot.want, null, bonus);
        const label = slot.label;
        raw.push({
          facilities: [{ id: fac.id, name: `${fac.name}·${label}` }],
          laborId: slot.labor,
          labor: LABOR_NAME[slot.labor] ?? slot.labor,
          cat: fac.cat,
          size: fac.size,
          want: slot.want,
          prefer: null,
          sig: `${fac.cat}|${fac.size}|${slot.want}|${cands.map((c) => c.pet.id).join(",")}`,
        });
      }
      const water = fac.slots.find((s) => s.key === "water");
      if (water) {
        const cands = candidatesFor(fac, water.labor, water.want, null, bonus);
        raw.push({
          facilities: [{ id: fac.id, name: `${fac.name}·${water.label}` }],
          laborId: water.labor,
          labor: LABOR_NAME[water.labor] ?? water.labor,
          cat: fac.cat,
          size: fac.size,
          want: water.want,
          prefer: null,
          sig: `${fac.cat}|${fac.size}|${water.want}|${cands.map((c) => c.pet.id).join(",")}`,
        });
      }
      continue;
    }

    const laborId = fac.labor as string;
    const cands = candidatesFor(fac, laborId, fac.want, fac.prefer, bonus);
    raw.push({
      facilities: [{ id: fac.id, name: fac.name }],
      laborId,
      labor: LABOR_NAME[laborId] ?? laborId,
      cat: fac.cat,
      size: fac.size,
      want: fac.want,
      prefer: fac.prefer,
      sig: `${fac.cat}|${fac.size}|${fac.want}|${fac.prefer ?? ""}|${cands.map((c) => c.pet.id).join(",")}`,
    });
  }

  const grouped = new Map<string, Raw>();
  for (const r of raw) {
    const hit = grouped.get(r.sig);
    if (hit) hit.facilities.push(...r.facilities);
    else grouped.set(r.sig, r);
  }

  return [...grouped.values()].map((r) => ({
    key: r.sig,
    facilities: r.facilities,
    laborId: r.laborId,
    labor: r.labor,
    cat: r.cat,
    size: r.size,
    want: r.want,
    prefer: r.prefer,
    candidates: candidatesFor(
      {
        id: "virtual",
        name: r.facilities[0].name,
        cat: r.cat,
        size: r.size as 2 | 4,
        want: r.want,
        prefer: r.prefer,
        limit: 1,
        labor: r.laborId,
        slots: null,
      },
      r.laborId,
      r.want,
      r.prefer,
      bonus
    ),
  }));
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
  const okScore = score !== null && !Number.isNaN(score) && score >= need;
  const okTalent = cand.talent ? slot.talent === cand.talent.id : true;
  const okLv = cand.talent ? Number(slot.lv) >= 3 : true;

  const reasons: string[] = [];
  if (!okScore) reasons.push(`资质 ${slot.score === "" ? "未填" : slot.score} / 上界 ${need}`);
  if (!okTalent) reasons.push(`天赋不是「${cand.talent?.name ?? "指定天赋"}」`);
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
