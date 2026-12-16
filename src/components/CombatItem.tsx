import type { ReactNode } from 'react';
import Term from './Term';
import SkillText from './SkillText';

/** 名称与类别都能独立展开本条说明，不依赖全站词表或同名技能的满级文本。 */
export default function CombatItem({ title, kind, tags, text }: {
  title: string;
  kind?: string;
  tags?: ReactNode;
  text: string;
}) {
  const detail = <><b className="term-title">{title}{kind && ` · ${kind}`}</b><SkillText text={text} /></>;
  return (
    <div className="combat-item">
      <Term tip={text} content={detail}><b>{title}</b></Term>
      {kind && <Term tip={text} content={detail}><span className="combat-label">{kind}</span></Term>}
      {tags}
    </div>
  );
}
