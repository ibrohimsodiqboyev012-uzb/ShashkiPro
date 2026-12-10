import { useState } from 'react';
import { Panel } from './Panel';
import { redeemCode } from '../lib/account';

type Note = { ok: boolean; text: string } | null;

/** PROMOKOD paneli: kodni kiritib PREMIUM ochish. */
export function Promo({ onClose }: { onClose: () => void }) {
  const [code, setCode] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  const onRedeem = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const res = await redeemCode(code);
    setBusy(false);
    if (res.ok) {
      setCode('');
      setNote({ ok: true, text: `PREMIUM ochildi: +${res.days} kun.` });
    } else {
      setNote({ ok: false, text: res.message ?? 'Bunday kod topilmadi.' });
    }
  };

  return (
    <Panel title="PROMOKOD" onClose={onClose}>
      <div className="acct-sec">
        <h4>Kodni kiriting</h4>
        <input
          className="acct-input"
          placeholder="Masalan: SALOM2026"
          value={code}
          autoCapitalize="characters"
          maxLength={24}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void onRedeem();
          }}
        />
        <div className="row">
          <button className="btn btn-primary" onClick={() => void onRedeem()} disabled={busy}>
            {busy ? 'Tekshirilmoqda…' : 'Faollashtirish'}
          </button>
        </div>
        {note ? <span className={`acct-msg ${note.ok ? 'ok' : 'bad'}`}>{note.text}</span> : null}
      </div>

      <div className="acct-sec">
        <h4>Qanday ishlaydi</h4>
        <ul className="acct-rules">
          <li>Har kod bir marta ishlaydi.</li>
          <li>Kod PREMIUM kunlarini qo‘shadi.</li>
          <li>Chegirma kodi bo‘lsa — uni PREMIUM bo‘limida ishlatasiz.</li>
        </ul>
      </div>
    </Panel>
  );
}
