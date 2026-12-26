import manifest from './combat-manifest.json';
import { combatResourceReady } from './combatLoading';
import { combatVersion, soulHash } from './combatRules';

// JSON 内容指纹随数据变化，不依赖站点版本号或手填递增号。
const hashes: Readonly<Record<string, string>> = manifest.hashes;
export function dataUrl(name: string): string {
  const fingerprint = hashes[name];
  return `/data/${name}.json${fingerprint ? `?v=${fingerprint.slice(0, 16)}` : ''}`;
}

export class DataVersionError extends Error {
  constructor(name: string) {
    super(`战斗数据版本不一致：${name}，请刷新页面后重试。`);
    this.name = 'DataVersionError';
  }
}

export class DataError extends Error {
  readonly url: string;
  readonly status: number;

  constructor(url: string, status: number) {
    super(`数据加载失败：${url}（HTTP ${status}）`);
    this.name = "DataError";
    this.url = url;
    this.status = status;
  }
}

export async function fetchJSON<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new DataError(url, response.status);
  const data = await response.json();
  const name = /^\/data\/([\w-]+)\.json(?:\?|$)/.exec(url)?.[1];
  if (name && hashes[name]) {
    // 非安全 HTTP 上没有 SubtleCrypto；此时仍核对可用的来源版本字段。
    if (name === 'hero-formulas' && data?.source?.sha256 !== manifest.client.sha256) throw new DataVersionError(name);
    if (name === 'pet-builds' && data?.version !== manifest.wiki.resourceVersion) throw new DataVersionError(name);
    if (name === 'soulessence' && (data?.version !== combatVersion || hashes[name] !== soulHash)) throw new DataVersionError(name);
    if (globalThis.crypto?.subtle) {
      const bytes = new TextEncoder().encode(JSON.stringify(data));
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
      if (actual !== hashes[name]) throw new DataVersionError(name);
    }
  }
  // rotation 有单独的数据契约与指纹检查，由其加载器在通过后通知。
  if (name && name !== 'rotation') combatResourceReady(name);
  return data as T;
}
