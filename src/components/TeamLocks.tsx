import Combobox, { type ComboOption } from "./Combobox";
import { PROFESSION_NAMES, type HeroSkillsMap } from "../logic/loadout";

interface Props {
  heroes: { id: string; name: string; profession: string }[];
  skillsMap: HeroSkillsMap;
  mainHeroId: string;
  /** 当前三名角色卡上的 heroId，用来避免锁定到已在其他槽位上的重复角色。 */
  teamHeroIds?: (string | null | undefined)[];
  lockedTeammates: [string | null, string | null];
  onTeammates: (value: [string | null, string | null]) => void;
  petOptions: ComboOption[];
  lockedPets: [string | null, string | null, string | null];
  onPets: (value: [string | null, string | null, string | null]) => void;
}

/** 左侧主控选择卡里的可选锁定：两名队友与三个槽位的奇波。未选择表示不限制。 */
export default function TeamLocks({
  heroes, skillsMap, mainHeroId, teamHeroIds, lockedTeammates, onTeammates, petOptions, lockedPets, onPets,
}: Props) {
  const heroOptions = (slot: number): ComboOption[] => {
    const otherLock = lockedTeammates[slot === 0 ? 1 : 0];
    const teamSlot = slot + 1;
    const occupied = new Set([mainHeroId, ...(teamHeroIds ?? [])
      .filter((id, index) => id && index !== teamSlot)]);
    if (otherLock) occupied.add(otherLock);
    return heroes
      .filter(hero => !occupied.has(hero.id))
      .map(hero => ({
        value: hero.id,
        label: skillsMap[hero.id]?.name ?? hero.name,
        hero: true,
        icon: skillsMap[hero.id]?.avatar ?? null,
        hint: PROFESSION_NAMES[hero.profession] ?? "",
      }));
  };
  const setTeammate = (index: 0 | 1, value: string) => {
    const next: [string | null, string | null] = [...lockedTeammates];
    next[index] = value || null;
    onTeammates(next);
  };
  const setPet = (index: 0 | 1 | 2, value: string) => {
    const next: [string | null, string | null, string | null] = [...lockedPets];
    next[index] = value || null;
    onPets(next);
  };
  return <div className="team-locks" aria-label="配队锁定">
    <div className="team-locks-title">配队锁定 <span className="muted">（可选，锁定后搜索只使用选中角色/奇波）</span></div>
    <div className="team-locks-row team-locks-teammates">
      <span className="team-locks-label">队友</span>
      {([0, 1] as const).map(index => <Combobox
        key={index}
        className="team-lock-combo"
        ariaLabel={`锁定队友${index + 1}`}
        value={lockedTeammates[index] ?? ""}
        options={heroOptions(index)}
        onChange={value => setTeammate(index, value)}
        emptyLabel="不锁定"
        placeholder={`队友 ${index + 1}`}
      />)}
    </div>
    <div className="team-locks-row">
      <span className="team-locks-label">奇波</span>
      {([0, 1, 2] as const).map(index => <Combobox
        key={index}
        className="team-lock-combo"
        ariaLabel={`${index === 0 ? "主控" : `队友${index}`}奇波锁定`}
        value={lockedPets[index] ?? ""}
        options={petOptions}
        onChange={value => setPet(index, value)}
        emptyLabel="不锁定"
        placeholder={index === 0 ? "主控奇波" : `队友 ${index} 奇波`}
      />)}
    </div>
  </div>;
}
