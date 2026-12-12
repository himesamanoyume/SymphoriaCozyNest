// promilia.wiki 抓取公共层：请求（并发限制 / 重试）、目录下载解压、详情获取、
// 国服版本守卫、单行 JSON 写入、媒体下载、变更摘要。
//
// 所有维度的抓取脚本都从这里取数，产物统一落在 public/data（媒体在 public/data/media/<kind>）。
// 版本守卫：每次抓取前把维基详情里的 `CN_PC_<gameVersion>_<resourceVersion>_...` 与 public/data/meta.json
// 比对；不一致直接中止并提示先改 meta（或用 --accept-version 显式更新 meta），绝不静默混版本。

import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

export const BASE = 'https://promilia.wiki';
export const ROOT = path.resolve(import.meta.dirname, '..', '..');
export const DATA_DIR = path.join(ROOT, 'public', 'data');
export const MEDIA_DIR = path.join(DATA_DIR, 'media');

export const UA = {
  'user-agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
};

/* ---------- 并发限制 + 重试 ---------- */

const MAX_CONCURRENCY = 6;
let active = 0;
const waiting = [];

function acquire() {
  if (active < MAX_CONCURRENCY) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => waiting.push(resolve));
}

function release() {
  active -= 1;
  const next = waiting.shift();
  if (next) {
    active += 1;
    next();
  }
}

/**
 * 带并发上限与指数退避的请求。
 * @param {string} url 完整 URL 或以 / 开头的维基路径
 * @param {{ binary?: boolean, timeoutMs?: number, retries?: number }} [options]
 */
export async function request(url, options = {}) {
  const { binary = false, timeoutMs = 60_000, retries = 4 } = options;
  const full = url.startsWith('http') ? url : BASE + url;
  let lastError;
  for (let attempt = 0; attempt < retries; attempt++) {
    await acquire();
    try {
      const response = await fetch(full, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return binary ? Buffer.from(await response.arrayBuffer()) : response;
    } catch (error) {
      lastError = error;
      if (attempt < retries - 1) await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    } finally {
      release();
    }
  }
  throw new Error(`${full}: ${lastError?.message ?? lastError}`);
}

export async function fetchJson(url) {
  const response = await request(url);
  return response.json();
}

/* ---------- 目录（真 gzip 文件） ---------- */

/**
 * 下载并解压 /content/v2/catalogs/<kind>.json.gz。
 * 先按 gzip 解析，若不是 gzip（服务器偶尔直接给 JSON）则退回纯文本解析。
 */
export async function fetchCatalog(kind) {
  const buffer = await request(`/content/v2/catalogs/${kind}.json.gz`, { binary: true });
  let text;
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    text = zlib.gunzipSync(buffer).toString('utf8');
  } else {
    text = buffer.toString('utf8');
  }
  return JSON.parse(text);
}

/* ---------- 详情 ---------- */

export async function fetchDetail(kind, id) {
  return fetchJson(`/content/v2/details/${kind}/${id}.json`);
}

/* ---------- 版本守卫 ---------- */

/** 维基详情里的 sourceVersion：CN_PC_1.0.0.30_3217420_NATIVE_CHS */
const SOURCE_VERSION_RE = /CN_PC_([\d.]+)_(\d+)/;

export function parseSourceVersion(value) {
  const match = SOURCE_VERSION_RE.exec(value ?? '');
  return match ? { gameVersion: match[1], resourceVersion: match[2] } : null;
}

export async function readMeta() {
  return JSON.parse(await readFile(path.join(DATA_DIR, 'meta.json'), 'utf8'));
}

export async function writeMeta(meta) {
  await writeJson(path.join(DATA_DIR, 'meta.json'), {
    source: 'https://promilia.wiki',
    gameVersion: meta.gameVersion,
    resourceVersion: meta.resourceVersion,
  });
}

/** 从任意一批详情里收集 sourceVersion（去重）。 */
export function collectVersions(details) {
  const out = new Set();
  for (const detail of details) {
    const parsed = parseSourceVersion(detail?.growthSources?.sourceVersion);
    if (parsed) out.add(`${parsed.gameVersion}_${parsed.resourceVersion}`);
  }
  return out;
}

/**
 * 每次抓取前调用。探测两个稳定详情（角色 + 装备）的版本号，与 meta 比对。
 * 不一致时：未传 --accept-version 则抛错中止；传了则显式更新 meta.json。
 * @returns {Promise<{ gameVersion: string, resourceVersion: string }>}
 */
export async function guardVersion({ acceptVersion = false } = {}) {
  const [hero, equipment] = await Promise.all([fetchDetail('hero', '101003'), fetchDetail('equipment', '1010211')]);
  const versions = collectVersions([hero, equipment]);
  if (!versions.size) throw new Error('无法从维基详情读取 sourceVersion，中止以避免混版本');
  const [detected] = versions;
  if (versions.size > 1) {
    throw new Error(`维基自身出现多个版本号 ${JSON.stringify([...versions])}，中止`);
  }
  const [gameVersion, resourceVersion] = detected.split('_');
  const meta = await readMeta();
  if (meta.gameVersion === gameVersion && meta.resourceVersion === resourceVersion) return { gameVersion, resourceVersion };
  const message =
    `维基已是 ${gameVersion}（资源 ${resourceVersion}），public/data/meta.json 还是 ` +
    `${meta.gameVersion}（资源 ${meta.resourceVersion}）。`;
  if (!acceptVersion) {
    throw new Error(
      `${message}更新数据前先改 meta，或显式传 --accept-version 让脚本更新 meta.json。`,
    );
  }
  await writeMeta({ gameVersion, resourceVersion });
  console.log(`! ${message}已按 --accept-version 更新 meta.json。`);
  return { gameVersion, resourceVersion };
}

/* ---------- 写 JSON ---------- */

/** 写单行 UTF-8 JSON，末尾无多余空行（与既有 public/data/*.json 一致）。 */
export async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value), 'utf8');
}

/* ---------- 媒体下载 ---------- */

const extByType = (contentType) => (contentType?.includes('webp') ? '.webp' : contentType?.includes('png') ? '.png' : '.jpg');

/**
 * 下载媒体到 public/data/media/<kind>/<name><ext>。
 * 文件已存在（或提供 sha256 且已存在同 sha 记录）则跳过；返回站内绝对路径。
 * @param {string} url 维基媒体路径或完整 URL
 * @param {string} kind 子目录，例如 heroes / skills / equipment
 * @param {string} name 不含扩展名的文件名
 * @param {{ ext?: string, force?: boolean }} [options]
 */
export async function downloadMedia(url, kind, name, options = {}) {
  const dir = path.join(MEDIA_DIR, kind);
  await mkdir(dir, { recursive: true });
  // 已落盘的文件：优先按同名（已知扩展）跳过，其次探测三种扩展。
  const candidates = options.ext ? [options.ext] : ['.webp', '.png', '.jpg'];
  const resolved = options.ext ? options.ext : null;
  if (!options.force) {
    if (resolved) {
      const file = path.join(dir, name + resolved);
      if (await exists(file)) return `/data/media/${kind}/${name}${resolved}`;
    } else {
      for (const ext of candidates) {
        const file = path.join(dir, name + ext);
        if (await exists(file)) return `/data/media/${kind}/${name}${ext}`;
      }
    }
  }
  const buffer = await request(url, { binary: true });
  const ext = resolved ?? extByType(url.toLowerCase());
  await writeFile(path.join(dir, name + ext), buffer);
  return `/data/media/${kind}/${name}${ext}`;
}

async function exists(file) {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

/* ---------- 变更摘要 ---------- */

/** 打印一次抓取的结果计数（只报数量与新增/移除，不倾倒全量 diff）。 */
export function printSummary(kind, before, after) {
  const beforeIds = new Set(before ?? []);
  const afterIds = new Set(after ?? []);
  const added = [...afterIds].filter((id) => !beforeIds.has(id));
  const removed = [...beforeIds].filter((id) => !afterIds.has(id));
  console.log(`[${kind}] ${afterIds.size} 条` + (added.length ? ` · 新增 ${added.length}` : '') + (removed.length ? ` · 移除 ${removed.length}` : ''));
  if (added.length && added.length <= 20) console.log(`  新增：${added.join(', ')}`);
  if (removed.length && removed.length <= 20) console.log(`  移除：${removed.join(', ')}`);
}

/* ---------- 参数 ---------- */

export function parseFlags(argv = process.argv.slice(2)) {
  return {
    acceptVersion: argv.includes('--accept-version'),
    outDir: process.env.WIKI_OUT ?? null,
  };
}
