import { useState } from 'react';
import { Panel } from './Panel';
import { sendFeedback, useAccount } from '../lib/account';

type Note = { ok: boolean; text: string } | null;

/** IZOH paneli: fikr va tilaklar to'g'ridan-to'g'ri adminga boradi. */
export function Feedback({ onClose }: { onClose: () => void }) {
  const wallet = useAccount();
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  const onSend = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const res = await sendFeedback(text, contact);
    setBusy(false);
    if (res.ok) {
      setText('');
      setContact('');
      setNote({ ok: true, text: 'Rahmat! Izohingiz adminga yuborildi.' });
    } else {
      setNote({ ok: false, text: res.message ?? 'Yuborilmadi.' });
    }
  };

  return (
    <Panel title="IZOH" onClose={onClose}>
      <div className="acct-sec">
        <h4>Nima yetmayapti?</h4>
        <span className="tiny muted">
          Xabar sizning ismingiz bilan boradi{wallet.name ? `: ${wallet.name}` : ''}.
        </span>
        <textarea
          className="acct-input"
          placeholder="Masalan: endshpil darslari kerak, yoki telefonda doska kichik…"
          maxLength={1500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <input
          className="acct-input"
          placeholder="Aloqa (ixtiyoriy): telefon yoki @telegram"
          maxLength={120}
          value={contact}
          onChange={(e) => setContact(e.target.value)}
        />
        <div className="row">
          <button className="btn btn-primary" onClick={() => void onSend()} disabled={busy}>
            {busy ? 'Yuborilmoqda…' : 'Izohni yuborish'}
          </button>
          <span className="tiny muted">{text.trim().length} / 1500</span>
        </div>
        {note ? <span className={`acct-msg ${note.ok ? 'ok' : 'bad'}`}>{note.text}</span> : null}
      </div>
    </Panel>
  );
}
