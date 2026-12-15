import type { SupportAction, SupportStep } from '../optimizer/supportPlan';
import type { PlannedCast } from '../../logic/team';

/** 仅描述同一成员的两个相邻事件，不将局部间隔外推到整条准备路线。 */
export interface SupportTiming {
  /** 确认在星鸣前格挡成功；到星鸣首次产印的间隔。 */
  guardToEchoMs?: number;
  /** 星决产印到紧接的重击施放间隔。 */
  ultimateToHeavyMs?: number;
  /** 卡塔露星鸣前的持盾来源，防御反击须手动确认，不能借用主控受击。 */
  shieldBeforeEcho?: 'guard' | 'heavy';
  /** 确认破坏职业队友的星决本体末击打破架势。交接之前只允许一个破坏来源。 */
  ultimateBreak?: true;
}
export type SupportFacts = Readonly<Record<string, SupportTiming>>;
export function validSupportFacts(value: unknown): value is SupportFacts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  let breaker = false;
  return Object.entries(value).every(([id, facts]) => /^\d{6}$/.test(id) && facts && typeof facts === 'object' && !Array.isArray(facts)
    && Object.entries(facts).every(([key, value]) => {
      if (key === 'ultimateBreak') {
        if (breaker || value !== true || !['107003', '111001', '112001', '199003'].includes(id)) return false;
        breaker = true;
        return true;
      }
      if (key === 'shieldBeforeEcho') return id === '108005' && (value === 'guard' || value === 'heavy');
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 86400000) return false;
      return (key === 'guardToEchoMs' && (id === '199001' || id === '102001')) || (key === 'ultimateToHeavyMs' && id === '107002');
    }));
}

/** 只把实际成功的防御绑定到对应动作，不替其他角色插入格挡，不把反击视作另一次星携。 */
export function bindSupportTiming(routes: SupportAction[][], hero: string, timing?: SupportTiming) {
  if (!timing) return routes;
  const guard = hero === '102001' ? '精准防御' : hero === '199001' ? '完美招架' : undefined;
  return routes.map(route => route.map<SupportAction>((action, index) => {
    const cast = action.cast;
    if (!cast) return action;
    if (timing.ultimateBreak && cast.skill === hero + '13' && !cast.extension && !cast.chase) {
      return { ...action, cast: { ...cast, ultimateBreak: true } };
    }
    if (guard && cast.skill === hero + '12' && timing.guardToEchoMs !== undefined) {
      return { ...action, cast: { ...cast, guard, gapMs: timing.guardToEchoMs } };
    }
    if (cast.extension === 'thorns' && route[index - 1]?.cast?.skill === '10700213' && timing.ultimateToHeavyMs !== undefined) {
      return { ...action, cast: { ...cast, gapMs: timing.ultimateToHeavyMs } };
    }
    return action;
  }));
}

/** 碧空之下只有法兰塔能在破坏职业中主动消费风。两次普攻必须实际排入同一人的付款之前。 */
export function mightRoutes(routes: SupportAction[][]) {
  const extra: SupportAction[][] = [];
  for (const route of routes) {
    const ult = route.findIndex(a => a.cast?.skill === '11100113');
    if (ult < 0) continue;
    const basic: SupportAction = { cast: { member: route[ult].cast!.member, skill: '11100101', extension: 'mightBasics' }, gains: {} };
    extra.push([...route.slice(0, ult), basic, ...route.slice(ult)]);
    // 改接普攻后的三段追击；不沿用已被普攻打断的星鸣六次窗口。
    const first = route.findIndex(a => a.cast?.chase === 1);
    if (first >= 0 && ult - first <= 3) extra.push([...route.slice(0, first), basic, ...route.slice(first)]);
  }
  return [...routes, ...extra];
}

/** 局部时钟只供有明确相邻时刻的灵子条件读取，其他装备不借此推算长轴冷却。 */
export function preparationClock(steps: readonly SupportStep[], member: number) {
  const personal = steps.filter(step => step.member === member);
  const times = new Map<SupportStep, number>();
  for (const [i, step] of personal.entries()) {
    if (step.gapMs === undefined) continue;
    if (step.guard) times.set(step, step.gapMs / 1000);
    if (step.extension === 'thorns' && personal[i - 1]?.skill === '10700213') {
      times.set(personal[i - 1], 0);
      times.set(step, step.gapMs / 1000);
    }
  }
  return times.size ? times : undefined;
}

export function timingNotes(step: SupportStep, previous?: SupportStep) {
  if (step.guard) return `按已记录的${step.guard}成功后${step.gapMs}毫秒星鸣命中结算，不额外施放星携。`;
  if (step.extension === 'thorns' && step.gapMs !== undefined) return `米砂星决后${step.gapMs}毫秒施放重击，按实际到账的风或木印记检查新生。`;
  if (step.extension === 'mightBasics') return `法兰塔${previous?.chase ? '追击' : '星鸣'}后连打两段普攻叠威势；仅在随后实付风印记时按3秒内触发碧空之下估算。`;
}

export function mightCast(): PlannedCast {
  return { id: '11100101', kind: '普攻', title: '法兰塔 · 普攻前两段', times: 2, text: '按普攻前两段连续施放，各获得一层威势。', produces: {} };
}
