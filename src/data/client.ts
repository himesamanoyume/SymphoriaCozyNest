/**
 * 统一的数据加载入口：所有 public/data 下的静态 JSON 都从这里取，
 * 版本号集中在 DATA_VERSIONS，错误信息带 URL 与 HTTP 状态。
 */

export const DATA_VERSIONS = {
  pets: "4",
  petBuilds: "3217420-2",
  soulessence: "1",
} as const;

export function dataUrl(name: string, version?: string): string {
  return `/data/${name}.json${version ? `?v=${version}` : ""}`;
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
  return (await response.json()) as T;
}
