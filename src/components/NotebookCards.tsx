import type { ReactNode } from 'react';
import Combobox from './Combobox';
import FactorSelect from './FactorSelect';
import PetCompareHexagon from './PetCompareHexagon';
import TrackedCardFrame, { type TrackedStatus } from './TrackedCard';
import eggs from '../data/pity-eggs.json';
import { TALENT_BY_ID, petImage, talents } from '../logic';
import { PROFESSION_NAMES, SLOT_NAMES, type HeroSkillsMap, type LoadoutData } from '../logic/loadout';
import { factorFamily, factorIndex, mutableFactors, type FactorDef, type PetBuildData } from '../logic/petBuild';
import type { SoulessenceData } from '../logic/soulessence';
import type { PetSkillsMap } from '../logic/team';
import { blankHeroGoal, blankPetGoal, changeNote, numericGap, removeNote, type HeroGoal, type Note, type PetGoal } from '../notebook';

export interface NotebookData {
  loadout: LoadoutData;
  heroes: HeroSkillsMap;
  pets: PetSkillsMap;
  cultivation: PetBuildData;
  souls: SoulessenceData;
}

const GRADES = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'] as const;
const gradeRank = (grade: string) => GRADES.indexOf(grade as typeof GRADES[number]);

function NoteCard({ id, title, status, children }: { id: string; title: string; status: TrackedStatus; children: ReactNode }) {
  return <TrackedCardFrame title={title} status={status} onRemove={() => removeNote(id)} className="notebook-card">
    {children}
  </TrackedCardFrame>;
}

function Numeric({ label, value, onChange, max, min = 0, step = 1 }: { label: string; value: string; onChange: (v: string) => void; min?: number; max?: number; step?: number }) {
  return <input aria-label={label} type="number" min={min} max={max} step={step} value={value} placeholder="—"
    onChange={e => onChange(e.target.value)}
    onBlur={e => {
      if (e.target.value === '') return;
      const n = Number(e.target.value);
      if (!Number.isFinite(n)) return onChange('');
      onChange(String(Math.min(max ?? Infinity, Math.max(min, step === 1 ? Math.trunc(n) : n))));
    }} />;
}

function Compare({ title, children }: { title: string; children: ReactNode }) {
  return <div className="note-compare" aria-label={title}>
    <div className="note-compare-row note-compare-head"><span>{title}</span><span>当前</span><span>目标</span></div>{children}
  </div>;
}
function CompareRow({ label, current, target }: { label: string; current: ReactNode; target: ReactNode }) {
  return <div className="note-compare-row"><span>{label}</span>{current}{target}</div>;
}
const phases = ['current', 'target'] as const;
const phaseLabel = { current: '当前', target: '目标' };

function Gap({ rows, hasTarget }: { rows: (string | null)[]; hasTarget: boolean }) {
  const gaps = rows.filter((x): x is string => !!x);
  return <div className={`t-gap${hasTarget && !gaps.length ? ' ok' : ''}`}>
    {!hasTarget ? <span className="muted">填写目标后显示差距。</span> : gaps.length ? `距目标：${gaps.join('；')}` : '✓ 已达到已填写的目标'}
  </div>;
}

/**
 * 奇波目标与当前的差距。卡片状态和顶部「已毕业奇波」统计共用这一份判断，
 * 保证两边对「已达成」的口径一致。
 */
export function petGoalGaps(
  note: Extract<Note, { kind: 'pet' }>,
  { cultivation, pets }: NotebookData
) {
  const index = factorIndex(cultivation);
  const gradesOf = (goal: PetGoal) => goal.grades ?? {};
  const gradeGaps = cultivation.axes.flatMap(a => {
    const current = gradesOf(note.current)[a.id] ?? '';
    const target = gradesOf(note.target)[a.id] ?? '';
    if (!target) return [];
    if (!current) return [`${a.name}评级待填写（目标 ${target}）`];
    return gradeRank(target) > gradeRank(current) ? [`${a.name}评级差 ${gradeRank(target) - gradeRank(current)} 档`] : [];
  });
  const rows = [
    numericGap('等级', note.current.level, note.target.level),
    ...(note.target.shiny && note.target.shiny !== note.current.shiny ? [note.target.shiny === 'yes' ? '需要闪光个体' : '需确认非闪光'] : []),
    ...gradeGaps,
    ...cultivation.axes.flatMap(a => [numericGap(a.name, note.current.stats[a.id] ?? '', note.target.stats[a.id] ?? ''), numericGap(`${a.name}潜能`, note.current.potentials[a.id] ?? '', note.target.potentials[a.id] ?? '')]),
    ...note.target.factors.flatMap((id, i) => id && !note.current.factors.includes(id) ? [`缺因子 ${index.get(id)?.name ?? `#${i + 1}`}`] : []),
    ...(note.target.work ? [
      numericGap('家园资质', note.current.work?.score ?? '', note.target.work.score),
      note.target.work.talent && note.current.work?.talent !== note.target.work.talent ? `缺天赋 ${TALENT_BY_ID.get(note.target.work.talent)?.name ?? note.target.work.talent}` : numericGap('家园天赋等级', note.current.work?.level ?? '', note.target.work.level),
    ] : []),
  ];
  const hasTarget = !!(note.target.level || note.target.shiny || cultivation.axes.some(({ id }) => gradesOf(note.target)[id] || note.target.stats[id] || note.target.potentials[id]) || note.target.factors.some(Boolean) || note.target.work?.score || note.target.work?.talent || note.target.work?.level);
  return { gaps: rows.filter((x): x is string => !!x), hasTarget: !!pets[note.petId] && hasTarget };
}

const HERO_SKILL_KINDS = /^(普攻|星鸣技|星决技|星携技|天赋技)$/;

export function heroGoalSkills(heroId: string, data: Pick<NotebookData, 'heroes'>) {
  return data.heroes[heroId]?.skills.filter(s => HERO_SKILL_KINDS.test(s.kind) && !/^被动技能\d+$/.test(s.title)) ?? [];
}

/** 角色目标与当前的差距；与「已毕业角色」统计共用。 */
export function heroGoalGaps(
  note: Extract<Note, { kind: 'hero' }>,
  data: NotebookData
) {
  const { loadout, souls } = data;
  const skills = heroGoalSkills(note.heroId, data);
  const gearGap = note.target.equipment.flatMap((goal, i) => {
    if (!goal) return [];
    const current = note.current.equipment[i];
    const name = loadout.equipment.find(x => x.id === goal.id)?.name ?? SLOT_NAMES[i + 1];
    return current?.id === goal.id ? [numericGap(`${name}强化`, String(current.level), String(goal.level)), numericGap(`${name}升星`, String(current.star), String(goal.star)), numericGap(`${name}品阶`, String(current.quality), String(goal.quality))] : [`缺装备 ${name}`];
  });
  const soul = note.target.soul;
  const soulName = soul ? souls.items[soul.id]?.name ?? '灵子' : '';
  const currSoul = note.current.soul;
  const rows = [
    numericGap('角色等级', note.current.level, note.target.level),
    numericGap('定弦', note.current.grade, note.target.grade),
    ...Object.entries(note.target.skills).map(([id, level]) => numericGap(skills.find(s => s.id === id)?.kind ?? `技能 ${id}`, note.current.skills[id] ?? '', level)),
    ...gearGap,
    ...(soul ? currSoul?.id === soul.id ? [numericGap(`${soulName}等级`, String(currSoul.level), String(soul.level)), numericGap(`${soulName}升星`, String(currSoul.star), String(soul.star))] : [`缺灵子 ${soulName}`] : []),
  ];
  const hasTarget = !!(note.target.level || note.target.grade || Object.values(note.target.skills).some(Boolean) || soul || note.target.equipment.some(Boolean));
  return { gaps: rows.filter((x): x is string => !!x), hasTarget: loadout.heroes.some(h => h.id === note.heroId) && hasTarget };
}

export const pityEggs = eggs;

export function EggNote({ note }: { note: Extract<Note, { kind: 'egg' }> }) {
  const egg = eggs.find(e => e.id === note.eggId);
  // 第 6 次必定出，所以记录到 5 次就已经是保底状态。
  const cap = egg ? Math.max(0, egg.limit - 1) : 0;
  const atPity = !!egg && note.attempts >= cap;
  const setAttempts = (attempts: number) => changeNote({ ...note, attempts: Math.max(0, Math.min(cap, Math.trunc(attempts) || 0)) });
  return <NoteCard id={note.id} title="孵蛋记录" status={{ label: !egg ? '未选择' : atPity ? '已保底' : '未保底', ok: atPity, idle: !egg }}>
    <Combobox ariaLabel="保底蛋" value={note.eggId} placeholder="选择保底蛋" emptyLabel="未选择" options={eggs.map(e => ({ value: e.id, label: e.name, hint: e.target, icon: petImage(e.petId) }))}
      onChange={eggId => changeNote({ ...note, eggId, attempts: 0 })} />
    {egg && <>
      <p className="t-target">目标 <b>{egg.target}</b> · 第 {egg.limit} 次必出</p>
      <div className="note-egg-controls">
        <label>已孵<input type="number" min={0} max={cap} value={note.attempts} onChange={e => setAttempts(Number(e.target.value))} /></label>
        <button type="button" onClick={() => setAttempts(note.attempts + 1)} disabled={note.attempts >= cap}>＋1 次</button>
        <button type="button" className="note-egg-reset" onClick={() => setAttempts(0)} disabled={!note.attempts}>重置</button>
      </div>
      <p className={`t-gap${atPity ? ' ok' : ''}`}>
        {atPity ? `已到保底：第 ${egg.limit} 次必定孵出${egg.target}` : `已记录 ${note.attempts} / ${cap} 次；再 ${cap - note.attempts} 次进入保底（第 ${egg.limit} 次必出）`}
      </p>
    </>}
  </NoteCard>;
}

export function PetNote({ note, data }: { note: Extract<Note, { kind: 'pet' }>; data: NotebookData }) {
  const { cultivation, pets } = data;
  const profile = cultivation.pets[note.petId];
  const index = factorIndex(cultivation);
  const learned = profile ? mutableFactors(cultivation, profile) : [];
  const innate = profile?.innate.flatMap(id => index.get(id) ?? []) ?? [];
  const special = cultivation.factors.filter(f => f.rarity === 6);
  const poolFor = (goal: PetGoal, i: number): FactorDef[] => i === 0 ? innate : i === 1 && goal.shiny === 'yes' ? special : learned;
  const patch = (phase: typeof phases[number], next: Partial<PetGoal>) => changeNote({ ...note, [phase]: { ...note[phase], ...next } });
  const gradesOf = (goal: PetGoal) => goal.grades ?? {};
  const { gaps: changes, hasTarget } = petGoalGaps(note, data);
  const status: TrackedStatus = { label: hasTarget ? (changes.length ? '未达成' : '已达成') : '未设定', ok: hasTarget && !changes.length, idle: !hasTarget };
  const values = (goal: PetGoal) => Object.fromEntries(Object.entries(goal.stats).filter(([, v]) => v !== '').map(([id, v]) => [id, Number(v)]));
  const gradeSelect = (phase: typeof phases[number], id: string, label: string) => <Combobox ariaLabel={label} value={gradesOf(note[phase])[id] ?? ''} emptyLabel="未选择"
    options={GRADES.map(g => ({ value: g, label: g }))}
    onChange={v => patch(phase, { grades: { ...gradesOf(note[phase]), [id]: v } })} />;
  return <NoteCard id={note.id} title="奇波培养目标" status={status}>
    <Combobox ariaLabel="目标奇波" value={note.petId} placeholder="选择奇波" emptyLabel="未选择" options={Object.entries(pets).map(([id, p]) => ({ value: id, label: p.name, hint: p.element, icon: petImage(id) }))}
      onChange={petId => changeNote({ ...note, petId, current: blankPetGoal(), target: blankPetGoal() })} />
    {note.petId && <>
      <Compare title="个体">
        <CompareRow label="等级" current={<Numeric label="当前奇波等级" min={1} max={profile?.maxLevel ?? 100} value={note.current.level} onChange={level => patch('current', { level })} />} target={<Numeric label="目标奇波等级" min={1} max={profile?.maxLevel ?? 100} value={note.target.level} onChange={level => patch('target', { level })} />} />
        <CompareRow label="闪光" {...Object.fromEntries(phases.map(phase => [phase, <Combobox key={phase} ariaLabel={`${phaseLabel[phase]}闪光状态`} value={note[phase].shiny} placeholder="未选择" emptyLabel="未选择" options={[{ value: 'yes', label: '闪光' }, { value: 'no', label: '非闪光' }]} onChange={v => {
          const shiny = v === 'yes' || v === 'no' ? v : '';
          const factors = [...note[phase].factors];
          if ((shiny === 'yes') !== (note[phase].shiny === 'yes')) {
            if (shiny === 'yes') factors.splice(1, 0, '');
            else factors.splice(1, 1);
            if (factors.length < 8) factors.push('');
          }
          patch(phase, { shiny, factors: factors.slice(0, 8) });
        }} />])) as { current: ReactNode; target: ReactNode }} />
      </Compare>
      <div className="note-six">
        <PetCompareHexagon axes={cultivation.axes} current={values(note.current)} target={values(note.target)} />
        <div className="note-grades" aria-label="六维评级">
          <div className="note-grade-head"><span>维度</span><span>当前评级</span><span>目标评级</span></div>
          {cultivation.axes.map(a => <div className="note-grade-row" key={a.id}>
            <span>{a.name}</span>
            {gradeSelect('current', a.id, `当前${a.name}评级`)}
            {gradeSelect('target', a.id, `目标${a.name}评级`)}
          </div>)}
        </div>
      </div>
      <p className="muted note-grade-hint">评级是游戏内潜能训练的 F–SSS 档位，面板数值本身无法反推出评级。</p>
      <Compare title="六维数值">
        {cultivation.axes.map(({ id, name }) => <CompareRow key={id} label={name}
          current={<Numeric label={`当前${name}`} value={note.current.stats[id] ?? ''} step={id === '7' ? .01 : 1} onChange={v => patch('current', { stats: { ...note.current.stats, [id]: v } })} />}
          target={<Numeric label={`目标${name}`} value={note.target.stats[id] ?? ''} step={id === '7' ? .01 : 1} onChange={v => patch('target', { stats: { ...note.target.stats, [id]: v } })} />} />)}
      </Compare>
      <details><summary>潜能（1–9）</summary><Compare title="维度">{cultivation.axes.map(({ id, name }) => <CompareRow key={id} label={name}
        current={<Numeric label={`当前${name}潜能`} min={1} max={9} value={note.current.potentials[id] ?? ''} onChange={v => patch('current', { potentials: { ...note.current.potentials, [id]: v } })} />}
        target={<Numeric label={`目标${name}潜能`} min={1} max={9} value={note.target.potentials[id] ?? ''} onChange={v => patch('target', { potentials: { ...note.target.potentials, [id]: v } })} />} />)}</Compare></details>
      <details><summary>8 个因子 · 当前 / 目标</summary><Compare title="因子槽">{Array.from({ length: 8 }, (_, i) => {
        const control = (phase: typeof phases[number]) => {
          const goal = note[phase];
          return <FactorSelect value={goal.factors[i]} factors={poolFor(goal, i)} placeholder={i === 0 ? '先天' : i === 1 && goal.shiny === 'yes' ? '闪光' : '后天'} title={`${phaseLabel[phase]}因子 ${i + 1}`}
            canSelect={f => !goal.factors.some((id, j) => {
              if (i === j) return false;
              const other = index.get(id);
              return !!other && factorFamily(other) === factorFamily(f);
            })} onChange={v => patch(phase, { factors: goal.factors.map((id, j) => j === i ? v : id) })} />;
        };
        return <CompareRow key={i} label={`槽 ${i + 1}`} current={control('current')} target={control('target')} />;
      })}</Compare></details>
      {note.target.work && <Compare title="家园目标">
        {(['score', 'talent', 'level'] as const).map((key, i) => {
          const label = ['资质', '天赋', '天赋等级'][i];
          const update = (v: string) => patch('current', { work: { score: '', talent: '', level: '', ...note.current.work, [key]: v } });
          return <CompareRow key={key} label={label} current={key === 'talent' ? <Combobox ariaLabel="当前家园天赋" value={note.current.work?.talent ?? ''} options={talents.map(t => ({ value: t.id, label: t.name }))} emptyLabel="未选择" onChange={update} /> : <Numeric label={`当前家园${label}`} value={note.current.work?.[key] ?? ''} onChange={update} max={key === 'level' ? 3 : undefined} />} target={<span>{key === 'talent' ? TALENT_BY_ID.get(note.target.work!.talent)?.name ?? '—' : note.target.work![key] || '—'}</span>} />;
        })}
      </Compare>}
      <Gap rows={changes} hasTarget={hasTarget} />
    </>}
  </NoteCard>;
}

export function HeroNote({ note, data }: { note: Extract<Note, { kind: 'hero' }>; data: NotebookData }) {
  const { heroes, loadout, souls } = data;
  const hero = loadout.heroes.find(h => h.id === note.heroId);
  const soul = note.target.soul;
  const skills = heroGoalSkills(note.heroId, data);
  const patch = (phase: typeof phases[number], next: Partial<HeroGoal>) => changeNote({ ...note, [phase]: { ...note[phase], ...next } });
  const { gaps, hasTarget } = heroGoalGaps(note, data);
  const status: TrackedStatus = { label: hasTarget ? (gaps.length ? '未达成' : '已达成') : '未设定', ok: hasTarget && !gaps.length, idle: !hasTarget };
  const levelControl = (phase: typeof phases[number], key: 'level' | 'grade', label: string, min: number, max: number) => <Numeric label={`${phaseLabel[phase]}${label}`} min={min} max={max} value={note[phase][key]} onChange={v => patch(phase, { [key]: v })} />;
  return <NoteCard id={note.id} title="角色培养目标" status={status}>
    <Combobox ariaLabel="目标角色" value={note.heroId} placeholder="选择角色" emptyLabel="未选择" options={loadout.heroes.map(h => ({ value: h.id, label: h.name, icon: heroes[h.id]?.avatar, hint: PROFESSION_NAMES[h.profession] }))}
      onChange={heroId => changeNote({ ...note, heroId, current: blankHeroGoal(), target: blankHeroGoal() })} />
    {hero && <>
      <Compare title="角色培养">
        <CompareRow label="等级" current={levelControl('current', 'level', '角色等级', 1, hero.base.length)} target={levelControl('target', 'level', '角色等级', 1, hero.base.length)} />
        <CompareRow label="定弦" current={levelControl('current', 'grade', '定弦', 0, hero.grades.length)} target={levelControl('target', 'grade', '定弦', 0, hero.grades.length)} />
        {skills.map(s => {
          const control = (phase: typeof phases[number]) => <Combobox ariaLabel={`${phaseLabel[phase]}${s.kind}`} value={note[phase].skills[s.id] ?? ''} options={s.levels.map(l => ({ value: String(l.level), label: `Lv${l.level}`, icon: s.icon }))}
            emptyLabel="未选择" onChange={v => patch(phase, { skills: { ...note[phase].skills, [s.id]: v } })} />;
          return <CompareRow key={s.id} label={s.kind} current={control('current')} target={control('target')} />;
        })}
      </Compare>
      <details open={!!soul || note.target.equipment.some(Boolean) || undefined}><summary>灵子与装备 · 当前 / 目标</summary><Compare title="配置">
        {Array.from({ length: 6 }, (_, slot) => {
          const control = (phase: typeof phases[number]) => {
            const goal = note[phase];
            const eq = goal.equipment[slot - 1];
            const selected = slot === 0 ? goal.soul : eq;
            const item = slot === 0 ? (selected ? souls.items[selected.id] : undefined) : loadout.equipment.find(e => e.id === selected?.id);
            const updateEquip = (next: Partial<NonNullable<typeof eq>>) => patch(phase, {
              equipment: goal.equipment.map((e, i) => i === slot - 1 && eq ? { ...eq, ...next } : e),
            });
            const updateSoul = (next: Partial<NonNullable<typeof goal.soul>>) => patch(phase, {
              soul: goal.soul ? { ...goal.soul, ...next } : null,
            });
            const label = `${phaseLabel[phase]}${slot ? SLOT_NAMES[slot] : '灵子'}`;
            return <div className="note-gear">
              <Combobox ariaLabel={label} value={selected?.id ?? ''} emptyLabel="未选择" options={slot === 0 ? Object.entries(souls.items)
                .filter(([, s]) => !s.profession || s.profession === '全职业通用' || s.profession === PROFESSION_NAMES[hero.profession])
                .map(([value, s]) => ({ value, label: s.name, icon: s.icon })) : loadout.equipment.filter(e => e.slot === slot).map(e => ({ value: e.id, label: e.name, icon: e.icon }))}
                onChange={id => {
                  if (slot === 0) patch(phase, { soul: id ? { id, level: 1, star: 1 } : null });
                  else patch(phase, { equipment: goal.equipment.map((e, i) => i === slot - 1 ? (id ? { id, level: 0, star: 0, quality: 1 } : null) : e) });
                }} />
              {selected && item && <div className="note-gear-nums">
                <label>{slot ? '强化' : '等级'}<Numeric label={`${label}等级`} min={slot ? 0 : 1} max={item.maxLevel} value={String(selected.level)} onChange={v => slot === 0 ? updateSoul({ level: Number(v || 1) }) : updateEquip({ level: Number(v || 0) })} /></label>
                <label>升星<Numeric label={`${label}升星`} min={slot ? 0 : 1} max={'maxStar' in item ? item.maxStar : souls.maxStar} value={String(selected.star)} onChange={v => slot === 0 ? updateSoul({ star: Number(v || 1) }) : updateEquip({ star: Number(v || 0) })} /></label>
                {eq && <label>品阶<Numeric label={`${label}品阶`} min={1} max={'quality' in item ? item.quality.length : undefined} value={String(eq.quality)} onChange={v => updateEquip({ quality: Number(v || 1) })} /></label>}
              </div>}
            </div>;
          };
          return <CompareRow key={slot} label={slot ? SLOT_NAMES[slot] : '灵子'} current={control('current')} target={control('target')} />;
        })}
      </Compare></details>
      <Gap rows={gaps} hasTarget={hasTarget} />
    </>}
  </NoteCard>;
}
