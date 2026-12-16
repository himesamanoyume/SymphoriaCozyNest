/** 前一行结束到本行动作之前发生的外部事件。生命用角色 ID 标注，换位不会转移给其他人。 */
export interface RowFacts {
  hp?: Readonly<Record<string, number>>;
  hurt?: boolean;
  dodge?: boolean;
  kill?: boolean;
  shieldLost?: boolean;
}
export function validRowFacts(value: unknown): value is RowFacts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([k, v]) => k === 'hp'
    ? !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([hero, hp]) =>
      /^\d{6}$/.test(hero) && typeof hp === 'number' && Number.isFinite(hp) && hp >= 0 && hp <= 100)
    : ['hurt', 'dodge', 'kill', 'shieldLost'].includes(k) && typeof v === 'boolean');
}

export function rowFactsText(facts: RowFacts | undefined, heroName: (id: string) => string) {
  if (!facts) return '';
  const items = [facts.hurt && '主控受击', facts.dodge && '主控完美闪避', facts.kill && '主控击败目标', facts.shieldLost && '主控技能护盾全部破裂',
    ...Object.entries(facts.hp ?? {}).map(([id, hp]) => `${heroName(id)} 生命 ${hp}%`)].filter(Boolean);
  return items.length ? `行前：${items.join('、')}。` : '';
}
