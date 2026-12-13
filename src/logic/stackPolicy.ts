/**
 * 叠层口径。
 *
 * 游戏里「至多 N 层」「可叠 N 层」要时间或条件才能叠满，之前一律按满层算，
 * 等于把上限当成常驻。配装比较统一改为「只吃第一层」：一次触发就是一层。
 * 需要看满层上限时，应该是另一个显式开关，而不是默认。
 */
export const DEFAULT_STACK_LAYERS = 1;

/**
 * 一次触发给几层：「获得 3 层「花舞」」这种写明的按原文；
 * 只写「可叠 N 层」的按一次触发 1 层。
 */
export function grantedLayers(text: string, name: string | null = null): number {
  // 「获得 3 层「花舞」」这种写明的按原文；同一增益在别处写了更大的一次触发量时取大的
  // （花舞：普攻给 1 层、星鸣/星决给 3 层）。只写「可叠 N 层」的按一次触发 1 层。
  let best = 0;
  for (const match of text.matchAll(/(?:获得|赋予|施加|给予)\s*(\d+)\s*层(?:「([^」]{1,12})」)?/g)) {
    const target = match[2] ?? null;
    if (name !== null ? target !== name : target !== null) continue;
    const value = Number(match[1]);
    if (Number.isFinite(value) && value > best) best = Math.trunc(value);
  }
  return best >= 1 ? best : DEFAULT_STACK_LAYERS;
}

/** 实际计入的层数：一次触发的层数，不超过「至多 N 层」。 */
export function layersOf(maxStacks: number | undefined, granted = DEFAULT_STACK_LAYERS): number {
  const base = Math.max(1, Math.trunc(granted));
  if (!maxStacks || !Number.isFinite(maxStacks) || maxStacks < 1) return base;
  return Math.max(1, Math.min(base, Math.trunc(maxStacks)));
}

/**
 * 取增益名：「获得「X」效果」「赋予敌方「X」」这类句子里的 X。
 * 同名增益在配队里重复出现时只有一份生效（游戏里是刷新而不是叠加）。
 */
export function buffNameOf(text: string): string | null {
  const hit = /(?:获得|赋予|施加|给予)[^「]{0,6}「([^」]{1,12})」/.exec(text);
  return hit ? hit[1] : null;
}
