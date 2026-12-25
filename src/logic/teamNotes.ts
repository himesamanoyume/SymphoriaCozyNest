import { selectedSkillLevel, type HeroSkillsMap, type LoadoutData } from "./loadout";
import { computePetPanel, defaultPetBuild, selectedFactors, type PetBuildData } from "./petBuild";
import type { HeroSkillSelections, TeamMemberState } from "../combat/contracts";
import { appendNotes, blankHeroGoal, blankPetGoal, petGoalFromBuild, noteId } from "../notebook";
import { confirmAction, toast } from "../ui/feedback";

const SKILL_KINDS = ["普攻", "星鸣技", "星决技", "星携技", "天赋技"] as const;

interface Options {
  data: LoadoutData;
  team: TeamMemberState[];
  skillsMap: HeroSkillsMap;
  skillSelections: HeroSkillSelections;
  petBuildData: PetBuildData;
  petBondOf?: (index: number) => Record<string, number> | undefined;
}

/** 把当前队伍角色与奇波作为目标加入精灵笔记；毕业搭配与排轴模拟共用。 */
export async function importTeamToNotes({ data, team, skillsMap, skillSelections, petBuildData, petBondOf }: Options) {
  const heroNotes = team.flatMap(m => {
    const hero = data.heroes.find(h => h.id === m.heroId);
    if (!hero) return [];
    const target = blankHeroGoal();
    target.level = String(m.level);
    target.grade = String(m.grade);
    target.equipment = m.equipment;
    target.soul = m.soul ?? null;
    target.skills = Object.fromEntries((skillsMap[m.heroId]?.skills ?? [])
      .filter(s => SKILL_KINDS.includes(s.kind as typeof SKILL_KINDS[number]))
      .flatMap(s => [[s.id, String(selectedSkillLevel(s, skillSelections[m.heroId])?.level ?? 1)]]));
    return [{ id: noteId(), kind: "hero" as const, heroId: m.heroId, current: blankHeroGoal(), target }];
  });
  const petNotes = team.flatMap((m, i) => {
    if (!m.pet || !petBuildData.pets[m.pet]) return [];
    const profile = petBuildData.pets[m.pet];
    const build = m.petBuild ?? defaultPetBuild(profile);
    const panel = computePetPanel(petBuildData, profile, build, selectedFactors(petBuildData, profile, build), petBondOf?.(i));
    return [{ id: noteId(), kind: "pet" as const, petId: m.pet, current: blankPetGoal(), target: petGoalFromBuild(build, panel.total) }];
  });
  const notes = [...heroNotes, ...petNotes];
  if (!notes.length) return;
  const ok = await confirmAction({
    title: "导入精灵笔记？",
    message: `把当前队伍的 ${heroNotes.length} 个角色与 ${petNotes.length} 只奇波作为目标加入精灵笔记，已有笔记不会删除。`,
    confirmLabel: "导入",
  });
  if (!ok) return;
  appendNotes(notes);
  toast("已导入精灵笔记");
}
