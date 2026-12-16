import { useState } from "react";
import Combobox from "./Combobox";

interface Props {
  segmentCount: number;
  presets: { id: string; name: string }[];
  onSavePreset?: (name: string) => void;
  onLoadPreset?: (id: string) => void;
  onDeletePreset: (id: string) => void;
  onClear: () => void;
  onExport?: () => void;
  onImport?: () => void;
}

/** 输出轴工具栏：保存/读取预设、清空、导入导出。 */
export default function AxisToolbar({ segmentCount, presets, onSavePreset, onLoadPreset, onDeletePreset, onClear, onExport, onImport }: Props) {
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");

  const commit = () => {
    const trimmed = name.trim();
    if (!trimmed || !onSavePreset) return;
    onSavePreset(trimmed);
    setName("");
    setSaving(false);
  };

  return (
    <div className="axis-tools">
      {saving ? (
        <span className="axis-preset-save">
          <input
            autoFocus
            value={name}
            aria-label="预设名称"
            placeholder="预设名称"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") { setName(""); setSaving(false); }
            }}
          />
          <button type="button" className="axis-mini" disabled={!name.trim()} onClick={commit}>保存</button>
          <button type="button" className="axis-mini" onClick={() => { setName(""); setSaving(false); }}>取消</button>
        </span>
      ) : (
        <button
          type="button"
          className="axis-mini axis-preset-save-open"
          disabled={!segmentCount || !onSavePreset}
          aria-label="把当前输出轴的段与组存成一个预设，之后可以一键读回"
          onClick={() => setSaving(true)}
        >
          保存轴预设
        </button>
      )}
      {presets.length > 0 && onLoadPreset && (
        <Combobox
          className="axis-preset-pick"
          compact
          value=""
          ariaLabel="读取轴预设"
          placeholder="读取预设"
          options={presets.map((preset) => ({ value: preset.id, label: preset.name }))}
          onChange={(id) => { if (id) onLoadPreset(id); }}
          removeLabel="删除预设"
          onRemove={onDeletePreset}
        />
      )}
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
