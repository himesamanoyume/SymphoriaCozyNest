/** Wiki 图标：印记按元素，属性按 id。找不到就返回 null，界面退回纯文字。 */
export const MARK_ICON: Record<string, string> = {
  火: "/data/media/marks/fire.png",
  水: "/data/media/marks/water.png",
  雷: "/data/media/marks/thunder.png",
  地: "/data/media/marks/earth.png",
  风: "/data/media/marks/wind.png",
  木: "/data/media/marks/wood.png",
  冰: "/data/media/marks/ice.png",
  光: "/data/media/marks/light.png",
  暗: "/data/media/marks/dark.png",
};

const ATTR_ICON: Record<string, string> = {
  1: "atk", 1001: "atk", 2001: "atk",
  3: "def", 1003: "def", 2003: "def",
  5: "hp", 1005: "hp", 2005: "hp",
  230: "brk",
  7: "critRate",
  8: "critDmg",
  229: "overload", 1229: "overload", 2229: "overload",
  231: "overloadCrit",
  23: "heal",
  24: "healTaken",
  52: "fire", 53: "wind", 54: "earth", 55: "wood", 56: "ice",
  57: "water", 58: "thunder", 59: "light", 60: "dark",
};

export function attrIcon(id: string): string | null {
  const name = ATTR_ICON[id];
  return name ? `/data/media/icons/${name}.webp` : null;
}
