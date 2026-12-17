import { useState } from 'react';
import { AVAL_LABEL, petImage, SIZE_NAME } from '../logic';
import { mountCount, mountGroups, type MountGroup, type MountRow } from '../logic/mounts';
import { Button } from '../ui/Button';
import { Card, CardHead } from '../ui/Card';
import Term from './Term';

function speedDisplay(row: MountRow, speed: MountRow['speeds'][number] = row) {
  const { mode, min, max } = speed;
  if (mode === '游泳' && row.id === '500295') return {
    upper: '约 1000', range: `约 ${min}–1000`, hint: '速度推算',
    note: '图鉴参考上界为 1000，按游泳倍率推算为 1001，取整规则待确认。',
  };
  if (mode === '游泳' && row.id === '500263') return {
    upper: `约 ${max}`, range: `约 ${min}–${max}`, hint: '速度推算',
    note: '图鉴只标陆行。按水中移动配置和 120% 游泳倍率推算，游泳上界为 924。',
  };
  if (row.id === '500358' || row.id === '500820') return {
    upper: max, range: `${min}–${max}`, hint: '类型待确认',
    note: '图鉴标为飞行，移动配置为陆行。暂列在陆行组，能否自由飞行待确认。',
  };
  return { upper: max, range: row.fixed ? `固定 ${max}` : `${min}–${max}` };
}

function MountEntry({ row }: { row: MountRow }) {
  const { pet, cm, fixed, mode, speeds, skill, description, obtain } = row;
  const other = speeds.find(s => s.mode !== mode);
  const source = fixed ? '特殊' : obtain ? '进化' : AVAL_LABEL[pet.avail];
  const { upper, range, hint, note } = speedDisplay(row);
  const info = [
    `${pet.name} · ${mode} ${range}`,
    `图鉴身高 ${cm} cm · 家园体型：${SIZE_NAME[pet.sizeType]}`,
    obtain ?? `${source} · ${pet.maps}`,
    other && `也可${other.mode}：${speedDisplay(row, other).range}`,
    mode === '滑翔伞' && '滑翔伞列出面板速度，实际滑翔还受耐力和操作影响。',
    note,
  ].filter(Boolean).join('\n');
  return (
    <div className="pet-row">
      <img src={petImage(pet.id)} alt="" loading="lazy" />
      <div className="pet-info">
        <div className="pet-name">
          <Term tip={info}>{pet.name}</Term>
          <span className={`badge ${fixed ? 'mount-special' : `av${pet.avail}`}`}>{source}</span>
        </div>
        <div className="pet-sub">
          <b>{cm} cm</b>{other && ` · 兼${other.mode}`}
          {note && <> · <Term tip={note}>{hint}</Term></>}
        </div>
        <div className="chips">
          <Term tip={`骑乘技能 · ${skill}\n${description}`}><span className="chip k-double">{skill}</span></Term>
        </div>
      </div>
      <div className="pet-value">
        <div className="pv-num">{upper}</div>
        <div className="pv-unit">{fixed ? '固定速度' : range}</div>
      </div>
    </div>
  );
}

function MountCard({ group }: { group: MountGroup }) {
  const [expanded, setExpanded] = useState(false);
  const { mode, size, rows, leaders } = group;
  const label = `${mode} · ${size.name}`;
  return (
    <Card aria-label={label}>
      <CardHead>
        <h3>{label}</h3>
        <span className="card-where">
          {leaders.length < rows.length ? (
            <Button className="card-where-item" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? '收起' : `查看全部 ${rows.length} 只`}
            </Button>
          ) : `${rows.length} 只`}
        </span>
      </CardHead>
      <div className="card-rule">身高 {size.range} · {mode === '滑翔伞' ? '面板参考速度' : '基础速度上界'}</div>
      {(expanded ? rows : leaders).map(row => <MountEntry key={row.id} row={row} />)}
    </Card>
  );
}

export default function MountSpeedTable() {
  return (
    <section className="section mount-speeds" aria-labelledby="mount-heading">
      <h2 id="mount-heading">奇波坐骑毕业速度表<span className="h2-hint">{mountCount} 只坐骑 · 各组前三，保留并列</span></h2>
      <p className="lede">
        按骑乘方式和<b>图鉴身高</b>分组，尺寸仅供判断视野遮挡，与家园体型不同。右侧为<b>饱食充足时的速度上界</b>和区间，不含冲刺及技能加速。
        点名称看获取方式，点技能看效果。
      </p>
      <div className="grid mount-grid">
        {mountGroups.map(group => <MountCard key={`${group.mode}-${group.size.name}`} group={group} />)}
      </div>
    </section>
  );
}
