import type { PetCastFacts } from './petProgram';

export type PetFacts = Readonly<Record<string, PetCastFacts>>;
const flag = (v: unknown) => typeof v === 'boolean';
const count = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 10000;
const range = (max: number) => (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
const checks: Record<keyof PetCastFacts, (v: unknown) => boolean> = {
  bondLevel: v => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 10,
  hpPercent: range(100), elapsed: range(86400), targetLostHp: range(Number.MAX_SAFE_INTEGER),
  marksGained: count, normalHits: count, normalCasts: count, incomingHits: count, priorTechniques: count, shieldContacts: count, rollingContacts: count,
  spendMarks: flag, tookDot: flag, defeatedEnemy: flag, partnerDefeated: flag, fateReady: flag, followReady: flag,
  randomDebuff: v => v === 'attack' || v === 'defense' || v === 'vulnerability',
};

/** 轴首输入按物种绑定。未提供的条件不从主控状态借用；非法键、越界与非数值直接拒绝。 */
export function validPetFacts(value: unknown): value is PetFacts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([id, state]) => /^\d{6}$/.test(id) && state && typeof state === 'object' && !Array.isArray(state)
    && Object.entries(state).every(([key, v]) => Object.prototype.hasOwnProperty.call(checks, key) && checks[key as keyof PetCastFacts](v)));
}

export function petFactsText(facts?: PetCastFacts) {
  if (!facts) return '';
  const labels: Record<keyof PetCastFacts, string> = {
    bondLevel: '奇波牵绊等级', hpPercent: '奇波生命%', elapsed: '已过秒数', targetLostHp: '目标已损生命', marksGained: '已获印记', normalCasts: '普通技能次数',
    normalHits: '普技近期命中', incomingHits: '奇波受击次数', priorTechniques: '此前特技次数', shieldContacts: '护盾接触', rollingContacts: '滚动接触', tookDot: '受过持续伤害', defeatedEnemy: '击败过敌人',
    spendMarks: '指定消费印记', partnerDefeated: '搭档被击败', fateReady: '已有缘聚', followReady: '已有糖葫芦', randomDebuff: '捣蛋鬼分支',
  };
  const values = Object.entries(facts).map(([key, v]) => {
    const text = typeof v === 'boolean' ? (v ? '是' : '否') : typeof v === 'string' ? (v === 'defense' ? '减防' : v === 'attack' ? '降攻' : '易伤') : v;
    return `${labels[key as keyof PetCastFacts]}：${text}`;
  });
  return values.length ? `\n导入的特技条件：${values.join('，')}。` : '';
}
