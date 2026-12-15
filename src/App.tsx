import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { useWorld } from "./store";
import { APP_VERSION } from "./version";
import Combobox from "./components/Combobox";
import Hint from "./ui/Hint";
import ErrorBoundary from "./components/ErrorBoundary";
import { useStoreValue } from "./stores/persist";
import { themeStore } from "./stores/theme";
import { useDismiss } from "./hooks/useDismiss";
import { ConfirmHost, Toaster } from "./ui/feedback";
import { TipHost } from "./ui/Tip";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";

const Overview = lazy(() => import("./pages/Overview"));
const Gifts = lazy(() => import("./pages/Gifts"));
const Progress = lazy(() => import("./pages/Progress"));
const Builds = lazy(() => import("./pages/Builds"));

const LEVELS = [1, 2, 3, 4, 5, 6, 7];

export default function App() {
  const location = useLocation();
  const world = useWorld();
  const theme = useStoreValue(themeStore);
  const setTheme = themeStore.set;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // 数据版本以 public/data/meta.json 为准：抓取脚本更新数据时一起更新，页脚显示的就是这份数据。
  const [dataset, setDataset] = useState<{ gameVersion: string; resourceVersion: string } | null>(null);
  useEffect(() => {
    void fetch("/data/meta.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((meta: { gameVersion?: string; resourceVersion?: string } | null) => {
        if (meta?.gameVersion) setDataset({ gameVersion: meta.gameVersion, resourceVersion: meta.resourceVersion ?? "" });
      })
      .catch(() => undefined);
  }, []);

  const [cfgOpen, setCfgOpen] = useState(false);
  const cfgRef = useRef<HTMLDivElement>(null);
  useDismiss(cfgOpen, () => [cfgRef.current], () => setCfgOpen(false));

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
            <p>星原数据 · 毕业配装 / 家园规划 / 精灵笔记</p>
          </div>
        </div>

        <nav className="nav">
          <NavLink to="/" end className={({ isActive }) => (isActive ? "active" : "")}>
            毕业牛马
          </NavLink>
          <NavLink to="/gifts" className={({ isActive }) => (isActive ? "active" : "")}>
            礼物偏好
          </NavLink>
          <NavLink to="/builds" className={({ isActive }) => (isActive ? "active" : "")}>
            毕业搭配
          </NavLink>
          <NavLink to="/progress" className={({ isActive }) => (isActive ? "active" : "")}>
            精灵笔记
          </NavLink>
        </nav>

        <div className="topbar-tools">
          <div className="world">
            <Hint className="world-label" text="资质上界按世界等级累增：世界 4–7 同档 +18；可点右侧齿轮调整">世界</Hint>
            <Combobox
              className="world-combo"
              compact
              ariaLabel="世界等级"
              value={String(world.level)}
              options={LEVELS.map((lv) => ({ value: String(lv), label: String(lv) }))}
              onChange={(value) => world.setLevel(Number(value))}
            />
            <span className="world-bonus">
              +{world.bonus}
            </span>
            <div className="world-cfg" ref={cfgRef}>
              <button
                type="button"
                className="world-cfg-btn"
                aria-label="调整世界等级资质加成"
                aria-expanded={cfgOpen}
                onClick={() => setCfgOpen((open) => !open)}
              >
                ⚙
              </button>
              {cfgOpen && (
                <div className="world-cfg-body" role="dialog" aria-label="世界等级资质加成">
                  <div className="world-cfg-head">世界等级资质加成</div>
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
              )}
            </div>
          </div>

          <button
            type="button"
            className="icon-btn"
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
            aria-label="切换主题"
          >
            {theme === "light" ? "☾" : "☀"}
          </button>
        </div>
      </header>

      <main className="main">
        <Suspense fallback={<div className="empty">正在加载页面…</div>}>
          <ErrorBoundary key={location.pathname}>
            <Routes>
              <Route path="/" element={<Overview world={world} />} />
              <Route path="/gifts" element={<Gifts />} />
              <Route path="/progress" element={<Progress world={world} />} />
              <Route path="/builds" element={<Builds />} />
            </Routes>
          </ErrorBoundary>
        </Suspense>
      </main>

      <footer className="footer">
        <div>
          数据来源 promilia.wiki · 国服公测 {dataset?.gameVersion ?? "—"}（资源 {dataset?.resourceVersion ?? "—"}）
        </div>
        <div className="footer-credit">
          由 姫様の夢 和 西芙莉雅老婆 制作
          <a className="footer-github" href="https://github.com/himesamanoyume/SymphoriaCozyNest" target="_blank" rel="noreferrer" aria-label="GitHub 仓库">
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.4 7.4 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
            </svg>
          </a>
        </div>
        <div className="footer-version">
          <span className="ver-badge">v{APP_VERSION}</span>
        </div>
      </footer>

      <Toaster />
      <TipHost />
      <ConfirmHost />
    </div>
  );
}
