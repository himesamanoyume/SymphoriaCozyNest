const damageText = /\d+(?:\.\d+)?\s*%\s*(?:攻击力|防御力|防御|生命值上限|生命上限)(?:的)?[^。；，、\n]*?([火风地木冰水雷光暗无])属性(?:超限)?伤害/g;
const elementTone: Record<string, string> = {
  火: 'fire', 风: 'wind', 地: 'earth', 木: 'wood', 冰: 'ice', 水: 'water', 雷: 'thunder', 光: 'light', 暗: 'dark', 无: 'neutral',
};

/** 只给明确对应某元素伤害的倍率和伤害类型着色，不给治疗或增益百分比套色。 */
export default function SkillText({ text }: { text: string }) {
  let start = 0;
  const chunks = Array.from(text.matchAll(damageText), (match) => {
    const index = match.index!;
    const plain = text.slice(start, index);
    start = index + match[0].length;
    const ratio = /^\d+(?:\.\d+)?\s*%/.exec(match[0])![0];
    const typeStart = match[0].lastIndexOf(`${match[1]}属性`);
    const tone = elementTone[match[1]];
    return <span key={index}>
      {plain}<span className={`skill-text-${tone}`}>{ratio}</span>{match[0].slice(ratio.length, typeStart)}<span className={`skill-text-${tone}`}>{match[0].slice(typeStart)}</span>
    </span>;
  });
  return <>{chunks}{text.slice(start)}</>;
}
