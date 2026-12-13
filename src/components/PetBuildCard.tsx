import Combobox, { type ComboOption } from './Combobox';
import FactorSelect from './FactorSelect';
import PetHexagon from './PetHexagon';
import {
  computePetPanel, defaultPetBuild, DEFAULT_POTENTIAL_RANK, factorFamily, factorIndex, mutableFactors, selectedFactors,
  type FactorDef, type PetBuild, type PetBuildData,
} from '../logic/petBuild';
import { trainingAxes } from '../logic/petRecommend';
import { attrIcon, MARK_ICON } from '../logic/icons';
import { petSkillText } from '../logic/petBuild';
import { petExtraEffects, petSkillEffects } from '../logic/petEffects';
import { appliesTo, parseBuffText, TEAM_SCOPE, type BuffParseOptions, type PetSkillData, type TeamBuff } from '../logic/team';
import { parseTeamMods } from '../logic/teamSolve';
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
  buffs: TeamBuff[];
  delta: number | null;
  onPet: (id: string) => void;
  onBuild: (build: PetBuild) => void;
}

const fmtDelta = (id: string, value: number) =>
  id === "7"
    ? `${(value / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2, signDisplay: "exceptZero" })}%`
    : Math.round(value).toLocaleString("zh-CN", { signDisplay: "exceptZero" });

export default function PetBuildCard({ role, petId, pet, options, data, build, target, buffs, delta, onPet, onBuild }: Props) {
  const profile = petId ? data?.pets[petId] : undefined;
  const current = build ?? (profile ? defaultPetBuild(profile) : undefined);
  const index = data && factorIndex(data);
  const panel = data && profile && current && computePetPanel(data, profile, current);
  const priorities = pet && profile ? trainingAxes(pet, profile) : [];
  const selected = data && profile && current ? selectedFactors(data, profile, current) : [];
  /** 当前格可以换同家族的其他档，只排除别的格已经占用的家族。 */
  const canSelect = (f: FactorDef, currentId: string) => {
    const currentFamily = currentId && index?.get(currentId) ? factorFamily(index.get(currentId)!) : null;
    return !selected.some((x) => factorFamily(x) !== currentFamily && factorFamily(x) === factorFamily(f));
  };

  /** 先天 → 闪光（可选）→ 后天，补满 8 格；不额外加小标题。 */
  const slots = (() => {
    if (!data || !profile || !current || !index) return [];
    const innate = profile.innate.flatMap((id) => index.has(id) ? [index.get(id)!] : []);
    const shiny = data.factors.filter((f) => f.rarity === 6);
    const learned = mutableFactors(data, profile);
    const list: { key: string; title: string; factors: FactorDef[]; value: string }[] = [
      { key: "innate", title: "先天因子（只能选该物种自带的）", factors: innate, value: current.innate ?? "" },
    ];
    if (current.shiny) list.push({ key: "shiny", title: "闪光因子（个体特有，不能后天刷）", factors: shiny, value: current.shinyFactor ?? "" });
    for (let i = 0; i < 7 - Number(current.shiny); i++) {
      list.push({ key: `learned-${i}`, title: `后天因子 ${i + 1}`, factors: learned, value: current.learned[i] ?? "" });
    }
    return list;
  })();

  const traitStatus = (t: { id: string; title: string; body: string }) => {
    if (buffs.some(b => b.title === `固有特性 · ${t.title}`)) return '已计入';
    if (!TEAM_SCOPE.test(t.body)) return '自身效果';
    if (!appliesTo(t.body, target)) {
      if (/搭档/.test(t.body) && !/友方|队伍|全队|主控/.test(t.body)) return '只对搭档';
      return '其他元素限定';
    }
    if (petExtraEffects.has(t.id)) return '仅对特定元素';
    if (Object.keys(parseBuffText(t.body, target).attributes).length) return '已计入';
    const mods = parseTeamMods(t.body, target);
    if (Object.values(mods).some(v => typeof v === 'number' && v) || mods.overloadElement) return '已计入';
    if (/治疗|恢复[^。；\n]*生命/.test(t.body)) return '治疗未计入';
    if (/能量/.test(t.body)) return '能量未计入';
    if (/免疫|移除|控制|重整|复活/.test(t.body)) return '机制未计入';
    return '条件未计入';
  };

  const applySlot = (key: string, id: string) => {
    if (!current) return;
    if (key === "innate") return onBuild({ ...current, innate: id || null });
    if (key === "shiny") return onBuild({ ...current, shinyFactor: id || null });
    const i = Number(key.slice("learned-".length));
    const count = 7 - Number(current.shiny);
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
          aria-pressed={current.shiny}
          onClick={() => onBuild({ ...current, shiny: !current.shiny, shinyFactor: current.shiny ? null : current.shinyFactor })}
        >
          闪光个体
        </button>
        {profile.alternate && <span className="muted">有异色外观（与闪光独立）</span>}
      </div>
      <p className="pet-note"><b>优先培养：</b>{priorities.map((id) => data.axes.find((a) => a.id === id)?.name).join(" → ") || "未收录"}</p>

      <div className="pet-six">
        <div className="pet-six-chart">
          <PetHexagon axes={data.axes} deltas={Object.fromEntries(data.axes.map((a) => [a.id, (panel.total[a.id] ?? 0) - (panel.base[a.id] ?? 0)]))} />
        </div>
        <div className="pet-six-rows">
          <div className="pet-six-head"><span>维度</span><span>因子加成</span><span>潜能</span></div>
          {data.axes.map((axis) => {
            const value = (panel.total[axis.id] ?? 0) - (panel.base[axis.id] ?? 0);
            return (
              <div key={axis.id} className={`pet-six-row ${priorities.includes(axis.id) ? "on" : ""}`}>
                <span>
                  {attrIcon(axis.id) && <img className="attr-icon" src={attrIcon(axis.id)!} alt="" loading="lazy" />}
                  {axis.name}
                </span>
                <b>{value === 0 ? "—" : fmtDelta(axis.id, value)}</b>
                <label title="潜能 1–9：先抬高该维的基础值；百分比类因子按潜能后的基础换算">
                  <input
                    aria-label={`${axis.name}潜能等级`}
                    type="number" min={1} max={9}
                    value={current.potentials[axis.id] ?? DEFAULT_POTENTIAL_RANK}
                    onChange={(e) => onBuild({ ...current, potentials: { ...current.potentials, [axis.id]: Math.max(1, Math.min(9, Number(e.target.value) || 1)) } })}
                  />
                </label>
              </div>
            );
          })}
        </div>
      </div>
      <p className="pet-note muted">
        六维是奇波自身的面板属性。这里只显示所选因子给它加了多少，不展示奇波本体数值；潜能 1–9 抬高该维的基础值，百分比类因子按潜能后的基础换算。源脉满级加成已计入基础值，星临图志与牵绊未计；触发类因子不落在面板上。
      </p>

      <div className="pet-factor-slots" aria-label="因子槽">
        {slots.map((slot) => (
          <FactorSelect
            key={slot.key}
            title={slot.title}
            value={slot.value}
            factors={slot.factors}
            canSelect={(f) => canSelect(f, slot.value)}
            onChange={(id) => applySlot(slot.key, id)}
            placeholder={slot.key === "innate" ? "先天因子" : slot.key === "shiny" ? "闪光因子" : "选择因子"}
          />
        ))}
      </div>
      <p className="pet-note muted">同一家族只能留一档；闪光个体的特殊因子无法后天刷出，需手动填。点开任一格可看候选的完整效果。</p>

      <details className="pet-build-details">
        <summary>技能、印记与固有特性</summary>
        <div className="pet-combat-content">
          {buffs.length > 0 && <div className="pet-combat-tags">
            <b>可作用于主控</b>
            {buffs.map(b => <span key={b.title} className="combat-label">{b.title}</span>)}
          </div>}
          {profile.traits.map(t => {
            const status = traitStatus(t);
            return <div key={t.id} className="pet-combat-item">
              <header>
                <b>{t.title}</b>
                <span className="combat-label">固有特性</span>
                <span className={`combat-label ${status === '已计入' ? 'ok' : status.includes('未计入') ? 'warn' : ''}`}>{status}</span>
              </header>
              <p>{t.body}</p>
            </div>;
          })}
          {pet.skills.map(s => <div key={s.id} className="pet-combat-item">
            <header>
              <b>{s.title}</b>
              {s.category && <span className="combat-label">{s.category}</span>}
              {s.cooldown && s.cooldown > 0 ? <span className="combat-label">冷却 {s.cooldown} 秒</span> : null}
              {/本奇波每有/.test(petSkillText(s)) && !petSkillEffects.has(s.id) && <span className="combat-label">六维缩放待核，未计入</span>}
              {profile.marks.filter(m => m.skillId === s.id && m.levels.includes(s.descriptions[0]?.length ?? 0)).map((m, i) => (
                <span key={`${m.element}:${i}`} className="mark-chip">
                  {MARK_ICON[m.element] && <img className="mark-icon" src={MARK_ICON[m.element]} alt="" />}
                  {m.action}{m.element}印记 <b>×{m.count}</b>
                </span>
              ))}
            </header>
            <p>{petSkillText(s)}</p>
          </div>)}
          <a href={`https://promilia.wiki/pet/${petId}`} target="_blank" rel="noreferrer">Wiki 原始数据</a>
        </div>
      </details>
    </>}
    {pet && !data && <p className="muted">奇波培养资料暂不可用。</p>}
  </div>;
}
