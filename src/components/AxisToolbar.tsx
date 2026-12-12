interface Props {
  selectedCount: number;
  segmentCount: number;
  onGroupSelected: () => void;
  onClear: () => void;
  onExport?: () => void;
  onImport?: () => void;
}

export default function AxisToolbar({ selectedCount, segmentCount, onGroupSelected, onClear, onExport, onImport }: Props) {
  return (
    <div className="axis-tools">
      <button
        type="button"
        className="axis-mini axis-group-selected"
        disabled={!selectedCount}
        title="先 Ctrl / ⌘ 点击选择伤害段，再把所选编成一组；新组落在最靠前的那一段的位置"
        onClick={onGroupSelected}
      >
        编组所选
      </button>
      <button type="button" className="axis-mini axis-clear" disabled={!segmentCount} onClick={onClear}>
        清空轴
      </button>
      {onExport && (
        <button type="button" className="axis-mini" disabled={!segmentCount} onClick={onExport}>
          导出输出轴
        </button>
      )}
      {onImport && (
        <button type="button" className="axis-mini" onClick={onImport}>
          导入输出轴
        </button>
      )}
    </div>
  );
}
