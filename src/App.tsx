import { NavLink, Route, Routes } from "react-router-dom";
import { useWorld } from "./store";
import Overview from "./pages/Overview";
import Progress from "./pages/Progress";
import { useEffect, useState } from "react";

const LEVELS = [1, 2, 3, 4, 5, 6, 7];

export default function App() {
  const world = useWorld();
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("symphoria.theme");
    if (saved === "dark" || saved === "light") return saved;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("symphoria.theme", theme);
  }, [theme]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img className="brand-avatar" src="/symphoria.webp" alt="西芙莉雅" />
          <div className="brand-text">
            <h1>姫様の夢与西芙莉雅的爱巢</h1>
            <p>星原家园 · 工种上界 / 牧场期望 / 抓取进度</p>
          </div>
        </div>

        <nav className="nav">
          <NavLink to="/" end className={({ isActive }) => (isActive ? "active" : "")}>
            总览
          </NavLink>
          <NavLink to="/progress" className={({ isActive }) => (isActive ? "active" : "")}>
            抓取进度
          </NavLink>
        </nav>

        <div className="topbar-tools">
          <div className="world" title="资质上界按世界等级累增；可点右侧齿轮调整">
            <span className="world-label">世界</span>
            <div className="seg">
              {LEVELS.map((lv) => (
                <button
                  key={lv}
                  type="button"
                  aria-pressed={world.level === lv}
                  onClick={() => world.setLevel(lv)}
                >
                  {lv}
                </button>
              ))}
            </div>
            <span className="world-bonus">
              +{world.bonus}
            </span>
            <details className="world-cfg">
              <summary aria-label="调整加成">⚙</summary>
              <div className="world-cfg-body">
                {LEVELS.map((lv) => (
                  <label key={lv}>
                    世界 {lv}
                    <input
                      type="number"
                      value={world.bonusTable[lv] ?? 0}
                      onChange={(e) => world.setBonus(lv, Number(e.target.value) || 0)}
                    />
                  </label>
                ))}
              </div>
            </details>
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            title="切换主题"
          >
            {theme === "light" ? "☾" : "☀"}
          </button>
        </div>
      </header>

      <main className="main">
        <Routes>
          <Route path="/" element={<Overview world={world} />} />
          <Route path="/progress" element={<Progress world={world} />} />
        </Routes>
      </main>

      <footer className="footer">
        <div>
          数据来源 promilia.wiki · 国服公测 1.0.0.30（资源 3217420）· 共 215 只奇波
        </div>
        <div className="footer-credit">由 姫様の夢 和 西芙莉雅老婆 制作</div>
      </footer>
    </div>
  );
}
