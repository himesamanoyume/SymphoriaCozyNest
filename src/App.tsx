import { NavLink, Route, Routes } from "react-router-dom";
import { useWorld } from "./store";
import { APP_VERSION } from "./version";
import Overview from "./pages/Overview";
import Progress from "./pages/Progress";
import Builds from "./pages/Builds";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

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

  const appRef = useRef<HTMLDivElement>(null);
  const topbarRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const app = appRef.current;
    const topbar = topbarRef.current;
    if (!app || !topbar) return;
    const syncHeight = () => app.style.setProperty("--topbar-height", `${topbar.offsetHeight}px`);
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(topbar);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="app" ref={appRef}>
      <header className="topbar" ref={topbarRef}>
        <div className="brand">
          <img className="brand-avatar" src="/symphoria.webp" alt="西芙莉雅" />
          <div className="brand-text">
            <h1>姫様の夢与西芙莉雅的爱巢</h1>
            <p>星原数据 · 毕业配装 / 家园规划 / 抓取进度</p>
          </div>
        </div>

        <nav className="nav">
          <NavLink to="/" end className={({ isActive }) => (isActive ? "active" : "")}>
            毕业牛马
          </NavLink>
          <NavLink to="/progress" className={({ isActive }) => (isActive ? "active" : "")}>
            抓取进度
          </NavLink>
          <NavLink to="/builds" className={({ isActive }) => (isActive ? "active" : "")}>
            毕业搭配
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
          <Route path="/builds" element={<Builds />} />
        </Routes>
      </main>

      <footer className="footer">
        <div>
          数据来源 promilia.wiki · 国服公测 1.0.0.30（资源 3217420）
        </div>
        <div className="footer-credit">由 姫様の夢 和 西芙莉雅老婆 制作</div>
        <div className="footer-version">
          <span className="ver-badge">v{APP_VERSION}</span>
        </div>
      </footer>
    </div>
  );
}
