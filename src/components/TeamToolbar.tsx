import BuildGuide, { type GuideVariant } from "./BuildGuide";

interface Props {
  onClear: () => void;
  onImportNotes: () => void;
  canImportNotes: boolean;
  hasAxis: boolean;
  solving: boolean;
  guide?: GuideVariant;
  onImportRotation?: () => void;
  canImportRotation?: boolean;
}

/** 毕业搭配与排轴模拟共用的顶部操作条：清空配装、导入精灵笔记、教学。 */
export default function TeamToolbar({
  onClear, onImportNotes, canImportNotes, hasAxis, solving, guide = "builds",
  onImportRotation, canImportRotation = false,
}: Props) {
  return <div className="build-toolbar">
    <button type="button" onClick={onClear}>清空配装</button>
    {onImportRotation && (
      <button type="button" onClick={onImportRotation} disabled={!canImportRotation}>导入排轴模拟</button>
    )}
    <button type="button" onClick={onImportNotes} disabled={!canImportNotes}>导入精灵笔记</button>
    <BuildGuide hasAxis={hasAxis} solving={solving} variant={guide} />
  </div>;
}
