import { useEffect, useState } from 'react';
import { Panel } from './Panel';
import { comboJson, findComboGames, type ComboGame } from '../lib/combinations';
import type { ArchiveGame } from '../lib/types';

const BASE = import.meta.env.BASE_URL;

/** Xotiraga nusxalash. Clipboard ishlamasa, eski usul. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

/** Admin panel: kombinatsion o'yinlar ro'yxati va JSON nusxalash. */
export function Combinations({ onClose }: { onClose: () => void }) {
  const [games, setGames] = useState<ComboGame[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    let dead = false;
    fetch(`${BASE}data/games.json`)
      .then((r) => r.json() as Promise<ArchiveGame[]>)
      .then((list) => {
        if (!dead) setGames(findComboGames(list, 15));
      })
      .catch(() => {
        if (!dead) setNote('Partiya bazasi yuklanmadi.');
      });
    return () => {
      dead = true;
    };
  }, []);

  const copy = async (game: ComboGame) => {
    const ok = await copyText(JSON.stringify(comboJson(game), null, 2));
    setCopied(ok ? game.id : null);
    setNote(ok ? null : 'Nusxalash ishlamadi. Brauzer ruxsatini tekshiring.');
  };

  return (
    <Panel title="KOMBINATSION O‘YINLAR" onClose={onClose} wide>
      <p className="small muted" style={{ marginTop: 0 }}>
        To‘liq partiyalar bazasi. Har bir o‘yin yonidagi tugma nomi, barcha yurishlari va kombinatsiya
        boshlanadigan yurish raqamini JSON ko‘rinishida nusxalaydi.
      </p>

      {note ? <div className="feedback bad">{note}</div> : null}

      {games === null ? (
        <p className="small muted">Baza yuklanmoqda…</p>
      ) : games.length === 0 ? (
        <p className="small muted">Kombinatsion o‘yin topilmadi.</p>
      ) : (
        <div className="combo-list">
          {games.map((game, i) => (
            <div className="combo-row" key={game.id}>
              <div className="combo-info">
                <b>
                  {i + 1}. {game.name}
                </b>
                <span className="tiny muted">
                  {game.date} · {game.moves.length} yurish · kombinatsiya {game.comboStartMove}-yurishdan ·{' '}
                  {game.comboSize} tosh
                </span>
              </div>
              <button className="btn btn-mini" onClick={() => void copy(game)}>
                {copied === game.id ? '✅ Nusxalandi' : '📋 JSON ko‘chirish'}
              </button>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
