import { gifts, partners } from '../data/gifts.json';
import { registerGlossary } from '../glossary';
import { heroGlossaryEntry } from '../logic/loadout';
import { Card, CardHead } from '../ui/Card';
import '../styles/gifts.css';

// 直达礼物页也要有角色吐司，无需先去毕业搭配下载整份装备数据。
registerGlossary(Object.values(partners).map(heroGlossaryEntry));
const roster: Readonly<Record<string, { name: string; profession: string }>> = partners;

export default function Gifts() {
  return (
    <>
      <p className="lede">
        在家园「闪亮奇珍」可获得 <b>{gifts.length} 种牵绊礼物</b>。送给卡片上列出的伙伴，好感度额外提升 <b>50%</b>。
      </p>
      <section className="grid grid-top gift-grid" aria-label="礼物偏好">
        {gifts.map(gift => (
          <Card key={gift.id} className="gift-card" aria-labelledby={`gift-${gift.id}`}>
            <CardHead className="gift-head">
              <img src={gift.image} width="44" height="44" alt="" />
              <div>
                <h3 id={`gift-${gift.id}`}>{gift.name}</h3>
                <div className="pet-sub">普通 +{gift.normalValue} · {gift.heroes.length} 人钟爱</div>
              </div>
              <div className="pet-value">
                <div className="pv-num">+{gift.favourValue}</div>
                <div className="pv-unit">钟爱好感度</div>
              </div>
            </CardHead>
            <ul className="gift-partners" aria-label={`钟爱${gift.name}的伙伴`}>
              {gift.heroes.map(id => (
                <li key={id}>
                  <img src={`/data/media/heroes/${id}.webp`} alt="" width="40" height="40" loading="lazy" />
                  <span>{roster[id].name}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </section>
    </>
  );
}
