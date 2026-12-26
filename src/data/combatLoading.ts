// 只统计两页首次渲染等待的 JSON，角色动作包的五个文件分别计数。
const shared = {
  loadout: '装备与角色',
  'hero-skills': '角色技能',
  'pet-skills': '奇波技能',
  enemies: '敌人',
  'pet-builds': '奇波培养',
  soulessence: '灵子',
  'enemy-break': '敌人架势',
  'hero-damage-local': '技能伤害',
  'hero-element-names': '动作名称',
  'hero-skill-tree': '技能分支',
  'hero-element-attrs': '动作属性',
  'hero-formulas': '伤害公式',
};

const resources = {
  builds: Object.entries(shared),
  rotation: Object.entries({ ...shared, rotation: '排轴规则' }),
};

// 与加载器的内存缓存同生命周期。并发请求、切页和 StrictMode 重挂载都只计一次。
const ready = new Set<string>();
const listeners = new Set<() => void>();

export function combatResourceReady(name: string) {
  if (ready.has(name) || (name !== 'rotation' && !Object.prototype.hasOwnProperty.call(shared, name))) return;
  ready.add(name);
  for (const notify of listeners) notify();
}

export function subscribeCombatLoading(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

export function combatLoadingText(page: keyof typeof resources) {
  const files = resources[page];
  const pending = files.filter(([name]) => !ready.has(name));
  const title = page === 'builds' ? '毕业搭配' : '排轴模拟';
  const detail = pending.length === 1 ? `（${pending[0][1]}）` : '';
  return `正在加载${title}数据${detail}… ${files.length - pending.length}/${files.length}`;
}
