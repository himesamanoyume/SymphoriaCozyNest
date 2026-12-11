import { useEffect } from "react";
import { createPortal } from "react-dom";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { AXIS_GROUP_COLORS, type AxisGroup } from "../logic/axis";

interface ShellProps {
  menuRef: RefObject<HTMLDivElement>;
  x: number;
  y: number;
  width: number;
  height: number;
  role: "menu" | "dialog";
  className?: string;
  label?: string;
  children: ReactNode;
}

function MenuShell({ menuRef, x, y, width, height, role, className = "", label, children }: ShellProps) {
  useEffect(() => {
    const element = menuRef.current;
    if (!element) return;
    element.querySelector<HTMLElement>("input, button:not([disabled])")?.focus({ preventScroll: true });
  }, [menuRef]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const element = event.currentTarget;
    const items = Array.from(element.querySelectorAll<HTMLElement>("button:not([disabled]), input"));
    if (!items.length) return;
    event.preventDefault();
    const active = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : event.key === "ArrowDown"
            ? (active + 1) % items.length
            : (active - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  return createPortal(
    <div
      ref={menuRef}
      className={`axis-context-menu ${className}`.trim()}
      role={role}
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{
        left: Math.max(8, Math.min(x, window.innerWidth - width)),
        top: Math.max(8, Math.min(y, window.innerHeight - height)),
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

interface TabMenuProps {
  menu: { ids: string[]; x: number; y: number };
  menuRef: RefObject<HTMLDivElement>;
  canUngroup: boolean;
  onDuplicate: () => void;
  onCloseMany: () => void;
  onCreateGroup: () => void;
  onUngroupMany: () => void;
  onCancel: () => void;
}

/** 伤害段右键菜单：复制 / 删除 / 新建组 / 移出组。 */
export function AxisTabMenu({
  menu,
  menuRef,
  canUngroup,
  onDuplicate,
  onCloseMany,
  onCreateGroup,
  onUngroupMany,
  onCancel,
}: TabMenuProps) {
  return (
    <MenuShell menuRef={menuRef} x={menu.x} y={menu.y} width={220} height={230} role="menu">
      <div className="axis-context-title">已选 {menu.ids.length} 个伤害段</div>
      <button type="button" role="menuitem" onClick={onDuplicate}>
        复制
      </button>
      <button type="button" role="menuitem" onClick={onCloseMany}>
        删除
      </button>
      <button type="button" role="menuitem" onClick={onCreateGroup}>
        新建组
      </button>
      {canUngroup && (
        <button type="button" role="menuitem" onClick={onUngroupMany}>
          移出组
        </button>
      )}
      <button type="button" role="menuitem" onClick={onCancel}>
        取消
      </button>
    </MenuShell>
  );
}

interface GroupMenuProps {
  menu: { id: string; x: number; y: number };
  menuRef: RefObject<HTMLDivElement>;
  group?: AxisGroup;
  color: string;
  onName: (name: string) => void;
  onColor: (color: string) => void;
  onDescription: (description: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onUngroup: () => void;
  onCancel: () => void;
}

/** 伤害组右键菜单：名称、颜色、说明，以及复制 / 删除 / 取消组。 */
export function AxisGroupMenu({
  menu,
  menuRef,
  group,
  color,
  onName,
  onColor,
  onDescription,
  onDuplicate,
  onDelete,
  onUngroup,
  onCancel,
}: GroupMenuProps) {
  if (!group) return null;
  return (
    <MenuShell
      menuRef={menuRef}
      x={menu.x}
      y={menu.y}
      width={240}
      height={260}
      role="dialog"
      className="axis-group-menu"
      label="编辑伤害组"
    >
      <input
        className="axis-group-name"
        aria-label="伤害组名称"
        value={group.name}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => onName(e.target.value)}
      />
      <div className="axis-colors" role="group" aria-label="伤害组颜色">
        {AXIS_GROUP_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            className={color === c ? "on" : ""}
            style={{ background: c }}
            aria-label={`颜色 ${c}`}
            onClick={() => onColor(c)}
          />
        ))}
      </div>
      <input
        className="axis-group-desc"
        aria-label="伤害组详细说明"
        placeholder="写这一段动作的说明"
        value={group.description}
        onChange={(e) => onDescription(e.target.value)}
      />
      <div className="axis-menu-sep" role="separator" />
      <button type="button" onClick={onDuplicate}>
        复制
      </button>
      <button type="button" className="is-danger" onClick={onDelete}>
        删除
      </button>
      <button type="button" onClick={onUngroup}>
        取消组
      </button>
      <button type="button" onClick={onCancel}>
        取消
      </button>
    </MenuShell>
  );
}

interface PendingMenuProps {
  menu: { x: number; y: number };
  menuRef: RefObject<HTMLDivElement>;
  title: string;
  groupName?: string;
  canMoveOnly?: boolean;
  onJoin: () => void;
  onCreateGroup: () => void;
  onMoveOnly: () => void;
  onCancel: () => void;
}

/** 拖到未分组段中部时的落点菜单。 */
export function AxisPendingMenu({
  menu,
  menuRef,
  title,
  groupName,
  canMoveOnly = false,
  onJoin,
  onCreateGroup,
  onMoveOnly,
  onCancel,
}: PendingMenuProps) {
  return (
    <MenuShell menuRef={menuRef} x={menu.x} y={menu.y} width={210} height={190} role="menu">
      <div className="axis-context-title">{title}</div>
      {groupName && (
        <button type="button" role="menuitem" onClick={onJoin}>
          加入「{groupName}」
        </button>
      )}
      <button type="button" role="menuitem" onClick={onCreateGroup}>
        新建组
      </button>
      {canMoveOnly && (
        <button type="button" role="menuitem" onClick={onMoveOnly}>
          仅移动
        </button>
      )}
      <button type="button" role="menuitem" onClick={onCancel}>
        取消
      </button>
    </MenuShell>
  );
}
