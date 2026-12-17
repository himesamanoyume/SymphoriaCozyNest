/**
 * 全站专有名词自动吐司。
 *
 * 数据加载时把名词登记进来；页面运行时只要鼠标停在任意文字上，
 * 就用 caret 位置找出光标下的文本节点，在名词表里做最长匹配并弹出吐司。
 * 不改动 React 渲染出来的 DOM，所以新增文字（包括以后加的页面）自动生效。
 */

import { richTextTokens } from "./logic/richText";

export interface GlossaryEntry {
  /** 吐司标题，例如「余音之痕 · 星携技」 */
  title: string;
  /** 吐司正文，保留换行 */
  body: string;
}

const entries = new Map<string, GlossaryEntry>();
const enemyEntries = new Map<string, GlossaryEntry>();
export function registerEnemy(id: string, entry: GlossaryEntry) {
  enemyEntries.set(id, entry);
}
let trie: TrieNode | null = null;
let maxKeyLength = 0;

interface TrieNode {
  next?: Map<string, TrieNode>;
  key?: string;
}

function buildTrie(keys: string[]): TrieNode {
  const root: TrieNode = {};
  for (const key of keys) {
    let node = root;
    for (const ch of key) {
      if (!node.next) node.next = new Map();
      let child = node.next.get(ch);
      if (!child) {
        child = {};
        node.next.set(ch, child);
      }
      node = child;
    }
    node.key = key;
  }
  return root;
}

/** 合并登记；同名以最后一次为准。空标题、少于 2 个字的名词不登记，避免误触。 */
export function registerGlossary(items: Iterable<readonly [string, GlossaryEntry]>) {
  let changed = false;
  for (const [rawKey, entry] of items) {
    const key = rawKey.trim();
    if (key.length < 2 || !entry.body.trim()) continue;
    const prev = entries.get(key);
    if (prev && prev.title === entry.title && prev.body === entry.body) continue;
    entries.set(key, entry);
    maxKeyLength = Math.max(maxKeyLength, key.length);
    changed = true;
  }
  if (changed) trie = buildTrie([...entries.keys()]);
}

export interface GlossaryMatch {
  key: string;
  entry: GlossaryEntry;
  start: number;
  end: number;
}

/** 在 text 里找覆盖 offset 的最长名词。 */
export function matchGlossary(text: string, offset: number): GlossaryMatch | null {
  if (!trie || !text) return null;
  let best: GlossaryMatch | null = null;
  const from = Math.max(0, offset - maxKeyLength + 1);
  for (let i = from; i <= offset; i += 1) {
    let node: TrieNode | undefined = trie;
    for (let j = i; j < text.length; j += 1) {
      node = node.next?.get(text[j]);
      if (!node) break;
      const end = j + 1;
      if (node.key && end > offset && (!best || end - i > best.end - best.start)) {
        best = { key: node.key, entry: entries.get(node.key)!, start: i, end };
      }
    }
  }
  return best;
}

const SKIP_SELECTOR = ".term, .term-tip, .auto-term-tip, .hint-tip, .cbx, input, textarea, select, script, style, [contenteditable='true']";

type CaretDocument = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const doc = document as CaretDocument;
  if (doc.caretPositionFromPoint) {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos && pos.offsetNode) return { node: pos.offsetNode, offset: pos.offset };
  }
  const range = doc.caretRangeFromPoint?.(x, y);
  if (range) return { node: range.startContainer, offset: range.startOffset };
  return null;
}

let installed: (() => void) | null = null;

/** 安装一次即可；返回卸载函数。 */
export function installAutoTerms(): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (installed) return installed;
  installed = install();
  return installed;
}

function install(): () => void {

  const tip = document.createElement("div");
  tip.className = "term-tip term-tip-fixed auto-term-tip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.appendChild(tip);

  const titleEl = document.createElement("b");
  titleEl.className = "term-title";
  const bodyEl = document.createElement("span");
  tip.append(titleEl, bodyEl);

  const renderRich = (element: HTMLElement, text: string) => {
    element.replaceChildren();
    for (const token of richTextTokens(text)) {
      if (!token.text) continue;
      if (token.tone) {
        const span = document.createElement("span");
        span.className = `skill-text-${token.tone}`;
        span.textContent = token.text;
        element.append(span);
      } else {
        element.append(document.createTextNode(token.text));
      }
    }
  };

  let showKey = "";
  let frame = 0;
  let lastX = 0;
  let lastY = 0;
  let highlight: unknown = null;
  let pinned = false;
  let activeRange: Range | null = null;
  let activeKey = "";
  let suppressPin = false;

  const clearHighlight = () => {
    if (highlight) {
      (CSS as unknown as { highlights?: Map<string, unknown> }).highlights?.delete("auto-term");
      highlight = null;
    }
  };

  const hide = () => {
    showKey = "";
    tip.hidden = true;
    clearHighlight();
  };

  const unpin = () => {
    pinned = false;
    activeRange = null;
    activeKey = "";
    tip.classList.remove("is-pinned");
    hide();
  };

  const highlightRange = (range: Range) => {
    const api = CSS as unknown as {
      highlights?: Map<string, unknown>;
      Highlight?: new (range: Range) => unknown;
    };
    if (api.highlights && api.Highlight) {
      clearHighlight();
      highlight = new api.Highlight(range);
      api.highlights.set("auto-term", highlight);
    }
  };

  const place = (rect: DOMRect) => {
    const width = Math.min(320, window.innerWidth - 16);
    const below = window.innerHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const aboveSide = below < 160 && above > below;
    const maxHeight = Math.max(80, Math.min(240, aboveSide ? above : below));
    tip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    tip.style.top = `${aboveSide ? Math.max(8, rect.top - 6) : Math.min(window.innerHeight - 8, rect.bottom + 6)}px`;
    tip.style.width = `${width}px`;
    tip.style.maxHeight = `${maxHeight}px`;
    tip.classList.toggle("is-above", aboveSide);
    tip.hidden = false;
  };

  /** 光标下的名词；找不到返回 null。 */
  const matchAtPoint = (x: number, y: number) => {
    const hit = caretAt(x, y);
    if (!hit || hit.node.nodeType !== Node.TEXT_NODE) return null;
    const parent = hit.node.parentElement;
    if (!parent) return null;
    const text = hit.node.nodeValue ?? "";
    // 敌人下拉通过 portal 渲染。只认该行的敌人 ID，不能覆盖同名角色或其他敌人。
    const enemyId = parent.closest<HTMLElement>('[data-enemy-id]')?.dataset.enemyId;
    if (enemyId) {
      const entry = enemyEntries.get(enemyId);
      return entry && text ? { node: hit.node, parent, match: { key: `enemy:${enemyId}`, entry, start: 0, end: text.length } } : null;
    }
    if (!parent.hasAttribute('data-hero-name') && (parent.closest(SKIP_SELECTOR) || parent.closest(".term-tip-fixed"))) return null;
    const match = matchGlossary(text, Math.min(hit.offset, Math.max(0, text.length - 1)));
    return match ? { node: hit.node, parent, match } : null;
  };

  const rangeOf = (found: NonNullable<ReturnType<typeof matchAtPoint>>) => {
    const range = document.createRange();
    range.setStart(found.node, found.match.start);
    range.setEnd(found.node, found.match.end);
    return range;
  };

  /** 指针是不是真的落在名词的字形范围内：块里的空白处，caret 也会吸附到最近的文字。 */
  const overRange = (range: Range, x: number, y: number) => {
    const rects = range.getClientRects();
    for (let i = 0; i < rects.length; i += 1) {
      const rect = rects[i];
      if (x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1) return true;
    }
    return false;
  };

  const writeEntry = (found: NonNullable<ReturnType<typeof matchAtPoint>>) => {
    if (showKey === found.match.key) return;
    titleEl.textContent = found.match.entry.title;
    renderRich(bodyEl, found.match.entry.body);
    showKey = found.match.key;
  };

  const inspect = (x: number, y: number) => {
    if (pinned) return;
    const found = matchAtPoint(x, y);
    if (!found) return hide();
    try {
      const range = rangeOf(found);
      const rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height) return hide();
      // 只认文字本身：指针在名词旁边的空白处不弹吐司。
      if (!overRange(range, x, y)) return hide();
      writeEntry(found);
      place(rect);
      highlightRange(range);
    } catch {
      hide();
    }
  };

  const pinAt = (found: NonNullable<ReturnType<typeof matchAtPoint>>, x: number, y: number) => {
    try {
      const range = rangeOf(found);
      const rect = range.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      if (!overRange(range, x, y)) return;
      pinned = true;
      activeRange = range;
      activeKey = found.match.key;
      tip.classList.add("is-pinned");
      writeEntry(found);
      place(rect);
      highlightRange(range);
    } catch {
      /* 文本节点已被重渲染时放弃固定 */
    }
  };

  const onMove = (event: PointerEvent) => {
    lastX = event.clientX;
    lastY = event.clientY;
    if (pinned || frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      inspect(lastX, lastY);
    });
  };

  const onLeave = () => { if (!pinned) hide(); };

  const onScroll = () => {
    if (pinned && activeRange) {
      try {
        const rect = activeRange.getBoundingClientRect();
        if (rect.width || rect.height) { place(rect); return; }
      } catch {
        /* 松开固定 */
      }
      return unpin();
    }
    hide();
  };

  const onDown = (event: PointerEvent) => {
    if (tip.contains(event.target as Node)) return; // 点吐司内部：滚动、选择、复制
    if (pinned) {
      const found = matchAtPoint(event.clientX, event.clientY);
      suppressPin = !!found && found.match.key === activeKey;
      unpin();
      return;
    }
    hide();
  };

  const onClick = (event: MouseEvent) => {
    if (tip.contains(event.target as Node)) return;
    if (suppressPin) { suppressPin = false; return; }
    const found = matchAtPoint(event.clientX, event.clientY);
    if (!found) return;
    // 名词在按钮、链接等控件里时让点击保持原义，不用来固定吐司。
    if (found.parent.closest("button, a, label, summary, [role='button'], [role='menuitem']")) return;
    pinAt(found, event.clientX, event.clientY);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (pinned) unpin(); else hide();
  };

  window.addEventListener("pointermove", onMove, { passive: true });
  window.addEventListener("pointerdown", onDown, { passive: true });
  window.addEventListener("click", onClick);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onScroll);
  document.documentElement.addEventListener("pointerleave", onLeave);

  return () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerdown", onDown);
    window.removeEventListener("click", onClick);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onScroll);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    if (frame) window.cancelAnimationFrame(frame);
    clearHighlight();
    tip.remove();
  };
}
