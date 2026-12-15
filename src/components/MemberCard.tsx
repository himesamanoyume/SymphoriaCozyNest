import Combobox from "./Combobox";
import GradePicker from "./GradePicker";
import SkillText from "./SkillText";
import CombatItem from "./CombatItem";
import CombatList from "./CombatList";
import Term from "./Term";
import { NumberField } from "../ui/NumberField";
import { type Equipment, type HeroSkillsMap, type LoadoutData } from "../logic/loadout";
import { PROFESSION_NAMES, SLOT_NAMES, selectedSkillLevel } from "../logic/loadout";
import { computeMainStats, type StatsResult } from "../logic/stats";
import type { HeroSkillSelections, TeamMemberState } from "../logic/teamSolve";
import { SOUL_MAX_STAR, owlLayers, soulProfessionMatches, soulSkillText, soulSubstatValue, soulTeamContribution, type SoulessenceData, type SoulChoice } from "../logic/soulessence";
import { filterTriggerableText, heroDamageElements, layersFromCasts, parseBuffText, parseSelfBuffText, supportCasts } from "../logic/team";
import { scanKit } from "../logic/conditions";
import { estimateLayers, type LayerInput } from "../logic/layers";
import { supportGearIds } from '../combat/rules/supportGear';
import type { MemberEffects } from '../combat/engine/memberEffects';
import { parseTeamMods } from "../logic/teamSolve";
import { unmetCondition } from "../logic/conditions";
import { showHint } from "../ui/Hint";

const SKILL_KINDS = ["普攻", "星鸣技", "星决技", "星携技", "天赋技"] as const;

interface Props {
  member: TeamMemberState;
  index: number;
  active: boolean;
  selectionOnly?: boolean;
  data: LoadoutData;
  team: TeamMemberState[];
  skillsMap: HeroSkillsMap;
  soulData: SoulessenceData;
  memberStat: StatsResult | null;
  mainElements: string[];
  settled?: { facts: LayerInput; effects: MemberEffects };
  /** 战斗事实：破架势开关、敌人能不能破架势。 */
  battle?: { broken?: boolean; breakable?: boolean };
  skillSelections: HeroSkillSelections;
  heroName: (heroId: string) => string;
  h2prof: (heroId: string) => string;
  equipOptions: (slot: number) => Equipment[];
  onPatch: (index: number, patch: Partial<TeamMemberState>) => void;
  onHeroChange: (index: number, heroId: string) => void;
  onEquip: (index: number, slot: number, id: string) => void;
  onEquipPatch: (index: number, slot: number, patch: { level?: number; star?: number; quality?: number }) => void;
  onSoul: (index: number, id: string, patch?: Partial<SoulChoice>) => void;
  onSkillLevel: (heroId: string, skillId: string, level: string) => void;
}

/** 毕业搭配左/右栏共用的角色卡：等级、定弦、技能、灵子、五件装备与套装词条。 */
export default function MemberCard({
  member,
  index,
  active,
  selectionOnly = false,
  data,
  team,
  skillsMap,
  soulData,
  memberStat,
  settled,
  mainElements,
  battle,
  skillSelections,
  heroName,
  h2prof,
  equipOptions,
  onPatch,
  onHeroChange,
  onEquip,
  onEquipPatch,
  onSoul,
  onSkillLevel,
}: Props) {
  const mh = data.heroes.find((h) => h.id === member.heroId);
  const affixEffects = memberStat?.effects.filter((e) => e.source === "装备词条") ?? [];

  // 卡片底部的增益列表：只列真正产出生效增益的技能（自身 / 队伍）。
  const soulText = member.soul ? soulSkillText(soulData?.items[member.soul.id] ?? null, member.soul.star) : "";
  const plan = active ? [] : supportCasts(skillsMap[member.heroId]?.skills ?? [], skillSelections[member.heroId]);
  const planLayers = layersFromCasts(plan);
  const facts = scanKit([...plan.map((cast) => cast.text), soulText]);
  const memberLayers = settled?.facts ?? { ...planLayers, ...battle, chase: facts.chase, kit: { ...planLayers.kit, ...facts } };
  function applied(id: string) {
    const value = settled?.effects.get(id);
    if (!value) return null;
    const count = value.conditional ? 1 : value.stacks;
    return { toTeam: true, blocked: null, conditional: value.conditional,
      layers: { layers: count, max: count, reason: `实际结算快照中最高 ${count} 层，各段以对应快照为准。` } };
  }

  const seenBuffText = new Set<string>();
  const buffItems = (skillsMap[member.heroId]?.skills ?? []).flatMap<{
    id: string; title: string; kind: string; desc: string; toTeam: boolean; conditional?: boolean;
    blocked: { label: string; reason: string } | null | undefined; layers: ReturnType<typeof estimateLayers>;
  }>((skill) => {
    const rec = selectedSkillLevel(skill, skillSelections[member.heroId]);
    const desc = rec?.description ?? "";
    if (!desc) return [];
    if (settled) {
      const result = applied(skill.id);
      return result ? [{ id: skill.id, title: skill.title, kind: skill.kind, desc, ...result }] : [];
    }
    const team = parseBuffText(desc, { elements: mainElements }, memberLayers);
    const self = parseSelfBuffText(desc, memberLayers);
    const teamMods = parseTeamMods(desc, { elements: mainElements }, memberLayers);
    const toTeam = Object.keys(team.attributes).length > 0 || Object.keys(teamMods).length > 0;
    const blocked = team.blocked[0] ?? self.blocked[0];
    const toSelf = Object.keys(self.attributes).length > 0 || Object.keys(self.mods).length > 0;
    if (!toTeam && !toSelf) return [];
    // 同一段描述常被天赋与被动重复抄一份（红宝石的「被动技能2」），只列一次。
    if (seenBuffText.has(desc)) return [];
    seenBuffText.add(desc);
    return [{ id: skill.id, title: skill.title, kind: skill.kind, desc, toTeam, blocked, layers: estimateLayers(desc, memberLayers) }];
  });

  // 定弦与触发动作分列，不能因为治疗或追击叠层就把未付款的星决标成生效。
  if (settled) for (const grade of mh?.grades ?? []) {
    const id = `grade:${member.heroId}:${grade.grade}`;
    const result = applied(id);
    if (result) buffItems.push({ id, title: grade.name, kind: `定弦 ${grade.grade}`, desc: grade.description, ...result });
  }

  // 灵子：技能特殊效果也算这名角色的增益（职业不符时只吃数值）。
  const soulItem = (() => {
    const soul = member.soul ? soulData?.items[member.soul.id] : null;
    const text = soul?.skill ? soulSkillText(soul, member.soul!.star) : "";
    if (!soul || !text.trim()) return null;
    const matched = soulProfessionMatches(soul, h2prof(member.heroId));
    if (settled && soul.skill && matched) {
      const result = applied(soul.skill.id);
      const base = { id: `soul:${member.soul!.id}`, title: soul.name, kind: '灵子', desc: text };
      if (result) return { ...base, ...result };
      const party = supportGearIds.has(soul.skill.id);
      const unmet = ['1901100', '1901060'].includes(soul.skill.id) ? unmetCondition(text, memberLayers) : null;
      return { ...base, toTeam: false, blocked: unmet ?? (party ? { label: '当前轴', reason: '本轮没有计入该灵子的主控增益。可能未触发、已被更高值覆盖，或仅提供治疗与护盾。' } : null),
        layers: { layers: 0, max: 1, reason: '' } };
    }
    const owl = soul.skill?.title === '夜栖鸮语';
    const team = owl ? soulTeamContribution(soul, member.soul!, {}, matched, undefined, memberLayers)
      : parseBuffText(text, { elements: mainElements }, memberLayers);
    const mods = owl ? {} : parseTeamMods(text, { elements: mainElements }, memberLayers);
    const self = parseSelfBuffText(text, memberLayers);
    // 职业不符时技能本身不生效，但条目仍然列出来（写明只吃数值），方便核对。
    const toTeam = matched && (Object.keys(team.attributes).length > 0 || Object.keys(mods).length > 0);
    const toSelf = matched && (Object.keys(self.attributes).length > 0 || Object.keys(self.mods).length > 0);
    if (!toTeam && !toSelf) {
      return {
        id: `soul:${member.soul!.id}`,
        title: soul.name,
        kind: "灵子",
        desc: `${text}\n（${matched ? "未找到可计入的增益" : "职业不符，只计入基础与副属性"}）`,
        toTeam: false,
        blocked: matched ? unmetCondition(text, memberLayers) : null,
        layers: owl && matched ? owlLayers(text, memberLayers) : { layers: 1, max: 1, reason: "不叠层" },
      };
    }
    return {
      id: `soul:${member.soul!.id}`,
      // 灵子名和技能名常常是同一个（「捕捉『闪亮』」），重名时不重复写。
      title: soul.skill!.title && soul.skill!.title !== soul.name ? `${soul.name} · ${soul.skill!.title}` : soul.name,
      kind: "灵子",
      desc: matched ? text : `${text}\n（职业不符，只计入基础与副属性）`,
      toTeam,
      blocked: matched ? unmetCondition(text, memberLayers) : null,
      layers: owl ? owlLayers(text, memberLayers) : estimateLayers(text, memberLayers),
    };
  })();

  return (
    <div className={`member-card ${active ? "active" : ""}`}>
      <div className="member-head">
        <span className="member-role">{index === 0 ? "主控" : `队友 ${index}`}</span>
        {!selectionOnly && active && (
          <>
            {skillsMap[member.heroId]?.avatar && (
              <img className="member-avatar" src={skillsMap[member.heroId].avatar!} alt="" />
            )}
            <b>{heroName(member.heroId)}</b>
          </>
        )}
        {(selectionOnly || !active) && (
          <Combobox
            className="member-hero"
            value={member.heroId}
            options={data.heroes
              .filter((h) => !team.some((other, i) => i !== index && other.heroId === h.id))
              .map((h) => ({
                value: h.id,
                label: heroName(h.id),
                icon: skillsMap[h.id]?.avatar ?? null,
                hint: PROFESSION_NAMES[h.profession] ?? "",
                keywords: PROFESSION_NAMES[h.profession] ?? "",
              }))}
            onChange={(v) => onHeroChange(index, v)}
            emptyLabel="— 未选择 —"
            placeholder="选择角色"
          />
        )}
        {selectionOnly && mainElements.length > 0 && (
          <span className="member-badge">{mainElements.join(" / ")}</span>
        )}
      </div>

      {!selectionOnly && (
        <>
          <div className="member-meta">
            <NumberField
              label="等级"
              ariaLabel="角色等级"
              value={member.level}
              min={1}
              max={100}
              onChange={(v) => onPatch(index, { level: Number(v) })}
            />
            <span className="grade-label">定弦</span>
            <GradePicker
              grades={mh?.grades ?? []}
              value={member.grade}
              onChange={(g) => onPatch(index, { grade: g })}
            />
          </div>

          <div className="member-skill-row" role="group" aria-label={`${heroName(member.heroId)}的技能等级`}>
            {SKILL_KINDS.map((kind) => {
              const skill = skillsMap[member.heroId]?.skills.find(
                (s) => s.kind === kind && !/^被动技能\d+$/.test(s.title),
              );
              const rec = skill && selectedSkillLevel(skill, skillSelections[member.heroId]);
              return (
                <div className="member-skill" key={kind}>
                  <Term
                    tip={skill && rec ? `${skill.title} · Lv${rec.level}\n${rec.description}` : skill?.title ?? kind}
                    content={
                      skill && rec ? (
                        <>
                          <span className="term-title">
                            {skill.title} · Lv{rec.level}
                          </span>
                          <SkillText text={rec.description} />
                        </>
                      ) : undefined
                    }
                  >
                    <span className="muted">{kind}</span>
                  </Term>
                  <Combobox
                    className="member-skill-combo"
                    ariaLabel={`${heroName(member.heroId)} ${kind}${skill ? ` · ${skill.title}` : ""}`}
                    value={rec ? String(rec.level) : ""}
                    options={
                      skill?.levels.map((l) => ({
                        value: String(l.level),
                        label: `Lv${l.level}`,
                        icon: skill.icon,
                      })) ?? []
                    }
                    onChange={(v) => skill && onSkillLevel(member.heroId, skill.id, v)}
                    placeholder="—"
                    disabled={!rec || (skill?.levels.length ?? 0) <= 1}
                  />
                </div>
              );
            })}
          </div>

          <div className="soul-row">
            <div className="soul-main">
              <span className="eq-slot">灵子</span>
              <Combobox
                className="eq-combo"
                value={member.soul?.id ?? ""}
                options={(() => {
                  const prof = h2prof(member.heroId);
                  return Object.entries(soulData?.items ?? {})
                    .sort((a, b) => b[1].rarity - a[1].rarity || a[1].name.localeCompare(b[1].name, "zh-CN"))
                    .map(([id, s]) => {
                      const matched = soulProfessionMatches(s, prof);
                      return {
                        value: id,
                        label: s.name,
                        icon: s.icon,
                        hint: matched
                          ? `${s.rarity}星 · ${s.substat?.name ?? ""}`
                          : `${s.rarity}星 · 仅数值（${s.profession}）`,
                        keywords: `${s.rarity}星 ${s.profession ?? ""} ${s.substat?.name ?? ""}`,
                      };
                    });
                })()}
                onChange={(v) => onSoul(index, v)}
                emptyLabel="未携带"
                placeholder="选择灵子"
              />
            </div>
            {member.soul && soulData?.items[member.soul.id] && (() => {
              const soul = soulData.items[member.soul.id];
              const sub = soulSubstatValue(soul, member.soul.level);
              const matched = soulProfessionMatches(soul, h2prof(member.heroId));
              return (
                <div className="soul-meta">
                  {sub && (
                    <span className="soul-chip">
                      {sub.name} {sub.text}
                    </span>
                  )}
                  {soul.skill && (() => {
                    const skillText = soulSkillText(soul, member.soul.star);
                    // 技能要求「携带者造成X属性伤害后」时，角色得真能打出该属性。
                    const triggerable = filterTriggerableText(skillText, heroDamageElements(skillsMap[member.heroId])).trim().length > 0;
                    const note = matched
                      ? triggerable ? "" : "无法触发：角色打不出技能要求的属性伤害，特殊效果不生效，只计入基础与副属性。"
                      : `职业不符（灵子 ${soul.profession}）：特殊效果不生效，只计入基础与副属性。`;
                    return (
                      <Term tip={note ? `${note}\n\n${skillText}` : skillText}>
                        <span className={`soul-chip skill ${matched && triggerable ? "" : "is-mismatch"}`}>
                          {soul.skill.title} · {member.soul.star} 星
                          {matched ? (triggerable ? "" : " · 无法触发") : " · 仅数值"}
                        </span>
                      </Term>
                    );
                  })()}
                  <label className="soul-level">
                    等级
                    <input
                      type="number"
                      min={1}
                      max={soul.maxLevel}
                      value={member.soul.level}
                      onChange={(e) => onSoul(index, member.soul!.id, { level: Number(e.target.value) })}
                    />
                  </label>
                  <div className="soul-stars" role="group" aria-label="灵子技能星级">
                    {Array.from({ length: SOUL_MAX_STAR }, (_, i) => i + 1).map((star) => (
                      <button
                        key={star}
                        type="button"
                        aria-pressed={member.soul!.star >= star}
                        className={member.soul!.star >= star ? "on" : ""}
                        onClick={() => onSoul(index, member.soul!.id, { star })}
                      >
                        {star}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>

          <div className="eq-grid">
            {[1, 2, 3, 4, 5].map((slot) => {
              const choice = member.equipment[slot - 1];
              const eq = choice ? data.equipment.find((e) => e.id === choice.id) : null;
              return (
                <div key={slot} className="eq-line">
                  <div className="eq-main">
                    <span className="eq-slot">{SLOT_NAMES[slot]}</span>
                    <Combobox
                      className="eq-combo"
                      value={choice?.id ?? ""}
                      options={equipOptions(slot).map((o) => ({
                        value: o.id,
                        label: o.name,
                        icon: o.icon ?? null,
                        hint: o.rarityLabel,
                        keywords: o.attributeNames?.join(" ") ?? "",
                      }))}
                      onChange={(v) => onEquip(index, slot, v)}
                      emptyLabel="未装备"
                      placeholder="选择装备"
                    />
                  </div>
                  <div className="eq-sliders">
                    <label>
                      强化
                      <input
                        type="range"
                        min={0}
                        max={eq?.maxLevel ?? 15}
                        value={choice?.level ?? 0}
                        disabled={!choice}
                        onChange={(e) => onEquipPatch(index, slot, { level: Number(e.target.value) })}
                      />
                      <b>{choice?.level ?? 0}</b>
                    </label>
                    <label>
                      品阶
                      <input
                        type="range"
                        min={choice ? 1 : 0}
                        max={eq?.quality.length ?? 5}
                        value={choice?.quality ?? 0}
                        disabled={!choice}
                        onChange={(e) => onEquipPatch(index, slot, { quality: Number(e.target.value) })}
                      />
                      <b>{choice?.quality ?? 0}</b>
                    </label>
                    <label>
                      升星
                      <input
                        type="range"
                        min={0}
                        max={eq?.maxStar ?? 6}
                        value={choice?.star ?? 0}
                        disabled={!choice}
                        onChange={(e) => onEquipPatch(index, slot, { star: Number(e.target.value) })}
                      />
                      <b>{choice?.star ?? 0}</b>
                    </label>
                  </div>
                  <div className="eq-detail">
                    {choice && eq && mh ? (
                      (() => {
                        const mains = computeMainStats(eq, choice, mh.profession);
                        const offElement = mains.filter((m) => {
                          const hit = /^([火风地木冰水雷光暗])属性伤害增幅$/.exec(m.name);
                          return hit && !mainElements.includes(hit[1]);
                        });
                        type Tier = { star: number; level: number; desc: string };
                        const grouped = new Map<string, { name: string; active?: Tier; next?: Tier }>();
                        for (const ref of eq.entries) {
                          const def = data.entries.find((x) => x.id === ref.id && x.level === ref.level);
                          const g = grouped.get(ref.id) ?? { name: def?.name ?? ref.id };
                          const tier: Tier = { star: ref.star, level: ref.level, desc: def?.description ?? "" };
                          if (choice.star >= ref.star) {
                            if (!g.active || ref.star > g.active.star) g.active = tier;
                          } else if (!g.next || ref.star < g.next.star) {
                            g.next = tier;
                          }
                          grouped.set(ref.id, g);
                        }
                        const tiers = [...grouped.values()];
                        return (
                          <>
                            <div className="eq-main-stats">
                              {mains
                                .map(
                                  (m) =>
                                    `${m.name.replace(/%$/, "")} ${m.ratio ? `${(m.total / 100).toFixed(2)}%` : Math.round(m.total).toLocaleString("zh-CN")}`,
                                )
                                .join(" · ")}
                              {eq.set ? ` · 套装 ${eq.set.name}` : ""}
                            </div>
                            {offElement.length > 0 && (
                              <div className="eq-warn">
                                属性不符：{offElement.map((m) => m.name).join("、")} 对当前主控（
                                {mainElements.join(" / ")}）无效，只作为超限强度等载体；会放弃该属性的其他段。
                              </div>
                            )}
                            <div className="eq-affixes">
                              {tiers.map((g) => {
                                const shown = g.active ?? g.next;
                                if (!shown) return null;
                                const tip = g.active
                                  ? `当前 Lv${g.active.level}${g.next ? `；升星 ★${g.next.star} → Lv${g.next.level}` : ""}\n${g.active.desc}`
                                  : `★${g.next!.star} 解锁 Lv${g.next!.level}\n${g.next!.desc}`;
                                return (
                                  <Term key={g.name} tip={tip}>
                                    <span className={`eq-affix ${g.active ? "on" : "off"}`}>
                                      {g.name} Lv{shown.level}
                                      {g.active ? "" : <small>★{shown.star}</small>}
                                    </span>
                                  </Term>
                                );
                              })}
                              {tiers.length === 0 && <span className="muted">无词条</span>}
                            </div>
                          </>
                        );
                      })()
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="member-footer">
            {member.heroId && memberStat ? (
              <>
                <div className="member-sets">
                  {memberStat.sets.length === 0 && <span className="muted">未装备套装</span>}
                  {memberStat.sets.map((s) => (
                    <div key={s.id} className="member-set">
                      <Term tip={s.effects.map((e) => `${e.pieces}件：${e.description}`).join("\n")}>
                        <b>{s.name}</b>
                      </Term>
                      {s.effects.map((e) => (
                        <Term key={e.id} tip={`${s.name} ${e.pieces}件：${e.description}`}>
                          <span className={`set-piece ${e.active ? "on" : ""}`}>
                            {e.pieces}件{e.active ? " ✓" : ""}
                          </span>
                        </Term>
                      ))}
                    </div>
                  ))}
                </div>
                <div className="affix-list">
                  {affixEffects.length === 0 && <span className="muted">没有装备词条</span>}
                  {affixEffects.map((e) => (
                    <Term key={e.name + e.combinedLevel} tip={e.description}>
                      <span className="affix-chip">
                        {e.name} <b>Lv{e.combinedLevel}</b>
                      </span>
                    </Term>
                  ))}
                </div>
              </>
            ) : (
              <span className="muted">未选择角色</span>
            )}
          </div>

          {(buffItems.length > 0 || soulItem) && (
            <CombatList title="增益" className="member-buffs">
              {[...(soulItem ? [soulItem] : []), ...buffItems].map((b) => (
                <CombatItem
                  key={b.id}
                  title={b.title}
                  text={b.desc}
                  tags={<>
                    <span className="combat-label">{b.kind}</span>
                    <span className={`combat-label ${b.toTeam ? "ok" : ""}`}>
                      {'conditional' in b && b.conditional ? '概率生效' : b.toTeam ? '对主控生效' : b.blocked ? '条件效果' : '自身'}
                    </span>
                    {b.blocked && (
                      <span className="combat-label warn" onClick={(event) => showHint(b.blocked?.reason, event.currentTarget)}>未计入 · {b.blocked.label}</span>
                    )}
                    {b.layers.max > 1 && !b.blocked && (
                      <span className="combat-label ok" onClick={(event) => showHint(b.layers.reason, event.currentTarget)}>{settled ? '轴内最高' : '生效'} {b.layers.layers} 层</span>
                    )}
                  </>}
                />
              ))}
            </CombatList>
          )}
        </>
      )}
    </div>
  );
}
