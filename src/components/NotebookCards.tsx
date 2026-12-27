import type { ReactNode } from 'react';
import Combobox from './Combobox';
import FactorSelect from './FactorSelect';
import PetCompareHexagon from './PetCompareHexagon';
import PotentialSelect from './PotentialSelect';
import Term from './Term';
import { mountById, mountCatalog, speedDisplay } from '../logic/mounts';
import TrackedCardFrame, { type CardDragHandle, type TrackedStatus } from './TrackedCard';
import eggs from '../data/pity-eggs.json';
import { petImage, talents, TALENT_BY_ID } from '../logic';
import { soulProfessionMatches } from '../logic/soulessence';
import { PROFESSION_NAMES, SLOT_NAMES } from '../logic/loadout';
import { factorSlotKey, factorIndex, mutableFactors, shinyFactors, type FactorDef } from '../logic/petBuild';
import {
  blankHeroGoal,
  blankPetGoal,
  changeNote,
  mountNote,
  removeNote,
  type HeroGoal,
  type MountGoal,
  type Note,
  type PetGoal,
} from '../notebook';
import {
  heroGoalGaps,
  heroGoalSkills,
  mountGoalGaps,
  petGoalGaps,
  type NotebookData,
} from '../logic/notebookGoals';

export type { NotebookData };

function NoteCard({ id, title, status, children, dragHandle }: { id: string; title: string; status: TrackedStatus; children: ReactNode; dragHandle?: CardDragHandle }) {
  return <TrackedCardFrame title={title} status={status} onRemove={() => removeNote(id)} className="notebook-card" dragHandle={dragHandle}>
    {children}
  </TrackedCardFrame>;
}

function Numeric({ label, value, onChange, max, min = 0, step = 1, clampOnChange = false }: { label: string; value: string; onChange: (v: string) => void; min?: number; max?: number; step?: number; clampOnChange?: boolean }) {
  const clamp = (raw: string) => {
    const n = Number(raw);
    return raw === '' || !Number.isFinite(n) ? '' : String(Math.min(max ?? Infinity, Math.max(min, step === 1 ? Math.trunc(n) : n)));
  };
  return <input aria-label={label} type="number" min={min} max={max} step={step} value={value} placeholder="—"
    onChange={e => onChange(clampOnChange ? clamp(e.target.value) : e.target.value)}
    onBlur={e => { if (e.target.value && !clampOnChange) onChange(clamp(e.target.value)); }} />;
}

function Compare({ title, children }: { title: string; children: ReactNode }) {
  return <div className="note-compare" aria-label={title}>
    <div className="note-compare-row note-compare-head"><span>{title}</span><span>当前</span><span>目标</span></div>{children}
  </div>;
}
function CompareRow({ label, current, target }: { label: ReactNode; current: ReactNode; target: ReactNode }) {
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

export const pityEggs = eggs;

export function EggNote({ note, dragHandle }: { note: Extract<Note, { kind: 'egg' }>; dragHandle?: CardDragHandle }) {
  const egg = eggs.find(e => e.id === note.eggId);
  // 第 6 次必定出，所以记录到 5 次就已经是保底状态。
  const cap = egg ? Math.max(0, egg.limit - 1) : 0;
  const atPity = !!egg && note.attempts >= cap;
  const setAttempts = (attempts: number) => changeNote({ ...note, attempts: Math.max(0, Math.min(cap, Math.trunc(attempts) || 0)) });
  return <NoteCard id={note.id} title="孵蛋记录" status={{ label: !egg ? '未选择' : atPity ? '已保底' : '未保底', ok: atPity, idle: !egg }} dragHandle={dragHandle}>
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

const mountOptions = mountCatalog.map(({ id, pet, speeds, fixed, skill }) => ({
  value: id, label: fixed ? `${pet.name}（特殊）` : pet.name, icon: petImage(id),
  hint: speeds.map(s => s.mode).join(' / '), keywords: skill,
}));

export function MountNote({ note, dragHandle }: { note: Extract<Note, { kind: 'mount' }>; dragHandle?: CardDragHandle }) {
  const mount = mountById.get(note.mountId);
  const { gaps, hasTarget } = mountGoalGaps(note);
  const status: TrackedStatus = { label: hasTarget ? (gaps.length ? '未达成' : '已达成') : '未设定', ok: hasTarget && !gaps.length, idle: !hasTarget };
  const patch = (phase: typeof phases[number], next: Partial<MountGoal>) => changeNote({ ...note, [phase]: { ...note[phase], ...next } });
  const number = (phase: typeof phases[number], key: 'level' | 'bond', label: string, max: number) =>
    <Numeric clampOnChange label={`${phaseLabel[phase]}坐骑${label}`} value={note[phase][key]} min={1} max={max} onChange={value => patch(phase, { [key]: value })} />;
  const shiny = (phase: typeof phases[number]) => <Combobox compact ariaLabel={`${phaseLabel[phase]}坐骑闪光状态`} value={note[phase].shiny}
    options={[{ value: 'yes', label: '闪光' }, { value: 'no', label: '非闪光' }]} emptyLabel={phase === 'target' ? '不限' : '未选择'}
    onChange={v => patch(phase, { shiny: v === 'yes' || v === 'no' ? v : '' })} />;
  return <NoteCard id={note.id} title="坐骑培养目标" status={status} dragHandle={dragHandle}>
    <Combobox ariaLabel="目标坐骑" value={note.mountId} options={mountOptions} placeholder="选择坐骑" emptyLabel="未选择"
      onChange={id => { if (id !== note.mountId) changeNote(mountNote(id, note.id)); }} />
    {mount && <div className="note-body">
      <p className="t-target">{mount.size.name} · {mount.cm} cm · <Term tip={`骑乘技能 · ${mount.skill}\n${mount.description}`}>{mount.skill}</Term>
        {mount.obtain && <> · <Term tip={mount.obtain}>{mount.fixed ? '获取方式' : '进化条件'}</Term></>}
      </p>
      {mount.fixed ? <div className="note-egg-controls">
        <span>{mount.speeds.map(s => `${s.mode} ${s.max}`).join(' · ')}（固定）</span>
        <button type="button" className={`pill-toggle${note.obtained ? ' on' : ''}`} aria-pressed={note.obtained} onClick={() => changeNote({ ...note, obtained: !note.obtained })}>
          {note.obtained ? '已获得' : '标记已获得'}
        </button>
      </div> : <Compare title="骑乘速度">
        {mount.speeds.map(speed => {
          const { mode, max } = speed;
          const { range, note: hint } = speedDisplay(mount, speed);
          const control = (phase: typeof phases[number]) => <Numeric clampOnChange label={`${phaseLabel[phase]}${mode}速度`} min={1} max={max}
            value={note[phase].speeds[mode] ?? ''} onChange={v => patch(phase, { speeds: { ...note[phase].speeds, [mode]: v } })} />;
          return <CompareRow key={mode} label={<>{mode}<small className="note-speed-range">{hint ? <Term tip={hint}>{range}</Term> : range}</small></>}
            current={control('current')} target={control('target')} />;
        })}
      </Compare>}
      <Compare title="个体">
        <CompareRow label="等级" current={number('current','level','等级',100)} target={number('target','level','等级',100)} />
        <CompareRow label="牵绊" current={number('current','bond','牵绊',10)} target={number('target','bond','牵绊',10)} />
        {!mount.fixed && <CompareRow label="闪光" current={shiny('current')} target={shiny('target')} />}
      </Compare>
      <Gap rows={gaps} hasTarget={hasTarget} />
    </div>}
  </NoteCard>;
}

export function PetNote({ note, data, dragHandle }: { note: Extract<Note, { kind: 'pet' }>; data: NotebookData; dragHandle?: CardDragHandle }) {
  const { cultivation, pets } = data;
  const profile = cultivation.pets[note.petId];
  const index = factorIndex(cultivation);
  const learned = profile ? mutableFactors(cultivation, profile) : [];
  const innate = profile?.innate.flatMap(id => index.get(id) ?? []) ?? [];
  const special = profile ? shinyFactors(cultivation, profile) : [];
  const poolFor = (goal: PetGoal, i: number): FactorDef[] => i === 0 ? innate : i === 1 && goal.shiny === 'yes' ? special : learned;
  const patch = (phase: typeof phases[number], next: Partial<PetGoal>) => changeNote({ ...note, [phase]: { ...note[phase], ...next } });
  const { gaps: changes, hasTarget } = petGoalGaps(note, data);
  const status: TrackedStatus = { label: hasTarget ? (changes.length ? '未达成' : '已达成') : '未设定', ok: hasTarget && !changes.length, idle: !hasTarget };
  const values = (goal: PetGoal) => Object.fromEntries(Object.entries(goal.stats).filter(([, v]) => v !== '').map(([id, v]) => [id, Number(v)]));
  return <NoteCard id={note.id} title="奇波培养目标" status={status} dragHandle={dragHandle}>
    <Combobox ariaLabel="目标奇波" value={note.petId} placeholder="选择奇波" emptyLabel="未选择" options={Object.entries(pets).map(([id, p]) => ({ value: id, label: p.name, hint: p.element, icon: petImage(id) }))}
      onChange={petId => changeNote({ ...note, petId, current: blankPetGoal(), target: blankPetGoal() })} />
    {note.petId && <>
      <Compare title="个体">
        <CompareRow label="等级" current={<Numeric label="当前奇波等级" min={1} max={profile?.maxLevel ?? 100} value={note.current.level} onChange={level => patch('current', { level })} />} target={<Numeric label="目标奇波等级" min={1} max={profile?.maxLevel ?? 100} value={note.target.level} onChange={level => patch('target', { level })} />} />
        <CompareRow label="闪光" {...Object.fromEntries(phases.map(phase => [phase, <Combobox key={phase} ariaLabel={`${phaseLabel[phase]}闪光状态`} value={note[phase].shiny} placeholder="未选择" emptyLabel="未选择" options={[...(special.length || note[phase].shiny === 'yes' ? [{ value: 'yes', label: '闪光' }] : []), { value: 'no', label: '非闪光' }]} onChange={v => {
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
      </div>
      <Compare title="六维数值">
        {cultivation.axes.map(({ id, name }) => <CompareRow key={id} label={name}
          current={<Numeric label={`当前${name}`} value={note.current.stats[id] ?? ''} step={id === '7' ? .01 : 1} onChange={v => patch('current', { stats: { ...note.current.stats, [id]: v } })} />}
          target={<Numeric label={`目标${name}`} value={note.target.stats[id] ?? ''} step={id === '7' ? .01 : 1} onChange={v => patch('target', { stats: { ...note.target.stats, [id]: v } })} />} />)}
      </Compare>
      <div className="note-block">
        <h4>潜能评级（F～SSS）</h4>
        <Compare title="维度">{cultivation.axes.map(({ id, name }) => <CompareRow key={id} label={name}
          current={<PotentialSelect clearable label={`当前${name}潜能`} value={note.current.potentials[id] ?? ''} onChange={v => patch('current', { potentials: { ...note.current.potentials, [id]: v } })} />}
          target={<PotentialSelect clearable label={`目标${name}潜能`} value={note.target.potentials[id] ?? ''} onChange={v => patch('target', { potentials: { ...note.target.potentials, [id]: v } })} />} />)}</Compare>
      </div>
      <div className="note-block">
        <h4>8 个因子 · 当前 / 目标</h4>
        <Compare title="因子槽">{Array.from({ length: 8 }, (_, i) => {
        const control = (phase: typeof phases[number]) => {
          const goal = note[phase];
          const value = goal.factors[i], choices = poolFor(goal, i);
          const placeholder = value && !choices.some(f => f.id === value) ? `${index.get(value)?.name ?? value}（待核）`
            : i === 0 ? '先天' : i === 1 && goal.shiny === 'yes' ? '闪光' : '后天';
          return <FactorSelect value={value} factors={choices} placeholder={placeholder} title={`${phaseLabel[phase]}因子 ${i + 1}`}
            canSelect={f => !goal.factors.some((id, j) => {
              if (i === j) return false;
              const other = index.get(id);
              return !!other && factorSlotKey(other) === factorSlotKey(f);
            })} onChange={v => patch(phase, { factors: goal.factors.map((id, j) => j === i ? v : id) })} />;
        };
        return <CompareRow key={i} label={`槽 ${i + 1}`} current={control('current')} target={control('target')} />;
      })}</Compare>
      </div>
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

export function HeroNote({ note, data, dragHandle }: { note: Extract<Note, { kind: 'hero' }>; data: NotebookData; dragHandle?: CardDragHandle }) {
  const { heroes, loadout, souls } = data;
  const hero = loadout.heroes.find(h => h.id === note.heroId);
  const skills = heroGoalSkills(note.heroId, data);
  const patch = (phase: typeof phases[number], next: Partial<HeroGoal>) => changeNote({ ...note, [phase]: { ...note[phase], ...next } });
  const { gaps, hasTarget } = heroGoalGaps(note, data);
  const status: TrackedStatus = { label: hasTarget ? (gaps.length ? '未达成' : '已达成') : '未设定', ok: hasTarget && !gaps.length, idle: !hasTarget };
  const levelControl = (phase: typeof phases[number], key: 'level' | 'grade', label: string, min: number, max: number) => <Numeric label={`${phaseLabel[phase]}${label}`} min={min} max={max} value={note[phase][key]} onChange={v => patch(phase, { [key]: v })} />;
  return <NoteCard id={note.id} title="角色培养目标" status={status} dragHandle={dragHandle}>
    <Combobox ariaLabel="目标角色" value={note.heroId} placeholder="选择角色" emptyLabel="未选择" options={loadout.heroes.map(h => ({ value: h.id, label: h.name, hero: true, icon: heroes[h.id]?.avatar, hint: PROFESSION_NAMES[h.profession] }))}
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
      <div className="note-block">
        <h4>灵子与装备 · 当前 / 目标</h4>
        <Compare title="配置">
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
                .map(([value, s]) => ({ value, label: s.name, icon: s.icon, hint: soulProfessionMatches(s, PROFESSION_NAMES[hero.profession]) ? `${s.rarity}星` : `${s.rarity}星 · 仅数值` })) : loadout.equipment.filter(e => e.slot === slot).map(e => ({ value: e.id, label: e.name, icon: e.icon }))}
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
        </Compare>
      </div>
      <Gap rows={gaps} hasTarget={hasTarget} />
    </>}
  </NoteCard>;
}
