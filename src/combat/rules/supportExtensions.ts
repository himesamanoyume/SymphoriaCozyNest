import type { PlannedCast } from '../../logic/team';
import type { SupportStep } from '../optimizer/supportPlan';
import { mightCast } from './supportFacts';

type Extension = NonNullable<SupportStep['extension']>;
interface ExtensionRule {
  label: string;
  resolve: (step: SupportStep, base: PlannedCast[]) => PlannedCast | undefined;
}
function action(label: string, kind: string, title: string, text: string, times = 1, produces: PlannedCast['produces'] = {}): ExtensionRule {
  return { label, resolve: step => ({ id: step.skill, kind, title, text, times, produces: { ...produces } }) };
}
function special(title: string): ExtensionRule {
  return { label: title, resolve: step => ({ id: step.skill, kind: '重击', times: 1, title, produces: step.later,
    text: '按实付风印记触发一次超限伤害。六定弦实付2枚后返还1枚。' }) };
}
const heavy = (title: string) => action(title, '重击', title, '派生重击完整命中，按实付印记触发超限伤害。');

/** 资源账和准备期回放共用扩展动作定义。新增动作必须给出名称、实际施放种类及次数，不能按技能页的主动作兜底。 */
const rules: Record<Extension, ExtensionRule> = {
  mightBasics: { label: '两段普攻叠威势', resolve: mightCast },
  guardShield: action('精准防御反击盾', '精准防御', '卡塔露 · 精准防御反击', '反击命中后获得护盾。'),
  heavyShield: action('重击反击盾', '重击', '卡塔露 · 重击反击', '反击命中后获得护盾。'),
  tigerBasics: action('五段普攻', '普攻', '忒拉拉 · 普攻至第五段', '第五段命中可消耗1枚火印记，造成1次超限伤害并获得炽腾。', 5),
  igniteHeavy: action('炽腾派生', '重击', '忒拉拉 · 炽腾派生重击', '消耗炽腾，持续长按，命中治疗自身，可消耗1枚火印记造成1次超限伤害。'),
  bondBasics: action('普攻至第五段', '普攻', '涂山小玉 · 普攻至第五段', '普通形态第五段命中，获得1枚风印记。', 5, { 风: 1 }),
  specialHeavy: special('特殊重击'), bondedHeavy: special('强化特殊重击'),
  radiantFourth: action('璀璨第四段', '普攻', '哈库茵剑舞 · 第四段', '追击获得璀璨后接普攻第四段，可消耗1枚雷印记触发超限伤害。'),
  radiantFifth: action('璀璨第五段', '普攻', '哈库茵剑舞 · 第五段', '普攻第五段命中，获得1枚雷印记。', 1, { 雷: 1 }),
  heavyII: heavy('派生重击第二型'), heavyIII: heavy('派生重击第三型'),
  travelerFourth: action('普攻至第四段', '普攻', '普攻至第4段', '施放4段普攻。', 4),
  travelerFifth: action('普攻至第五段', '普攻', '普攻至第5段', '施放5段普攻。', 5),
  travelerHeavy: action('派生重击', '重击', '星临者 · 派生重击', '普攻后长按派生重击，刷新辉映。'),
  basicChain: action('四段普攻', '普攻', '芃式截拳 · 四段', '施放四段普攻，第四段命中后长按派生重击。', 4),
  enhanceEcho: action('强化星鸣前重击', '重击', '芃式截拳 · 派生重击', '长按派生重击，强化下一次星鸣，全队恢复2点星决蓄能。'),
  lightHeavy: action('重击第二型', '重击', '派生重击第二型', '星鸣后派生重击第二型，命中后提高光属性易伤并治疗全队一次。'),
  thorns: action('重击荆棘', '重击', '轻语 · 重击', '重击命中，赋予敌方荆棘。'),
  waterCharge: action('二段蓄力', '重击', '涟漪之舞 · 二段蓄力', '二段蓄力命中，获得1枚水印记，赋予流水之灵。', 1, { 水: 1 }),
  electricCharge: action('蓄电满蓄', '重击', '破空箭 · 满蓄力', '消耗蓄电，获得1枚雷印记，按三箭全中赋予3层追猎。', 1, { 雷: 1 }),
  charged: action('第三段蓄力', '重击', '咻咻嘿咻 · 第三段蓄力', '施放重击第三段蓄力，命中消耗1枚地印记，造成1次超限伤害。'),
  waterFinal: action('三段蓄力', '重击', '涟漪之舞 · 三段蓄力', '四定弦星决后直接施放三段蓄力，第五段命中获得1枚水印记，赋予流水之灵。', 1, { 水: 1 }),
  fireworkChain: action('两段重击引爆', '重击', '鸢回影 · 两段重击', '星鸣后蓄力重击两段，命中引爆焰火，第二段获得1枚火印记。', 2, { 火: 1 }),
  summerFinish: action('普攻第五、六段', '普攻', '夏儿 · 普攻第五、六段', '入场后直接接普攻第五段，第六段命中获得1枚水印记。', 2, { 水: 1 }),
  summerSpear: action('投枪', '重击', '夏儿 · 重击第二型', '星决后消耗勇毅，满蓄力投枪，不消耗印记。'),
  balanceChain: action('强化重击', '重击', '佩佩 · 强化重击', '星决后获得阴阳聚气，长按至闪光后松开，连续施放四段强化重击。', 4),
  reload: action('重击补弹', '重击', '灵感的火花 · 重击', '首次重击补充1发弹药，获得1枚火印记。', 1, { 火: 1 }),
  rubyBurst: { label: '强化普攻', resolve: ({ skill, burst }) => burst && ({ id: skill, kind: '普攻', title: '灵感的火花 · 强化普攻',
    times: burst.last - burst.first + 1, text: '星决后按现有弹药接一轮强化普攻。', produces: {} }) },
  mapleFollow: { label: '星鸣第二段', resolve(step, base) {
    const found = base.find(c => c.id === step.skill);
    return found && { ...found, title: `${found.title} · 第二段`, times: 1, cooldown: null,
      produces: { 光: 1 }, text: '星鸣技第二段攻击，全队伤害提高5%，获得1枚光印记。' };
  } },
};
export function extensionTitle(extension: Extension) { return rules[extension].label; }

/** 不传步骤仅用于旧预览；空步骤不施放。追击单独计数，不能按同 ID 再次施放本体。 */
export function replayCasts(base: PlannedCast[], steps?: SupportStep[]): PlannedCast[] {
  if (!steps || (steps.length === base.length && steps.every((s, i) => !s.extension && !s.copy && !s.chase
    && s.ultimateMarks === undefined && s.skill === base[i].id && s.charge === base[i].charge))) return base;
  return steps.flatMap<PlannedCast>((step, index) => {
    if (step.chase) return [];
    if (step.extension) {
      const action = rules[step.extension].resolve(step, base);
      return action ? [action] : [];
    }
    const found = base.find(c => c.id === step.skill && (!step.charge || c.charge === step.charge));
    if (!found) return [];
    if (step.ultimateMarks !== undefined) {
      const element = step.skill === '10100313' ? '火' : '风';
      return [{ ...found, produces: step.ultimateMarks ? { [element]: step.ultimateMarks } : {} }];
    }
    if (steps[index - 1]?.extension === 'enhanceEcho' && step.skill === '10100712') return [{ ...found, produces: { 地: 2 } }];
    if (step.copy) return [{ ...found, produces: step.gained }];
    return [found];
  });
}
