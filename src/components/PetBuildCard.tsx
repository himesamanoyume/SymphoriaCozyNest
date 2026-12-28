import Combobox, { type ComboOption } from './Combobox';
import FactorSelect from './FactorSelect';
import PetHexagon from './PetHexagon';
import PotentialSelect from './PotentialSelect';
import {
  AXIS_GRADE_LETTERS, computePetPanel, defaultPetBuild, DEFAULT_POTENTIAL_RANK, factorSlotKey, factorIndex,
  matchPetPotentialRank, mutableFactors, petAxisDisplayAtPotential, selectedFactors, shinyFactors,
  type FactorDef, type PetBuild, type PetBuildData,
} from '../logic/petBuild';
import { trainingAxes } from '../logic/petRecommend';
import { petStateText, staggerStacks } from '../combat/rules/petStates';
import { attackDownText } from '../combat/formulas/petAttackDown';
import { petAfterHit } from '../combat/formulas/petAfterHit';
import type { PetPart } from '../combat/rules/petSecondary';
import { techniqueHits } from '../combat/rules/petHits';
import { conditionalTechniqueText } from '../combat/rules/petProgram';
import { petFactsText } from '../combat/rules/petFacts';
import { petReportText, type PetReport } from '../combat/engine/petReport';
import { bondText } from '../combat/engine/petBond';
import Term from './Term';
import { passiveHeal, passiveHealText, petRecoveryText, type RecoveryRecipient } from '../combat/formulas/petRecovery';
import { petResourceRules, techniqueCooldownMs as adjustedTechniqueMs } from '../combat/rules/petConditions';
import { attrIcon, MARK_ICON } from '../logic/icons';
import { petSkillText } from '../logic/petBuild';
import { petExtraEffects, petSkillEffects } from '../logic/petEffects';
import CombatItem from './CombatItem';
import CombatList from './CombatList';
import { estimateLayers } from '../logic/layers';
import { appliesTo, layersFromCasts, petTechniqueCasts, petTechniques, TEAM_SCOPE, type BuffParseOptions, type PetSkillData, type TeamBuff } from '../logic/team';
import { unmetCondition } from '../logic/conditions';
import { showHint } from '../ui/Hint';
import { NumberField } from '../ui/NumberField';
import type { DamageComponent } from '../logic/skills';

interface Props {
  role: string;
  petId: string | null;
  pet?: PetSkillData;
  options: ComboOption[];
  data: PetBuildData | null;
  build?: PetBuild;
  objective?: DamageComponent;
  target: BuffParseOptions;
  /** 战斗事实：破架势开关、敌人能不能破架势。 */
  battle?: { broken?: boolean; breakable?: boolean };
  buffs: TeamBuff[];
  openingParts?: readonly PetPart[];
  report?: PetReport;
  bond?: PetReport['bond'];
  technique?: import('../logic/skills').ParsedSkill;
  techniqueCooldownMs?: number;
  recipients: RecoveryRecipient[];
  delta: number | null;
  onPet: (id: string) => void;
  onBuild: (build: PetBuild) => void;
  /** 排轴模式：右侧显示可直接填写的六维数值，而不是只读因子加成。 */
  directAxes?: boolean;
}

const fmtAxisValue = (id: string, value: number) =>
  id === "7"
    ? `${(value / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}%`
    : Math.round(value).toLocaleString("zh-CN");

export default function PetBuildCard({ role, petId, pet, options, data, build, target, battle, buffs, openingParts, report, bond = report?.bond, technique, techniqueCooldownMs, recipients, delta, onPet, onBuild, directAxes = false }: Props) {
  const profile = petId ? data?.pets[petId] : undefined;
  const current = build ?? (profile ? defaultPetBuild(profile) : undefined);
  const index = data && factorIndex(data);
  const panel = data && profile && current && computePetPanel(data, profile, current, undefined, bond?.pet);
  const priorities = pet && profile ? trainingAxes(pet, profile) : [];
  const planned = layersFromCasts(directAxes ? [] : petTechniqueCasts(pet, profile, current?.level));
  const petLayers = { ...planned, ...battle, chase: planned.chase, kit: planned.kit };
  // 数值和笔记均取结算面板。字母只标所选潜能，源脉和因子不能抬高训练档位。
  const axisDeltas: Record<string, number> = {};
  const axisGrades: Record<string, string | null> = {};
  for (const { id } of data?.axes ?? []) {
    const delta = panel ? (panel.total[id] ?? 0) - (panel.base[id] ?? 0) - (bond?.pet[id] ?? 0) : 0;
    axisDeltas[id] = Math.abs(delta) < 1e-8 ? 0 : delta;
    const rank = current?.potentials[id] ?? DEFAULT_POTENTIAL_RANK;
    axisGrades[id] = AXIS_GRADE_LETTERS[rank - 1] ?? null;
  }
  const selected = data && profile && current ? selectedFactors(data, profile, current) : [];
  const techniqueEfficiency = petResourceRules(profile?.traits ?? [], selected).cooldown;
  const axisDisplayAt = (axisId: string, rank: number) => data && profile && current
    ? petAxisDisplayAtPotential(data, profile, current, axisId, rank, bond?.pet)
    : 0;
  /** 排轴直接填写模式：以每项潜能最低档/最高档的结算值作为六维图的下限与上限。 */
  const axisRanges = (() => {
    if (!directAxes || !data || !profile || !current) return undefined;
    const entries = data.axes.map(axis => {
      const profileAxis = profile.axes.find(item => item.id === axis.id);
      if (!profileAxis || !profileAxis.potentials.length) return null;
      const ranks = profileAxis.potentials.map(([rank]) => rank);
      return [axis.id, {
        min: axisDisplayAt(axis.id, Math.min(...ranks)),
        max: axisDisplayAt(axis.id, Math.max(...ranks)),
      }] as const;
    });
    return entries.every((entry): entry is readonly [string, { min: number; max: number }] => entry !== null)
      ? Object.fromEntries(entries)
      : undefined;
  })();

  /** 先天 → 闪光（可选）→ 后天，补满 8 格；不额外加小标题。 */
  const slots = (() => {
    if (!data || !profile || !current || !index) return [];
    const innate = profile.innate.flatMap((id) => index.has(id) ? [index.get(id)!] : []);
    const shiny = shinyFactors(data, profile);
    const learned = mutableFactors(data, profile);
    const list: { key: string; title: string; factors: FactorDef[]; value: string }[] = [
      { key: "innate", title: "先天因子（只能选该物种自带的）", factors: innate, value: current.innate ?? "" },
    ];
    if (current.shiny && profile.shiny.length) list.push({ key: "shiny", title: "闪光因子（个体特有，不能后天刷）", factors: shiny, value: current.shinyFactor ?? "" });
    for (let i = 0; i < 7 - Number(Boolean(current.shiny && profile.shiny.length)); i++) {
      list.push({ key: `learned-${i}`, title: `后天因子 ${i + 1}`, factors: learned, value: current.learned[i] ?? "" });
    }
    return list;
  })();

  const traitStatus = (t: { id: string; title: string; body: string }) => {
    if (directAxes) return '以逐击详情为准';
    if (buffs.some(b => b.id === t.id)) return '对主控生效';
    if (t.id === '5101604') return '概率附伤';
    if (report?.resource.effects.some(e => e.id === t.id)) return '状态与资源';
    const unmet = unmetCondition(t.body, petLayers);
    if (unmet) return `未计入 · ${unmet.label}`;
    if (!TEAM_SCOPE.test(t.body)) return '自身效果';
    if (!appliesTo(t.body, target)) {
      if (/搭档/.test(t.body) && !/友方|队伍|全队|主控/.test(t.body)) return '只对搭档';
      return '其他元素限定';
    }
    if (petExtraEffects.has(t.id)) return '本轮未计入';
    if (/治疗|恢复[^。；\n]*生命/.test(t.body)) return '治疗未计入';
    if (/能量/.test(t.body)) return '能量未计入';
    if (/免疫|移除|控制|重整|复活/.test(t.body)) return '机制未计入';
    return '条件未计入';
  };

  const shinyOn = Boolean(current?.shiny && profile?.shiny?.length);
  const applySlot = (key: string, id: string) => {
    if (!current) return;
    if (key === "innate") return onBuild({ ...current, innate: id || null });
    if (key === "shiny") return onBuild({ ...current, shinyFactor: id || null });
    const i = Number(key.slice("learned-".length));
    const count = 7 - Number(shinyOn);
    const learned = Array.from({ length: count }, (_, j) => (j === i ? id : current.learned[j] ?? ""));
    onBuild({ ...current, learned });
  };

  return <div className="member-card pet-build-card">
    <div className="member-head">
      <span className="member-role">{role} · 奇波</span>
      {pet && <b>{pet.name}</b>}
      {pet && <span className="member-badge">{pet.element}</span>}
    </div>
    {pet && profile && (
      <p className="pet-note muted">
        {[profile.role, profile.stage, profile.race, profile.size].filter(Boolean).join(" · ") || "图鉴信息未收录"}
        {profile.alternate ? " · 有异色外观（仅外观，与闪光独立）" : ""}
      </p>
    )}
    <Combobox value={petId ?? ""} options={options} onChange={onPet} emptyLabel="未携带" placeholder="选择奇波" />
    {pet && delta !== null && <p className="pet-note">当前输出轴期望：{delta === 0 ? "无直接增伤" : `${delta.toLocaleString("zh-CN", { signDisplay: "exceptZero" })}（比不带该奇波）`}</p>}
    {pet && profile && current && data && index && panel && <>
      <div className="pet-build-controls">
        <NumberField
          label="等级"
          ariaLabel="奇波等级"
          min={1}
          max={profile.maxLevel ?? 100}
          value={current.level}
          onChange={(v) => onBuild({ ...current, level: Number(v) })}
        />
        <button
          type="button"
          className="pet-shiny-toggle"
          aria-pressed={shinyOn}
          disabled={!profile.shiny.length}
          onClick={() => onBuild({ ...current, shiny: !shinyOn, shinyFactor: shinyOn ? null : current.shinyFactor })}
        >
          闪光个体
        </button>
        {!profile.shiny.length && <span className="muted">无闪光个体（专属或固定获取）</span>}
        {profile.alternate && <span className="muted">有异色外观（与闪光独立）</span>}
      </div>
      {bond && petId && <p className="pet-note"><Term tip={bondText(bond)}><b>牵绊 Lv{bond.level}</b></Term> · 继承 {bond.bp / 100}% · 攻击 +{bond.pet[1]}、防御 +{bond.pet[3]}、生命 +{bond.pet[5]}</p>}
      <p className="pet-note"><b>优先培养：</b>{priorities.map((id) => data.axes.find((a) => a.id === id)?.name).join(" → ") || "未收录"}</p>

      <div className="pet-six">
        <div className="pet-six-chart">
          <PetHexagon
            axes={data.axes}
            deltas={axisDeltas}
            totals={panel.total}
            grades={axisGrades}
            ranges={axisRanges}
          />
        </div>
        <div className="pet-six-rows">
          <div className="pet-six-head"><span>维度</span><span>{directAxes ? "数值" : "因子加成"}</span><Term tip="潜能评级从 F 到 SSS。图上数值含当前潜能、满源脉、常驻因子和牵绊继承。暴击率潜能直接加百分点，其他维度按倍率计算。">潜能</Term></div>
          {data.axes.map((axis) => {
            const value = axisDeltas[axis.id];
            const directValue = current.dimensionOverrides?.[axis.id];
            return (
              <div key={axis.id} className={`pet-six-row ${priorities.includes(axis.id) ? "on" : ""}`}>
                <span>
                  {attrIcon(axis.id) && <img className="attr-icon" src={attrIcon(axis.id)!} alt="" loading="lazy" />}
                  {axis.name}
                </span>
                {directAxes ? (
                  <input
                    className="pet-six-input"
                    type="number"
                    min={0}
                    step="any"
                    aria-label={`${axis.name}数值`}
                    value={directValue !== undefined ? String(directValue) : String(Math.round((panel.total[axis.id] ?? 0) * 100) / 100)}
                    onChange={(event) => {
                      if (!current || !data || !profile) return;
                      const raw = event.target.value;
                      const overrides = { ...(current.dimensionOverrides ?? {}) };
                      if (raw === "") {
                        delete overrides[axis.id];
                        onBuild({ ...current, dimensionOverrides: Object.keys(overrides).length ? overrides : undefined });
                        return;
                      }
                      const next = Number(raw);
                      if (!Number.isFinite(next) || next < 0) return;
                      overrides[axis.id] = next;
                      // 数值低于当前潜能下限时，潜能同步到该数值对应的最高档位。
                      const rank = matchPetPotentialRank(data, profile, current, axis.id, next, bond?.pet);
                      onBuild({
                        ...current,
                        potentials: { ...current.potentials, [axis.id]: rank },
                        dimensionOverrides: Object.keys(overrides).length ? overrides : undefined,
                      });
                    }}
                  />
                ) : (
                  <b className="pet-six-value" role="note" onClick={(event) => showHint("所选因子给这一维加了多少", event.currentTarget)}>
                    {value === 0 ? "—" : `${value > 0 ? "+" : ""}${fmtAxisValue(axis.id, value)}`}
                  </b>
                )}
                <PotentialSelect label={`${axis.name}潜能等级`}
                  value={String(current.potentials[axis.id] ?? DEFAULT_POTENTIAL_RANK)}
                  onChange={rank => {
                    const nextRank = Number(rank);
                    if (!Number.isFinite(nextRank) || !current) return;
                    if (!directAxes || !data || !profile) {
                      onBuild({ ...current, potentials: { ...current.potentials, [axis.id]: nextRank } });
                      return;
                    }
                    const oldRank = current.potentials[axis.id] ?? DEFAULT_POTENTIAL_RANK;
                    if (nextRank === oldRank) return;
                    const overrides = { ...(current.dimensionOverrides ?? {}) };
                    const shown = overrides[axis.id];
                    if (shown !== undefined) {
                      // 已有手填数值时，按档位下限之差平移，保留手动调整量且让数值随潜能变化。
                      const oldTotal = axisDisplayAt(axis.id, oldRank);
                      const nextTotal = axisDisplayAt(axis.id, nextRank);
                      overrides[axis.id] = Math.max(nextTotal, Math.round((shown + nextTotal - oldTotal) * 100) / 100);
                    }
                    onBuild({
                      ...current,
                      potentials: { ...current.potentials, [axis.id]: nextRank },
                      dimensionOverrides: Object.keys(overrides).length ? overrides : undefined,
                    });
                  }} />
              </div>
            );
          })}
        </div>
      </div>

      <div className="pet-factor-slots" aria-label="因子槽">
        {slots.map((slot) => (
          <FactorSelect
            key={slot.key}
            title={slot.title}
            value={slot.value}
            factors={slot.factors}
            canSelect={f => !selected.some(x => x.id !== slot.value && factorSlotKey(x) === factorSlotKey(f))}
            onChange={(id) => applySlot(slot.key, id)}
            placeholder={slot.key === "innate" ? "先天因子" : slot.key === "shiny" ? "闪光因子" : "选择因子"}
          />
        ))}
      </div>

      {/* 常开，不再折叠：只列固有特性、特技与所选因子给的增益。 */}
      <CombatList title="固有特性、特技与因子">
          {profile.traits.map(t => {
            const heal = directAxes ? undefined : passiveHeal(t.id, panel, selected, recipients, report?.facts, report?.elapsed);
            const after = openingParts && petAfterHit(t.id, openingParts, battle?.breakable);
            const status = heal && !buffs.some(b => b.id === t.id) ? (heal.count ? '理论治疗' : '条件治疗') : traitStatus(t);
            return <CombatItem
              key={t.id}
              title={t.title}
              kind="固有特性"
              text={t.body + passiveHealText(heal) + (after ? `\n${after.text}` : '')}
              tags={<>
                <span
                  className={`combat-label ${status === '对主控生效' ? 'ok' : status.includes('未计入') ? 'warn' : ''}`}
                  onClick={directAxes ? undefined : (event) => showHint(unmetCondition(t.body, petLayers)?.reason ?? status, event.currentTarget)}
                >{status}</span>
              </>}
            />;
          })}
          {petTechniques(pet, current.level).map(s => (
            <CombatItem
              key={s.id}
              title={directAxes ? technique?.damage[0]?.name ?? '未匹配特技' : s.title}
              kind="特技"
              text={(directAxes ? technique?.description ?? '当前缺少可核对的技能归属，未计入排轴。' : (petSkillText(s) + petFactsText(report?.facts) + petStateText(s, battle?.breakable, report?.facts) + attackDownText(s, panel.total) + conditionalTechniqueText(s, panel.total['1'], report?.facts) + petReportText(report)))
                + petRecoveryText(s.id, panel.total, selected, report?.facts, s.descriptions[0].length)}
              tags={<>
                {buffs.some(b => b.id === s.id) && <span className="combat-label ok">对主控生效</span>}
                {directAxes ? (techniqueCooldownMs ? <span className="combat-label">冷却 {techniqueCooldownMs / 1000} 秒</span> : null)
                  : s.cooldown && s.cooldown > 0 ? <span className="combat-label">冷却 {adjustedTechniqueMs(s.cooldown * 1000, techniqueEfficiency) / 1000} 秒</span> : null}
                {!directAxes && /本奇波每有/.test(petSkillText(s)) && !petSkillEffects.has(s.id) && <span className="combat-label">六维缩放待核，未计入</span>}
                {!directAxes && profile.marks.filter(m => m.skillId === s.id && m.levels.includes(technique?.level ?? s.descriptions[0]?.length ?? 0)).map((m, i) => (
                  <span key={`${m.element}:${i}`} className="mark-chip" onClick={(event) => showHint(`${m.action}${m.element}印记 ×${m.count}`, event.currentTarget)}>
                    {MARK_ICON[m.element] && <img className="mark-icon" src={MARK_ICON[m.element]} alt="" />}
                    {m.action}{m.element}印记 <b>×{m.count}</b>
                  </span>
                ))}
              </>}
            />
          ))}
          {selected.map(f => {
            const stack = directAxes ? undefined : f.id === '536027' ? staggerStacks(report?.hits ?? techniqueHits(petTechniques(pet)[0])) : estimateLayers(f.description, petLayers);
            return <CombatItem
              key={f.id}
              title={f.name}
              kind="因子"
              text={directAxes ? f.description : f.description + passiveHealText(passiveHeal(f.id, panel, selected, recipients, report?.facts, report?.elapsed))}
              tags={<>
                {buffs.some(b => b.id === f.id) && <span className="combat-label ok">对主控生效</span>}
                {stack && stack.max > 1 && (
                  <span className="combat-label ok" onClick={(event) => showHint(stack.reason, event.currentTarget)}>
                    {f.id === '536027' ? '特技结束时预计' : '生效'} {stack.layers} 层
                  </span>
                )}
              </>}
            />;
          })}
      </CombatList>
    </>}
    {pet && !data && <p className="muted">奇波培养资料暂不可用。</p>}
  </div>;
}
