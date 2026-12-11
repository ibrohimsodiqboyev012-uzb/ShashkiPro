import { useState } from 'react';
import { Panel } from './Panel';
import { PRICE, REWARD, setProfileName, telegramUser, useAccount } from '../lib/account';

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

  const initial = (wallet.name || '').trim().slice(0, 1).toUpperCase();

  const save = () => {
    setProfileName(name);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1600);
  };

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
            {wallet.pro ? `PREMIUM · ${wallet.proDays} kun qoldi` : 'Bepul profil'} · ELO {wallet.elo}
          </span>
        </div>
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
        <h4>Reyting (ELO)</h4>
        <ul className="acct-rules">
          <li>Har bir hisob 1000 ELO bilan boshlanadi.</li>
          <li>PVP da raqib ELO farqi ±200 dan oshmaydigan xonadan olinadi.</li>
          <li>G‘alaba ELO qo‘shadi, durang ozgina o‘zgartiradi, mag‘lubiyat kamaytiradi.</li>
        </ul>
      </div>

      <div className="acct-sec">
        <h4>Tangalar qanday ishlaydi</h4>
        <ul className="acct-rules">
          <li>Ustoz AI savoli — {PRICE.coach} tanga (PREMIUM'da bepul).</li>
          <li>Masala yechimini ko‘rish — {PRICE.solution} tanga (PREMIUM'da bepul).</li>
          <li>Masala yechildi — +{REWARD.puzzle} tanga.</li>
          <li>Partiya: g‘alaba +{REWARD.win}, durang +{REWARD.draw}, mag‘lubiyat +{REWARD.loss}.</li>
        </ul>
      </div>

      <span className="tiny muted">
        Profil shu qurilmada saqlanadi. Telegram ichida ism botdan olinadi.
      </span>
    </Panel>
  );
}
