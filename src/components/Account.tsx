import { useEffect, useState } from 'react';
import { Panel } from './Panel';
import { PRICE, REWARD, START_COINS, referralLink, setProfileName, setRegion, telegramUser, useAccount } from '../lib/account';
import { REGIONS, fetchArena, type ArenaBadge } from '../lib/competition';
import { STREAK_REWARDS, nextReward, streakToday, useStreak } from '../lib/streak';
import { SKINS, applySkin, buySkin, isUnlocked, skinPrice, useSkins, type SkinId } from '../lib/skins';

interface Props {
  onClose: () => void;
  onPremium: () => void;
  onPromo: () => void;
  onHistory: () => void;
}

/** Profil paneli: ism, avatar, tangalar va PREMIUM holati. */
export function Account({ onClose, onPremium, onPromo, onHistory }: Props) {
  const wallet = useAccount();
  const tg = telegramUser();
  const [name, setName] = useState(wallet.name);
  const [saved, setSaved] = useState(false);
  const [badges, setBadges] = useState<ArenaBadge[]>([]);
  const streak = useStreak();
  const skins = useSkins();
  const [skinNote, setSkinNote] = useState<string | null>(null);
  const [acctTab, setAcctTab] = useState<'profile' | 'rewards' | 'skins' | 'referral'>('profile');

  useEffect(() => {
    void fetchArena().then((data) => setBadges(data.badges));
  }, []);

  const initial = (wallet.name || '').trim().slice(0, 1).toUpperCase();

  /** Medallar yuqorida: 🥇 > 🥈 > 🥉 > boshqa nishonlar; teng bo'lsa yangi oy birinchi. */
  const medalRank = (badge: string) =>
    badge.includes('🥇') ? 1 : badge.includes('🥈') ? 2 : badge.includes('🥉') ? 3 : 4;
  const sortedBadges = [...badges].sort(
    (a, b) =>
      medalRank(a.badge) - medalRank(b.badge) ||
      String(b.awardedAt ?? '').localeCompare(String(a.awardedAt ?? '')),
  );

  const save = () => {
    setProfileName(name);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
  };

  const refLink = referralLink();
  const [copied, setCopied] = useState(false);

  /** Referal havolani Telegram ulashish oynasida ochadi. */
  const shareReferral = () => {
    if (!refLink) return;
    const text = 'Shashki Pro — rus shashkasi. Havola orqali kiring: birinchi partiyadan keyin ikkalamizga tanga beriladi.';
    const url = `https://t.me/share/url?url=${encodeURIComponent(refLink)}&text=${encodeURIComponent(text)}`;
    try {
      const tg = (window as unknown as {
        Telegram?: { WebApp?: { openTelegramLink?: (u: string) => void; openLink?: (u: string) => void } };
      }).Telegram?.WebApp;
      if (tg?.openTelegramLink) {
        tg.openTelegramLink(url);
        return;
      }
      if (tg?.openLink) {
        tg.openLink(url);
        return;
      }
    } catch {
      /* ignore */
    }
    window.open(url, '_blank');
  };

  /** Havolani nusxalaydi. */
  const copyReferral = async () => {
    if (!refLink) return;
    try {
      await navigator.clipboard.writeText(refLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard bloklangan: havolani qo'lda nusxalash mumkin */
    }
  };

  /** Skin tanlash: ochiq bo'lsa qo'llanadi, yopiq bo'lsa sotib olinadi. */
  const pickSkin = (id: SkinId) => {
    const owns = skins.owned.includes(id);
    const res = owns ? applySkin(id) : buySkin(id);
    setSkinNote(res.ok ? null : (res.message ?? 'Skin ochilmadi.'));
  };

  const reward = nextReward(streak.streak);
  const today = streakToday();

  return (
    <Panel title="PROFIL" onClose={onClose}>
      <div className="acct-profile">
        <div className="acct-avatar" aria-hidden="true">
          {initial || '?'}
        </div>
        <div className="acct-profile-main">
          <input
            className="acct-input"
            placeholder="Ismingiz"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
            }}
          />
          <span className="tiny muted">
            {tg?.username ? `@${tg.username} · ` : ''}
            {wallet.pro ? <span className="pro-pill">💎 PREMIUM</span> : null}
            {wallet.pro ? ` · ${wallet.proDays} kun qoldi` : 'Bepul profil'} · ELO {wallet.elo}
          </span>
          {sortedBadges.length ? (
            <span className="chip chip-gold" title={sortedBadges[0].place ? `${sortedBadges[0].place}-o‘rin` : ''}>
              {sortedBadges[0].badge}
              {sortedBadges[0].place ? ` · ${sortedBadges[0].place}-o‘rin` : ''}
            </span>
          ) : null}
        </div>
      </div>

      <div className="acct-tabs">
        {(['profile', 'rewards', 'skins', 'referral'] as const).map((id) => (
          <button
            key={id}
            className={acctTab === id ? 'active' : ''}
            onClick={() => setAcctTab(id)}
          >
            {id === 'profile' ? 'Profil' : id === 'rewards' ? 'Mukofotlar' : id === 'skins' ? 'Skinlar' : 'Do‘st taklifi'}
          </button>
        ))}
      </div>

      {acctTab === 'rewards' ? (
      <div className="acct-sec">
        <h4>🏅 Yutuqlar / Medallar</h4>
        {sortedBadges.length ? (
          <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
            {sortedBadges.map((badge) => (
              <span
                key={`${badge.badge}-${badge.awardedAt ?? ''}`}
                className="chip chip-gold"
                title={badge.place ? `${badge.place}-o‘rin` : ''}
              >
                {badge.badge}
                {badge.place ? ` · ${badge.place}-o‘rin` : ''}
              </span>
            ))}
          </div>
        ) : (
          <p className="tiny muted" style={{ margin: 0 }}>
            Hali medallar yo‘q. Oylik turnirda Top-3 ga kiring — 🥇, 🥈 yoki 🥉 medal olasiz. Haftalik Arena
            chempioni «👑 Hafta Chempioni» nishonini oladi.
          </p>
        )}
      </div>
      ) : null}

      {acctTab === 'profile' ? ( <>
      <div className="acct-sec">
        <h4>Viloyat / hudud</h4>
        <label className="admin-field">
          <span className="tiny muted">Reyting jadvalida shu hudud ko‘rinadi</span>
          <select className="acct-input" value={wallet.region} onChange={(e) => setRegion(e.target.value)}>
            <option value="">— Tanlanmagan —</option>
            {REGIONS.map((region) => (
              <option key={region} value={region}>
                {region}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="row">
        <button className="btn btn-primary btn-mini" onClick={save}>
          {saved ? 'Saqlandi' : 'Profilni saqlash'}
        </button>
        <button className="btn btn-mini" onClick={onPremium}>
          PREMIUM
        </button>
        <button className="btn btn-mini" onClick={onPromo}>
          PROMOKOD
        </button>
        <button className="btn btn-mini" onClick={onHistory}>
          📜 O‘yinlar tarixi
        </button>
      </div>
      </> ) : null}

      {acctTab === 'referral' ? (
      <div className="acct-sec">
        <h4>🎁 Do‘stni taklif qilish</h4>
        {refLink ? (
          <>
            <label className="admin-field">
              <span className="tiny muted">Havola — do‘stingiz shu orqali botga kirsin</span>
              <input
                className="acct-input"
                readOnly
                value={refLink}
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            <div className="row">
              <button className="btn btn-mini btn-primary" onClick={shareReferral}>
                Ulashish
              </button>
              <button className="btn btn-mini" onClick={() => void copyReferral()}>
                {copied ? 'Nusxalandi' : 'Nusxa olish'}
              </button>
            </div>
            <p className="tiny muted" style={{ margin: '6px 0 0' }}>
              Taklif qilgan odamga +100, yangi odamga +50 tanga. Bonus birinchi partiyadan keyin beriladi va
              faqat botga birinchi marta kirgan odam uchun.
            </p>
          </>
        ) : (
          <p className="tiny muted" style={{ margin: 0 }}>
            Referal havola faqat Telegram ichida ko‘rinadi.
          </p>
        )}
      </div>
      ) : null}

      {acctTab === 'rewards' ? ( <>
      <div className="acct-coins">
        <div>
          <span className="tiny">Tangalar</span>
          <b>{wallet.coins.toLocaleString()}</b>
        </div>
        <div style={{ textAlign: 'right' }}>
          <span className="tiny">Ishlangan / sarflangan</span>
          <b>
            {wallet.earned.toLocaleString()} / {wallet.spent.toLocaleString()}
          </b>
        </div>
      </div>

      <div className="acct-sec">
        <h4>🔥 Kunlik streak</h4>
        <div className="streak-box">
          <div className="streak-count">
            <b>{streak.streak}</b>
            <span className="tiny muted">kun</span>
          </div>
          <div className="streak-steps">
            {STREAK_REWARDS.map((item) => (
              <span key={item.day} className={`streak-step ${streak.streak >= item.day ? 'done' : ''}`}>
                {item.day}-kun · {item.coins} tanga
              </span>
            ))}
          </div>
        </div>
        <p className="tiny muted" style={{ margin: '6px 0 0' }}>
          {today
            ? 'Bugun hisoblandi. Ertaga ham kirib o‘ynang — streak davom etadi.'
            : `Bugun hali yo‘q. Bitta o‘yin yoki masala — streak +1 va keyingi mukofot ${reward.day}-kunda ${reward.coins} tanga.`}
        </p>
      </div>
      </> ) : null}

      {acctTab === 'skins' ? (
      <div className="acct-sec">
        <h4>🎨 Taxta va donalar (skinlar)</h4>
        <div className="skin-grid">
          {SKINS.map((skin) => {
            const owned = skins.owned.includes(skin.id);
            const unlocked = isUnlocked(skin.id);
            const price = skinPrice(skin.id);
            const active = skins.active === skin.id;
            const label = active
              ? 'Tanlangan'
              : owned
                ? 'Tanlash'
                : unlocked
                  ? 'Bepul ochish'
                  : `Olish · ${price} tanga`;
            return (
              <div key={skin.id} className={`skin-card ${active ? 'active' : ''}`}>
                <span
                  className="skin-preview"
                  aria-hidden="true"
                  style={{
                    background: `linear-gradient(135deg, ${skin.light} 0 50%, ${skin.dark} 50% 100%)`,
                  }}
                />
                <b>{skin.name}</b>
                <span className="tiny muted">
                  {skin.price === 0 ? 'Bepul' : unlocked ? 'Ochilgan' : `${skin.price} tanga`}
                </span>
                {skin.minStreak > 0 ? (
                  <span className="tiny muted">{skin.minStreak} kunlik streak bilan ham bepul</span>
                ) : null}
                <button
                  className={`btn btn-mini ${active ? '' : 'btn-primary'}`}
                  disabled={active}
                  onClick={() => pickSkin(skin.id)}
                >
                  {label}
                </button>
              </div>
            );
          })}
        </div>
        {skinNote ? <span className="acct-msg bad">{skinNote}</span> : null}
      </div>
      ) : null}

      {acctTab === 'profile' ? (
      <div className="acct-sec">
        <h4>Reyting (ELO)</h4>
        <ul className="acct-rules">
          <li>Har bir hisob 1000 ELO bilan boshlanadi.</li>
          <li>PVP da raqib ELO farqi ±200 dan oshmaydigan xonadan olinadi.</li>
          <li>G‘alaba ELO qo‘shadi, durang ozgina o‘zgartiradi, mag‘lubiyat kamaytiradi.</li>
        </ul>
      </div>
      ) : null}

      {acctTab === 'rewards' ? ( <>
      <div className="acct-sec">
        <h4>Tangalar: qanday yig‘iladi</h4>
        <ul className="acct-rules">
          <li>Boshlang‘ich hisob — {START_COINS} tanga.</li>
          <li>Partiya: g‘alaba +{REWARD.win}, durang +{REWARD.draw}, mag‘lubiyat +{REWARD.loss}.</li>
          <li>Masala yechildi — +{REWARD.puzzle} tanga.</li>
          <li>Kunlik streak mukofotlari — streak bo‘limida.</li>
          <li>Reklama ko‘rish — +10 tanga (PREMIUM'da reklama yo‘q).</li>
          <li>Do‘st taklifi — yangi odam +50, taklif qilgan +100 tanga.</li>
          <li>Turnir sovrinlari — Top-3 ga kirsa tanga beriladi.</li>
        </ul>
      </div>

      <div className="acct-sec">
        <h4>Tangalar: qayerga ishlatiladi</h4>
        <ul className="acct-rules">
          <li>Ustoz AI savoli — {PRICE.coach} tanga (PREMIUM'da bepul).</li>
          <li>Masala yechimini ko‘rish — {PRICE.solution} tanga (PREMIUM'da bepul).</li>
          <li>Partiya tahlili (qo‘shimcha) — {PRICE.aiAnalysis} tanga.</li>
          <li>Turnirga kirish — {PRICE.tournament} tanga (PREMIUM bepul).</li>
          <li>Arena o‘yini — {PRICE.arena} tanga (PREMIUM bepul).</li>
          <li>Skinlar — skin narxi bo‘yicha tanga.</li>
        </ul>
      </div>
      </> ) : null}

      <span className="tiny muted">
        Profil shu qurilmada saqlanadi. Telegram ichida ism botdan olinadi.
      </span>
    </Panel>
  );
}
