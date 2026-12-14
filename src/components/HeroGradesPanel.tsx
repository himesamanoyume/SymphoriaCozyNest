import { useState } from "react";
import GradePicker from "./GradePicker";
import { Panel } from "../ui/Panel";
import { copyText } from "../ui/clipboard";
import type { HeroData, HeroSkillsMap } from "../logic/loadout";
import { exportGrades, heroGradeStore, parseGradesShare, setHeroGrade, useHeroGrades } from "../stores/heroGrades";

interface Props {
  heroes: HeroData[];
  skillsMap: HeroSkillsMap;
  heroName: (heroId: string) => string;
}

/**
 * 预设每个角色的定弦：换人时自动套用到角色卡，求解也按各自的档位算。
 * 可以导出/导入压缩 JSON，方便提前在别的设备上配好。
 */
export default function HeroGradesPanel({ heroes, skillsMap, heroName }: Props) {
  const grades = useHeroGrades();
  const [ioOpen, setIoOpen] = useState(false);
  const [ioText, setIoText] = useState("");
  const [ioHint, setIoHint] = useState("—");
  const preset = Object.keys(grades).length;

  const exportJson = () => {
    const text = exportGrades();
    setIoText(text);
    setIoOpen(true);
    setIoHint(`已生成 ${text.length} 字符，正在复制…`);
    void copyText(text).then(
      (ok) => setIoHint(ok ? `已复制到剪贴板（${text.length} 字符）` : "自动复制失败，可点「复制」或手动全选"),
    );
  };

  const importJson = () => {
    setIoText("");
    setIoOpen(true);
    setIoHint("把导出的定弦 JSON 粘贴进来，再点「确认导入」");
  };

  const copyJson = () => {
    if (!ioText) {
      setIoHint("还没有可复制的内容");
      return;
    }
    void copyText(ioText).then(
      (ok) => setIoHint(ok ? `已复制定弦（${ioText.length} 字符）` : "复制失败，请手动全选复制"),
    );
  };

  const confirmImport = () => {
    try {
      const parsed = parseGradesShare(JSON.parse(ioText));
      if (!parsed) throw new Error("不是有效的定弦 JSON");
      // 合并导入：这次带来的角色覆盖旧值，其余保留。
      heroGradeStore.set({ ...heroGradeStore.get(), ...parsed });
      setIoHint(`导入成功：${Object.keys(parsed).length} 个角色`);
    } catch (error) {
      setIoHint(`导入失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <Panel title={`调整角色定弦${preset ? ` · 已设 ${preset}` : ""}`} className="hero-grades-panel">
      <div className="hero-grade-actions">
        <button type="button" onClick={exportJson}>导出定弦</button>
        <button type="button" onClick={importJson}>导入定弦</button>
        <span className="muted">定弦记在角色自己身上：换人或求解时按这里预设的档位算。</span>
      </div>

      {ioOpen && (
        <div className="io-panel">
          <div className="io-head">
            <span>定弦数据（JSON）</span>
            <span className="io-actions">
              <button type="button" onClick={copyJson}>复制</button>
              <button type="button" className="primary" onClick={confirmImport}>确认导入</button>
              <button type="button" onClick={() => setIoOpen(false)}>关闭</button>
            </span>
          </div>
          <textarea
            value={ioText}
            onChange={(e) => setIoText(e.target.value)}
            spellCheck={false}
            placeholder="在这里粘贴导出的定弦 JSON"
          />
          <div className="io-foot">
            <span>{ioHint}</span>
          </div>
        </div>
      )}

      <div className="hero-grades">
        {heroes.map((hero) => (
          <div key={hero.id} className="hero-grade-row">
            {skillsMap[hero.id]?.avatar && <img src={skillsMap[hero.id].avatar!} alt="" loading="lazy" />}
            <b><span aria-label={heroName(hero.id)}>{heroName(hero.id)}</span></b>
            <span className="grade-label">定弦</span>
            <GradePicker
              grades={hero.grades ?? []}
              value={grades[hero.id] ?? 0}
              onChange={(grade) => setHeroGrade(hero.id, grade)}
            />
          </div>
        ))}
      </div>
    </Panel>
  );
}
