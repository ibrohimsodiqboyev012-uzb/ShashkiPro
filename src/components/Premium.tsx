import { Panel } from './Panel';
import { PLANS, useAccount } from '../lib/account';

const ADMIN_TG = 'ShashkiProAdmin';

const planLabel = (days: number) =>
  days === 365 ? '1 yillik' : `${days} kunlik`;

const planMessage = (days: number) => {
  if (days === 30) return '30 kunlik yoki 1 oylik PREMIUM ni sotib olmoqchiman';
  if (days === 60) return '60 kunlik yoki 2 oylik PREMIUM ni sotib olmoqchiman';
  return '1 yillik PREMIUM ni sotib olmoqchiman';
};

function openAdminChat(days: number) {
  const text = planMessage(days);
  const url = `https://t.me/${ADMIN_TG}?text=${encodeURIComponent(text)}`;
  try {
    const tg = (window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (u: string) => void; openLink?: (u: string) => void } } }).Telegram?.WebApp;
    if (tg?.openTelegramLink) { tg.openTelegramLink(url); return; }
    if (tg?.openLink) { tg.openLink(url); return; }
  } catch {
    /* ignore */
  }
  window.open(url, '_blank');
}

/** PREMIUM paneli: tariflar va PREMIUM olish tartibi. */
export function Premium({ onClose }: { onClose: () => void }) {
  const wallet = useAccount();

  return (
    <Panel title="PREMIUM" onClose={onClose}>
      <div className="acct-coins">
        <div>
          <span className="tiny">Holat</span>
          <b>{wallet.pro ? 'PREMIUM' : 'Bepul'}</b>
        </div>
        <div style={{ textAlign: 'right' }}>
          <span className="tiny">{wallet.pro ? `${wallet.proDays} kun qoldi` : 'Obuna yo‘q'}</span>
        </div>
      </div>

      <div className="acct-sec">
        <h4>Tariflar</h4>
        <div className="acct-plans">
          {PLANS.map((plan) => (
            <div className="acct-plan" key={plan.days}>
              <b>{planLabel(plan.days)}</b>
              <span className="tiny muted">{plan.price.toLocaleString()} so‘m</span>
              <button className="btn btn-primary acct-buy" onClick={() => openAdminChat(plan.days)}>
                Sotib olish
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="acct-sec">
        <h4>PREMIUM qanday olinadi</h4>
        <ul className="acct-rules">
          <li>«Sotib olish» bosilganda admin chati ochiladi va xabar tayyor bo‘ladi — Yuborish tugmasini bosing.</li>
          <li>To‘lov tasdiqlangach admin sizga promokod beradi.</li>
          <li>Kodni <b>PROMOKOD</b> bo‘limida kiriting — PREMIUM o‘zi ochiladi.</li>
        </ul>
      </div>

      <div className="acct-sec">
        <h4>PREMIUM nima beradi</h4>
        <ul className="acct-rules">
          <li>AI Ustoz chati — cheksiz savol, tanga ketmaydi.</li>
          <li>Ustoz rejimi: har yurishdagi xato va eng kuchli davom ko‘rsatiladi.</li>
          <li>«Yurishlar bahosi» — har yurishning sifati, xatolari va eng yaxshi davomi.</li>
          <li>«Ustoz AI bilan tahlil» — o‘ynagan PVP partiyangiz bo‘yicha AI xulosasi.</li>
          <li>Masala yechimi bepul.</li>
          <li>PVP o‘yinlarida «PREMIUM» belgisi.</li>
          <li>Sarlavhada oltin PREMIUM belgisi.</li>
        </ul>
      </div>

      <span className="tiny muted">
        To‘lov admin orqali. Karta ma’lumoti ilovada saqlanmaydi.
      </span>
    </Panel>
  );
}