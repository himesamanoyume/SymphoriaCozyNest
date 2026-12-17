export type Availability = 1 | 2 | 3 | 4; // 1 野外 / 2 Boss / 3 孵蛋 / 4 其他非野外来源

export type TalentKind =
  | "satiety"
  | "return"
  | "double"
  | "interval"
  | "duration"
  | "hatch"
  | "other";

export interface Pet {
  id: string;
  name: string;
  sizeType: 0 | 1 | 2 | 3 | 4; // 0 未确认，仅用于无体型限制的设施
  avail: Availability;
  stage: string;
  element: string;
  maps: string;
  line: string;
  labor: Record<string, number>;
  talents: string[];
}

export interface Talent {
  id: string;
  name: string;
  laborId: string;
  kind: TalentKind;
  pct: [number, number, number];
  sec: [number, number, number];
  desc: string;
}

export interface FacilitySlot {
  key: string;
  label: string;
  labor: string;
  want: TalentKind;
}

export interface Facility {
  id: string;
  name: string;
  cat: "production" | "collection" | "farm" | "hatch";
  size: 2 | 4;
  want: TalentKind;
  prefer: string | null;
  limit: number;
  labor: string | null;
  slots: FacilitySlot[] | null;
}

export interface RanchItem {
  name: string;
  v: number;
}

export interface RanchPet {
  id: string;
  name: string;
  stage: string;
  element: string;
  maps: string;
  items: RanchItem[];
}

export interface RanchData {
  materials: { name: string; cap: number }[];
  roster: RanchPet[];
}

/** 一个候选奇波在某设施里的评估结果 */
export interface EvaluatedPet {
  pet: Pet;
  baseScore: number;
  score: number; // 含世界等级加成
  talents: Talent[];
  value: number | null; // 资质效果百分比；自定义资质超出配置表时未知
  display: string;
  unit: string;
}

export interface TrackedSlot {
  key: string | null;
  pet: string | null;
  score: string;
  talent: string;
  lv: number;
}

export interface TrackedFacility {
  uid: string;
  fac: string;
  slots: TrackedSlot[];
}
