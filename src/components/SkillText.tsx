import RichText from "./RichText";

/** 效果文本：元素伤害的倍率与属性词按元素色显示（统一由 RichText 实现）。 */
export default function SkillText({ text }: { text: string }) {
  return <RichText text={text} />;
}
