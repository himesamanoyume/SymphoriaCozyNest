import { TALENT_BY_ID } from "../logic";
import { SLOT_NAMES, type HeroSkillsMap, type LoadoutData } from "./loadout";
import { AXIS_GRADE_LETTERS, factorIndex, type PetBuildData } from "./petBuild";
import type { SoulessenceData } from "./soulessence";
import type { PetSkillsMap } from "./team";
import { numericGap, type Note } from "../notebook";
import { mountById } from './mounts';

export interface NotebookData {
  loadout: LoadoutData;
  heroes: HeroSkillsMap;
  pets: PetSkillsMap;
  cultivation: PetBuildData;
  souls: SoulessenceData;
}

export function mountGoalGaps({ mountId, obtained, current, target }: Extract<Note, { kind: 'mount' }>) {
  const mount = mountById.get(mountId);
  if (!mount) return { hasTarget: false, gaps: [] };
  const rows = [
    mount.fixed && !obtained ? '尚未获得坐骑' : null,
    ...mount.speeds.map(({ mode }) => numericGap(`${mode}速度`, current.speeds[mode] ?? '', target.speeds[mode] ?? '')),
    numericGap('等级', current.level, target.level),
    numericGap('牵绊', current.bond, target.bond),
    target.shiny && target.shiny !== current.shiny ? (target.shiny === 'yes' ? '需要闪光个体' : '需确认非闪光') : null,
  ];
  const hasTarget = !!(mount.fixed || target.level || target.bond || target.shiny || mount.speeds.some(s => target.speeds[s.mode]));
  return { hasTarget, gaps: rows.filter((x): x is string => !!x) };
}

function potentialGap(name: string, current: string, target: string) {
  if (!target) return null;
  const goal = AXIS_GRADE_LETTERS[Number(target) - 1];
  const grade = AXIS_GRADE_LETTERS[Number(current) - 1];
  if (!goal) return `${name}潜能目标待核对`;
  if (!grade) return `${name}潜能待填写（目标 ${goal}）`;
  return Number(current) < Number(target) ? `${name}潜能 ${grade} → ${goal}` : null;
}

/**
 * 奇波目标与当前的差距。卡片状态和顶部「已毕业奇波」统计共用这一份判断，
 * 保证两边对「已达成」的口径一致。
 */
export function petGoalGaps(note: Extract<Note, { kind: "pet" }>, { cultivation, pets }: NotebookData) {
  const index = factorIndex(cultivation);
  const profile = cultivation.pets[note.petId];
  const rows = [
    ...[note.current, note.target].flatMap((goal, i) => {
      const id = goal.shiny === 'yes' && goal.factors[1];
      return id && profile && !profile.shiny?.includes(id) ? [`${i ? '目标' : '当前'}闪光因子 ${index.get(id)?.name ?? id} 不在该物种池，请核对`] : [];
    }),
    numericGap("等级", note.current.level, note.target.level),
    ...(note.target.shiny && note.target.shiny !== note.current.shiny
      ? [note.target.shiny === "yes" ? "需要闪光个体" : "需确认非闪光"]
      : []),
    ...cultivation.axes.flatMap((a) => [
      numericGap(a.name, note.current.stats[a.id] ?? "", note.target.stats[a.id] ?? ""),
      potentialGap(a.name, note.current.potentials[a.id], note.target.potentials[a.id]),
    ]),
    ...note.target.factors.flatMap((id, i) =>
      id && !note.current.factors.includes(id) ? [`缺因子 ${index.get(id)?.name ?? `#${i + 1}`}`] : [],
    ),
    ...(note.target.work
      ? [
          numericGap("家园资质", note.current.work?.score ?? "", note.target.work.score),
          note.target.work.talent && note.current.work?.talent !== note.target.work.talent
            ? `缺天赋 ${TALENT_BY_ID.get(note.target.work.talent)?.name ?? note.target.work.talent}`
            : numericGap("家园天赋等级", note.current.work?.level ?? "", note.target.work.level),
        ]
      : []),
  ];
  const hasTarget = !!(
    note.target.level ||
    note.target.shiny ||
    cultivation.axes.some(({ id }) => note.target.stats[id] || note.target.potentials[id]) ||
    note.target.factors.some(Boolean) ||
    note.target.work?.score ||
    note.target.work?.talent ||
    note.target.work?.level
  );
  return { gaps: rows.filter((x): x is string => !!x), hasTarget: !!pets[note.petId] && hasTarget };
}

const HERO_SKILL_KINDS = /^(普攻|星鸣技|星决技|星携技|天赋技)$/;

export function heroGoalSkills(heroId: string, data: Pick<NotebookData, "heroes">) {
  return (
    data.heroes[heroId]?.skills.filter(
      (s) => HERO_SKILL_KINDS.test(s.kind) && !/^被动技能\d+$/.test(s.title),
    ) ?? []
  );
}

/** 角色目标与当前的差距；与「已毕业角色」统计共用。 */
export function heroGoalGaps(note: Extract<Note, { kind: "hero" }>, data: NotebookData) {
  const { loadout, souls } = data;
  const skills = heroGoalSkills(note.heroId, data);
  const gearGap = note.target.equipment.flatMap((goal, i) => {
    if (!goal) return [];
    const current = note.current.equipment[i];
    const name = loadout.equipment.find((x) => x.id === goal.id)?.name ?? SLOT_NAMES[i + 1];
    return current?.id === goal.id
      ? [
          numericGap(`${name}强化`, String(current.level), String(goal.level)),
          numericGap(`${name}升星`, String(current.star), String(goal.star)),
          numericGap(`${name}品阶`, String(current.quality), String(goal.quality)),
        ]
      : [`缺装备 ${name}`];
  });
  const soul = note.target.soul;
  const soulName = soul ? souls.items[soul.id]?.name ?? "灵子" : "";
  const currSoul = note.current.soul;
  const rows = [
    numericGap("角色等级", note.current.level, note.target.level),
    numericGap("定弦", note.current.grade, note.target.grade),
    ...Object.entries(note.target.skills).map(([id, level]) =>
      numericGap(skills.find((s) => s.id === id)?.kind ?? '未识别的技能', note.current.skills[id] ?? "", level),
    ),
    ...gearGap,
    ...(soul
      ? currSoul?.id === soul.id
        ? [
            numericGap(`${soulName}等级`, String(currSoul.level), String(soul.level)),
            numericGap(`${soulName}升星`, String(currSoul.star), String(soul.star)),
          ]
        : [`缺灵子 ${soulName}`]
      : []),
  ];
  const hasTarget = !!(
    note.target.level ||
    note.target.grade ||
    Object.values(note.target.skills).some(Boolean) ||
    soul ||
    note.target.equipment.some(Boolean)
  );
  return { gaps: rows.filter((x): x is string => !!x), hasTarget: loadout.heroes.some((h) => h.id === note.heroId) && hasTarget };
}
