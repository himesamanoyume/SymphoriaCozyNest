import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '../ui/Button';
import '../styles/build-guide.css';

export type GuideVariant = 'builds' | 'rotation';

const GUIDE_META = {
  builds: { key: 'symphoria.buildGuide.v1', title: '毕业搭配', aria: '毕业搭配使用指引' },
  rotation: { key: 'symphoria.rotationGuide.v1', title: '排轴模拟', aria: '排轴模拟使用指引' },
} as const;
const main = '.build-left > .member-card';
const seenInSession = new Set<string>();

function firstVisit(key: string) {
  if (seenInSession.has(key)) return false;
  try { return localStorage.getItem(key) !== 'seen'; }
  catch { return true; }
}

function rotationStepsFor(hasAxis: boolean) {
  return [
    ['.rotation-page .hero-grades-panel', '按实际情况设置定弦', '点亮你拥有的定弦档位。每个角色单独记录，换主控、换队友或搜索最短击杀轴时都会沿用各自的定弦。'],
    ['.rotation-page .build-left > .member-card', '先选主控，按需锁定队友与奇波', '主控决定谁是当前操作角色。队友和奇波可以不锁定，也可以锁定成指定角色或奇波；锁定后右侧对应角色卡和奇波卡会立即切换，搜索只使用锁定选择，不会自动改写卡片的装备与灵子。在右侧手动换人/换奇波也会同步锁定。'],
    ['.rotation-page .build-target', '配置敌人波次与环境效果', '至少需要一个目标敌人。属性用图标多选，破架势按来源破韧值、技能破韧倍率与架势破坏效率逐击结算；狂暴阶段按解包血条权重与固定特性自动进入；可以增加多个敌人、多波次，并用可搜索的深渊增益选择器补充完整效果与触发条件。'],
    ['.rotation-page .rotation-skill-columns', '三名角色的技能段参考', '三列分别对应主控、队友和各自奇波。卡片列出参考行、各段倍率与类型，悬停可看说明；可以点击「加入轴」把技能段手动追加到输出轴进行微调，但不先加段也能直接搜索。'],
    ['.rotation-page .build-axis', '直接搜索，也可以用空闲段微调', '选好主控、目标敌人和可选的锁定后，直接点击「搜索最短击杀轴」就会自动生成并填入最短输出轴。添加伤害段顶部有「空闲」段，倍率为 0，只通过行前等待调整时间占用。'],
    [hasAxis ? '.rotation-page .build-axis .axis-list' : '.rotation-page .build-axis .axis-panel', '检查顺序、印记与时间', '拖动可以调整段顺序。每段会标注角色归属、行前间隔与印记收支；排轴模拟的输出轴和预设与毕业搭配完全独立。'],
    ['.rotation-page .axis-solve-row', '搜索最短击杀轴', '点击后从当前主控、队友、奇波的全部可用技能中，按整次施放从 t=0 连续生成到清空全部波次，不再把短轴当成整体循环。每次施放按第一击→后续段→派生段的顺序执行，冷却与能量按施放扣一次，多段伤害逐击结算架势与回能；当前没有导出命中/取消帧，下一动作按完整动作时长衔接。不限制施放次数，只要没到 10 分钟时限就持续生成；若到 10 分钟时限仍未击杀也保留已生成的最长候选；结果区同时显示当前计算状态与本次使用的计算方案。'],
    ['.rotation-page .rotation-solution-row', '查看最短击杀候选', '最多列出前 50 个不同连续动作序列，显示击杀时间或未击杀状态、总伤害、段数与剩余生命，以及当前队伍的三名角色和三只奇波。点击候选会把对应完整输出轴应用到左侧，刷新或切页后仍会保留，直到修改队伍/敌人、重新搜索或点击清空配装。'],
    ['.rotation-page .build-right > .team-row:not(.pet-cards-row)', '核对三名角色与搭配', '搜索直接使用当前主控、队友与卡片里的等级、定弦、技能、装备和灵子，不会自动补齐装备、灵子或奇波培养。你可以继续手调这些配置，后续微调会作为新的当前配置。'],
    ['.rotation-page .pet-cards-row', '配置三只奇波与六维', '每名角色各带一只奇波。左侧六维图按各项下限与上限表现实际数值，右侧可直接填写六维数值；留空会回到自动计算。数值与潜能相互联动：改数值会匹配对应潜能档位，改潜能也会同步改变数值。'],
    ['.rotation-page .rotation-detail-panel', '逐段回放输出轴详细', '左半查看伤害占比、每段伤害和「查看计算过程」，点击任意一段会在右半看到当时的敌人生命、架势、当前血条、破韧、狂暴阶段与主控 Buff；破韧与狂暴阶段都由模拟过程按解包配置自动更新。'],
  ];
}

function stepsFor(hasAxis: boolean) {
  return [
    [main, '先选主控，再排输出轴', '你来决定谁上场、按什么顺序出招。计算器会按照你排好的输出轴，寻找适合这套打法的队友、奇波和配装。切换主控会清空当前轴，记得先保存。'],
    ['.hero-grades-panel', '按实际情况设置定弦', '点亮你拥有的定弦档位。每个角色单独记录，求解时换上不同队友，也会沿用他们各自的档位。'],
    ['.build-target', '选定敌人和战斗条件', '选择目标与等级，再按需要设置破架势、受击等状态。敌人的防御和属性克制会影响每段伤害，比较方案时要保持条件一致。'],
    ['.build-axis', '输出轴就是你的出招顺序', '计算器不会替你排轴。比如打算先普攻、接星鸣、再放星决，就按实际顺序逐段添加。已有方案可以读取预设，也可以导入输出轴。'],
    ['.axis-dock .axis-add-tab', '从「添加伤害段」开始', '搜索技能名，选中要打的那一段。多次施放就按顺序多次添加；命中人数指同一段打到几个敌人，不是技能的连击次数。'],
    [hasAxis ? '.build-axis .axis-list' : '.build-axis .axis-panel', '检查顺序和印记', '拖动可调整顺序。逐段核对产出和消耗的印记：先攒再花，后面产生的印记不能补前面的缺口。常用连招可以存成轴预设。'],
    ['.axis-solve-row', '排好轴，再搜索最优解', '至少添加一段有效动作后才能搜索。计算器优先让队伍供得上印记，再比较未触发行数，最后比较期望伤害。若没有完全满足的方案，请检查缺口。'],
    ['.solution-row', '求解结果不止一套', '点击「搜索最优解」后，这里最多列出 50 组不同的角色站位与奇波组合。默认应用第一组，左右滑动查看更多，点任意卡片就能切换整队并比较伤害。求解过程中会显示当前阶段与已评估的配装组合数量，结果区同时显示本次使用的计算方案，例如 WebGPU、WebGL2 或 CPU。'],
    ['.build-right > .team-row:not(.pet-cards-row)', '检查整队和配装', '搜索后会自动填入首选方案，其他候选显示在队伍上方。这里可以手动调整角色等级、技能等级、装备和灵子，下方结算会随之更新。'],
    ['.pet-cards-row', '查看三只奇波的分工', '每名角色各带一只奇波。选定后可调整培养和因子。计分包含主控奇波的开场特技，队友和他们的奇波通过印记与增益支援主控。'],
    ['.build-buffs', '看哪些增益实际生效', '这里列出作用于主控的增益及来源。想看具体效果，悬停或点击角色、奇波卡片上的增益名称或类别，就能查看详细说明。'],
    ['.build-summary-row > .panel:first-child', '核对最终面板', '这里汇总主控的攻击、暴击等属性。具体到某一击，还要看当时满足了哪些条件，不能直接把面板数值当作整套轴的伤害。'],
    ['.build-summary-row > .panel:last-child', '从印记供给找出缺口', '如果这里标红，先看哪一段缺了哪种印记。可以提前安排产印动作或调整队友，再重新搜索，不要只看总伤。'],
    ...(hasAxis ? [['.build-settlement', '逐段核对输出轴结算', '按顺序查看每段的实际支付和期望伤害。这里的总伤是整套输出轴的结果，不是每秒伤害，也不包含队友自身的直接输出。']] : []),
    ['.build-skills', '区分单段伤害和整套总伤', '这张表用于对比技能段。排好轴后，上方会出现「输出轴结算」，在那里看整套连招的总伤。现在回到主控卡，选角色、排轴，再搜索配队。'],
  ];
}

// 大卡片只高亮可见部分。优先把说明放在左右空位，窄屏为说明在下方留出空间。
function place(target: HTMLElement, spot: HTMLElement, card: HTMLElement) {
  const width = document.documentElement.clientWidth, height = window.innerHeight;
  const topbar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
  const top = Math.min(topbar + 12, height / 2);
  const gap = 16, margin = 12;
  const box = target.getBoundingClientRect();
  const w = card.offsetWidth, h = card.offsetHeight;
  const right = width - box.right >= w + gap + margin;
  const left = box.left >= w + gap + margin;
  const side = right || left;
  const available = height - margin - top - (side ? 0 : h + gap);
  const visible = Math.min(box.height, Math.max(32, available));
  const y = top + Math.max(0, (available - visible) / 2);
  window.scrollBy({ top: box.top - y, behavior: 'instant' });
  const rect = target.getBoundingClientRect();
  const bottom = Math.min(rect.bottom, rect.top + visible, height - margin);
  Object.assign(spot.style, {
    left: `${rect.left - 3}px`, top: `${rect.top - 3}px`,
    width: `${rect.width + 6}px`, height: `${bottom - rect.top + 6}px`,
  });
  const x = right ? rect.right + gap : left ? rect.left - w - gap : (width - w) / 2;
  const preferred = side ? (rect.top + bottom - h) / 2 : bottom + gap;
  const above = rect.top - h - gap;
  const cardTop = !side && preferred + h > height - margin && above >= margin ? above : preferred;
  card.style.left = `${x}px`;
  card.style.top = `${Math.max(margin, Math.min(height - margin - h, cardTop))}px`;
}

interface Props { hasAxis: boolean; solving: boolean; variant?: GuideVariant }

export default function BuildGuide({ hasAxis, solving, variant = 'builds' }: Props) {
  const meta = GUIDE_META[variant];
  const [index, setIndex] = useState(() => firstVisit(meta.key) ? 0 : -1);
  const dialog = useRef<HTMLDialogElement>(null);
  const spot = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const steps = variant === 'rotation' ? rotationStepsFor(hasAxis) : stepsFor(hasAxis);
  const [selector, title, body] = steps[index] ?? [];
  const open = !!selector;
  const last = index === steps.length - 1;

  useLayoutEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [open]);

  useLayoutEffect(() => {
    if (!selector) return;
    const target = document.querySelector<HTMLElement>(selector);
    if (!target) { setIndex(-1); return; }
    const panel = card.current!, ring = spot.current!;
    panel.scrollTop = 0;
    const layout = () => place(target, ring, panel);
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(panel);
    observer.observe(target);
    window.addEventListener('resize', layout);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', layout);
    };
  }, [selector]);

  function finish() {
    seenInSession.add(meta.key);
    try { localStorage.setItem(meta.key, 'seen'); } catch { /* 禁用存储时只在本次访问记住 */ }
    setIndex(-1);
    dialog.current?.close();
    const controls = document.querySelector<HTMLElement>(variant === 'rotation' ? '.rotation-page .build-left' : '.build-left');
    if (controls) {
      controls.scrollTop = 0;
      const bar = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
      const shortcut = document.querySelector<HTMLElement>('.build-controls-shortcut')?.offsetHeight ?? 0;
      const layout = controls.closest('.build-layout') ?? controls;
      window.scrollBy({ top: layout.getBoundingClientRect().top - bar - shortcut - 12, behavior: 'instant' });
      controls.querySelector<HTMLElement>('.member-hero .cbx-display')?.focus({ preventScroll: true });
    }
  }

  return <>
    <Button onClick={() => setIndex(0)} disabled={solving}>重看教学</Button>
    {open && createPortal(
      <dialog className="build-guide" ref={dialog} aria-label={meta.aria} aria-modal="true"
        onCancel={e => { e.preventDefault(); finish(); }}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'ArrowLeft') setIndex(Math.max(0, index - 1));
          if (e.key === 'ArrowRight' && !last) setIndex(index + 1);
        }}>
        <div className="guide-spot" ref={spot} aria-hidden="true" />
        <div className="modal-card" ref={card}>
          <div aria-live="polite" aria-atomic="true">
            <div className="guide-position">{meta.title} · {index + 1} / {steps.length}</div>
            <h2>{title}</h2>
            <div className="modal-message">{body}</div>
          </div>
          <div className="modal-actions">
            <Button className="guide-skip" variant="ghost" onClick={finish}>跳过</Button>
            {index > 0 && <Button onClick={() => setIndex(index - 1)}>上一步</Button>}
            <Button className="modal-confirm" variant="primary" onClick={() => last ? finish() : setIndex(index + 1)}>
              {last ? '完成' : '下一步'}
            </Button>
          </div>
        </div>
      </dialog>, document.body)}
  </>;
}
