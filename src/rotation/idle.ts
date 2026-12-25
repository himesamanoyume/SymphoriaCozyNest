import type { DamageComponent, ParsedSkill } from "../logic/skills";

export const IDLE_SKILL_ID = "idle";
export const IDLE_COMPONENT_KEY = "idle:segment";

/** 空闲段：倍率 0、无伤害，只用来通过行前等待调整输出轴占用时间。 */
export const IDLE_COMPONENT: DamageComponent = {
  key: IDLE_COMPONENT_KEY,
  name: "空闲时间",
  label: "空闲",
  basis: "ATK",
  ratio: 0,
  hits: 1,
  element: "无",
  type: "normal",
  category: "空闲",
  canCrit: false,
  sourceText: "空闲段不造成伤害，只按行前等待时间占用输出轴时间。",
};

export const IDLE_SKILL: ParsedSkill = {
  id: IDLE_SKILL_ID,
  kind: "空闲",
  title: "空闲",
  level: 1,
  description: "空闲段倍率为 0、不造成伤害，只用来调整输出轴的时间占用。",
  damage: [IDLE_COMPONENT],
  heal: [],
};
