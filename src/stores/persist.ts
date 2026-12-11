import { useSyncExternalStore } from "react";

/**
 * 统一的 localStorage store。
 *
 * - 读写都走同一套校验 + 迁移；存储格式是 `{ __symphoria: 版本, value }`。
 * - 旧版本直接存的裸值会在第一次读取时按 `migrate(raw, 0)` 迁移。
 * - 同标签页通过 useSyncExternalStore 订阅；其他标签页通过 storage 事件同步。
 * - 存储被禁用或写满时只保留内存状态，不让页面崩掉。
 */

export interface PersistentStoreOptions<T> {
  key: string;
  version: number;
  fallback: () => T;
  /** 把旧格式（裸值或旧 envelope）转成当前值；返回 null 表示无法迁移。 */
  migrate?: (raw: unknown, fromVersion: number) => T | null;
  /** 运行时校验当前值是否可用。 */
  validate?: (value: unknown) => value is T;
}

export interface PersistentStore<T> {
  key: string;
  get: () => T;
  set: (next: T | ((prev: T) => T)) => void;
  subscribe: (listener: () => void) => () => void;
}

const ENVELOPE = "__symphoria";

interface Envelope {
  [ENVELOPE]: number;
  value: unknown;
}

function isEnvelope(raw: unknown): raw is Envelope {
  return !!raw && typeof raw === "object" && !Array.isArray(raw) && typeof (raw as Envelope)[ENVELOPE] === "number";
}

function storageAvailable() {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function createPersistentStore<T>(options: PersistentStoreOptions<T>): PersistentStore<T> {
  const { key, version, fallback, migrate, validate } = options;
  const listeners = new Set<() => void>();

  const decode = (raw: unknown): T => {
    if (raw == null) return fallback();
    if (isEnvelope(raw)) {
      if (raw[ENVELOPE] === version && (!validate || validate(raw.value))) return raw.value as T;
      const migrated = migrate ? migrate(raw.value, raw[ENVELOPE]) : null;
      if (migrated != null && (!validate || validate(migrated))) return migrated;
      return fallback();
    }
    const migrated = migrate ? migrate(raw, 0) : raw;
    if (migrated != null && (!validate || validate(migrated))) return migrated as T;
    return fallback();
  };

  let current: T;
  try {
    current = decode(storageAvailable() ? JSON.parse(localStorage.getItem(key) ?? "null") : null);
  } catch {
    current = fallback();
  }

  const notify = () => listeners.forEach((listener) => listener());

  const persist = (value: T) => {
    if (!storageAvailable()) return;
    try {
      localStorage.setItem(key, JSON.stringify({ [ENVELOPE]: version, value }));
    } catch {
      /* 存储禁用或写满时保留内存状态 */
    }
  };

  const set: PersistentStore<T>["set"] = (next) => {
    const value = typeof next === "function" ? (next as (prev: T) => T)(current) : next;
    if (Object.is(value, current)) return;
    current = value;
    persist(value);
    notify();
  };

  const get = () => current;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  if (storageAvailable()) {
    window.addEventListener("storage", (event) => {
      if (event.key !== key) return;
      let next: T;
      try {
        next = decode(event.newValue ? JSON.parse(event.newValue) : null);
      } catch {
        next = fallback();
      }
      if (Object.is(next, current)) return;
      current = next;
      notify();
    });
  }

  return { key, get, set, subscribe };
}

/** 订阅一个 store 的当前值。 */
export function useStoreValue<T>(store: PersistentStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
