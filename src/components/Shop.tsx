import { useEffect, useState } from 'react';
import { Panel } from './Panel';
import { activateProUntil, earnCoins, redeemCode, telegramUser, useAccount } from '../lib/account';
import { showRewardedAd } from '../lib/adsgram';
import { claimReferralCoins, fetchPremiumStatus } from '../lib/competition';

type Note = { ok: boolean; text: string } | null;

/** Admin bilan bir xil Telegram manzil (Premium paneli ham shundan foydalanadi). */
const ADMIN_TG = 'ShashkiProAdmin';

const AD_REWARD = 10;

const PACKS = [
  { coins: 100, price: '9 000 so‘m', label: 'Boshlang‘ich' },
  { coins: 500, price: '39 000 so‘m', label: 'Faol o‘yinchi' },
  { coins: 1500, price: '99 000 so‘m', label: 'Eng foydali' },
];

function openAdminChat(text: string) {
  const url = `https://t.me/${ADMIN_TG}?text=${encodeURIComponent(text)}`;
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
}

/** Balansni to‘ldirish / Do‘kon: Adsgram, valyuta paketlari va promokod. */
export function Shop({ onClose }: { onClose: () => void }) {
  const wallet = useAccount();
  const tg = telegramUser();

  const [adBusy, setAdBusy] = useState(false);
  const [adNote, setAdNote] = useState<Note>(null);

  const [code, setCode] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoNote, setPromoNote] = useState<Note>(null);

  // Admin yoki referal orqali yig‘ilgan tangalar va PREMIUM do‘kon ochilganda darhol olinadi.
  useEffect(() => {
    void claimReferralCoins().then((n) => {
      if (n > 0) earnCoins(n, 'server');
    });
    if (tg) {
      void fetchPremiumStatus().then((status) => {
        if (status.until > 0) activateProUntil(status.until);
      });
    }
  }, [tg?.id]);

  const watchAd = async () => {
    if (adBusy || wallet.pro) return;
    setAdBusy(true);
    setAdNote(null);
    const res = await showRewardedAd();
    setAdBusy(false);
    if (res.rewarded) {
      earnCoins(AD_REWARD, 'adsgram');
      setAdNote({ ok: true, text: `Reklama uchun +${AD_REWARD} valyuta qo‘shildi.` });
      return;
    }
    setAdNote({ ok: false, text: res.message ?? 'Reklama to‘liq ko‘rilmadi. Bonus berilmadi.' });
  };

  const buyPack = (coins: number, price: string) => {
    const who = tg
      ? `Telegram ID: ${tg.id}${tg.username ? ` (@${tg.username})` : ''}`
      : `Profil: ${wallet.name || 'Mehmon'}`;
    const text = `Salom! Valyuta paketi sotib olmoqchiman: ${coins} valyuta — ${price}. ${who}.`;
    openAdminChat(text);
  };

  const redeem = async () => {
    if (promoBusy) return;
    setPromoBusy(true);
    setPromoNote(null);
    const res = await redeemCode(code);
    setPromoBusy(false);
    if (res.ok) {
      setCode('');
      setPromoNote({ ok: true, text: `PREMIUM ochildi: +${res.days} kun.` });
    } else {
      setPromoNote({ ok: false, text: res.message ?? 'Bunday kod topilmadi.' });
    }
  };

  return (
    <Panel title="BALANSNI TO‘LDIRISH / DO‘KON" onClose={onClose}>
      <div className="acct-coins">
        <div>
          <span className="tiny">Joriy balans</span>
          <b>{wallet.coins.toLocaleString()} valyuta</b>
        </div>
        <div style={{ textAlign: 'right' }}>
          <span className="tiny">{wallet.pro ? 'PREMIUM' : 'Bepul hisob'}</span>
          <b>{wallet.pro ? `${wallet.proDays} kun` : 'Reklama mavjud'}</b>
        </div>
      </div>

      <div className="acct-sec">
        <h4>🎬 Bepul: reklama ko‘rib +{AD_REWARD} valyuta olish</h4>
        {wallet.pro ? (
          <p className="tiny muted" style={{ margin: 0 }}>
            Siz PREMIUM obunachisiz — reklama ko‘rsatilmaydi va tanga allaqachon bepul olinadi.
          </p>
        ) : (
          <>
            <button className="btn btn-primary" onClick={() => void watchAd()} disabled={adBusy}>
              {adBusy ? 'Reklama yuklanmoqda…' : `Reklama ko‘rib +${AD_REWARD} valyuta olish`}
            </button>
            <p className="tiny muted" style={{ margin: 0 }}>
              Reklama to‘liq ko‘rilgach balansga +{AD_REWARD} valyuta qo‘shiladi. Premium obunachilarga reklama
              chiqmaydi.
            </p>
            {adNote ? <span className={`acct-msg ${adNote.ok ? 'ok' : 'bad'}`}>{adNote.text}</span> : null}
          </>
        )}
      </div>

      <div className="acct-sec">
        <h4>💳 Valyuta paketlari</h4>
        <div className="acct-plans">
          {PACKS.map((pack) => (
            <div className="acct-plan" key={pack.coins}>
              <b>{pack.coins.toLocaleString()} valyuta</b>
              <span className="tiny muted">{pack.label}</span>
              <span className="tiny">{pack.price}</span>
              <button className="btn btn-primary acct-buy" onClick={() => buyPack(pack.coins, pack.price)}>
                Sotib olish
              </button>
            </div>
          ))}
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>
          «Sotib olish» bosilganda admin chati ochiladi va foydalanuvchi ID bilan tayyor xabar bo‘ladi. To‘lov
          tasdiqlangach valyuta hisobingizga qo‘shiladi.
        </p>
      </div>

      <div className="acct-sec">
        <h4>🎁 Promokod</h4>
        <input
          className="acct-input"
          placeholder="Masalan: SALOM2026"
          value={code}
          autoCapitalize="characters"
          maxLength={24}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void redeem();
          }}
        />
        <div className="row">
          <button className="btn btn-primary" onClick={() => void redeem()} disabled={promoBusy}>
            {promoBusy ? 'Tekshirilmoqda…' : 'Promokodni faollashtirish'}
          </button>
        </div>
        {promoNote ? <span className={`acct-msg ${promoNote.ok ? 'ok' : 'bad'}`}>{promoNote.text}</span> : null}
      </div>
    </Panel>
  );
}
