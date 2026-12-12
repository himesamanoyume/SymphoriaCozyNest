/** 把技能/效果文本拆成「普通文字」与「按元素着色的倍率/属性伤害」两段。 */
export interface RichToken {
  text: string;
  tone?: string;
}

const ELEMENT_TONES: Record<string, string> = {
  火: "fire",
  风: "wind",
  地: "earth",
  木: "wood",
  冰: "ice",
  水: "water",
  雷: "thunder",
  光: "light",
  暗: "dark",
  无: "neutral",
};

const DAMAGE_TEXT =
  /\d+(?:\.\d+)?\s*%\s*(?:攻击力|防御力|防御|生命值上限|生命上限)(?:的)?[^。；，、\n]*?([火风地木冰水雷光暗无])属性(?:超限)?伤害/g;

const MARK_TEXT = /([火风地木冰水雷光暗])印记/g;

/** 元素对应的着色类名（`skill-text-*`）；不是元素时返回 undefined。 */
export function elementTone(element: string): string | undefined {
  return ELEMENT_TONES[element];
}

/**
 * 不带倍率、单独出现的元素词也要上色：
 * 「火属性伤害提高12%」「地属性伤害增幅提高8%」「造成风属性超限伤害」，
 * 以及并列写法里的前一个元素（「全队火属性与地属性伤害提高8%」）。
 * 与 DAMAGE_TEXT 有重叠时以第一遍为准（带倍率的那段已被着色，这里只处理剩下的普通文字）。
 */
const ELEMENT_TEXT =
  /([火风地木冰水雷光暗无])属性(?:(?:超限)?伤害(?:增幅)?|(?=(?:与|和|、)[火风地木冰水雷光暗]属性(?:超限)?伤害))/g;

/** 印记与单独出现的元素词一起扫：先匹配到的先上色，互不吞并。 */
const PLAIN_TONE = new RegExp(`${ELEMENT_TEXT.source}|${MARK_TEXT.source}`, "g");

/**
 * 只给明确对应某元素伤害的倍率与「X属性伤害」着色，
 * 治疗、增益、冷却等百分比保持普通颜色。
 */
export function richTextTokens(text: string): RichToken[] {
  const tokens: RichToken[] = [];
  let start = 0;
  for (const match of text.matchAll(DAMAGE_TEXT)) {
    const index = match.index ?? 0;
    if (index > start) tokens.push({ text: text.slice(start, index) });
    const raw = match[0];
    const ratio = /^\d+(?:\.\d+)?\s*%/.exec(raw)?.[0] ?? "";
    const typeStart = raw.lastIndexOf(`${match[1]}属性`);
    const tone = ELEMENT_TONES[match[1]] ?? "neutral";
    if (ratio) tokens.push({ text: ratio, tone });
    const middle = raw.slice(ratio.length, typeStart);
    if (middle) tokens.push({ text: middle });
    if (typeStart >= 0) tokens.push({ text: raw.slice(typeStart), tone });
    start = index + raw.length;
  }
  if (start < text.length) tokens.push({ text: text.slice(start) });

  // 第二遍：把普通文字里的「火印记 / 木印记」与单独出现的「火属性伤害」按元素上色；已着色的伤害词不重复处理。
  const result: RichToken[] = [];
  for (const token of tokens) {
    if (token.tone) {
      result.push(token);
      continue;
    }
    let cursor = 0;
    for (const match of token.text.matchAll(PLAIN_TONE)) {
      const index = match.index ?? 0;
      if (index > cursor) result.push({ text: token.text.slice(cursor, index) });
      const element = match[1] ?? match[2] ?? "";
      result.push({ text: match[0], tone: ELEMENT_TONES[element] ?? "neutral" });
      cursor = index + match[0].length;
    }
    if (cursor < token.text.length) result.push({ text: token.text.slice(cursor) });
  }
  return result;
}
