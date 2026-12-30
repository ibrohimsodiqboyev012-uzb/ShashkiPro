import { useCallback, useEffect, useState } from 'react';
import { setRegion, useAccount } from '../lib/account';
import {
  REGIONS,
  fetchRegionTable,
  fetchTop,
  type RatingRow,
  type RatingYou,
  type RegionRow,
} from '../lib/competition';

type Tab = 'uz' | 'region' | 'areas';

const MEDALS = ['🥇', '🥈', '🥉'];

function rankMark(rank: number): string {
  if (rank === 1) return '👑';
  return MEDALS[rank - 1] ?? `${rank}`;
}

/** Reyting sahifasi: Top-100, viloyat Top-50 va viloyatlar jangi. */
export function Rating({ onArena }: { onArena: () => void }) {
  const wallet = useAccount();
  const [tab, setTab] = useState<Tab>('uz');
  const [players, setPlayers] = useState<RatingRow[]>([]);
  const [you, setYou] = useState<RatingYou | null>(null);
  const [areas, setAreas] = useState<RegionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setNote(null);
    if (tab === 'areas') {
      const rows = await fetchRegionTable();
      setAreas(rows);
      if (!rows.length) setNote('Jadval yuklanmadi. Birozdan so‘ng qayta urinib ko‘ring.');
    } else {
      if (tab === 'region' && !wallet.region) {
        setPlayers([]);
        setYou(null);
        setNote('Viloyatni tanlang — shundan keyin o‘z hududingiz reytingi ko‘rinadi.');
        setLoading(false);
        return;
      }
      const data = await fetchTop(tab === 'region' ? wallet.region : undefined);
      setPlayers(data.players);
      setYou(data.you);
    }
    setLoading(false);
  }, [tab, wallet.region]);

  useEffect(() => {
    void load();
  }, [load]);

  const pickRegion = (value: string) => {
    setRegion(value);
  };

  return (
    <div className="rating-page">
      <div className="card rating-head">
        <div>
          <h3 style={{ margin: 0 }}>🏆 Reyting</h3>
          <p className="tiny muted" style={{ margin: '4px 0 0' }}>
            {wallet.region ? `Hudud: ${wallet.region} · ` : ''}ELO {wallet.elo}
          </p>
        </div>
        <button className="btn btn-mini btn-primary" onClick={onArena}>
          🏟 Arena
        </button>
      </div>

      <div className="seg rating-tabs" role="tablist">
        <button className={tab === 'uz' ? 'active' : ''} onClick={() => setTab('uz')}>
          🇺🇿 Top-100
        </button>
        <button className={tab === 'region' ? 'active' : ''} onClick={() => setTab('region')}>
          📍 Viloyatim
        </button>
        <button className={tab === 'areas' ? 'active' : ''} onClick={() => setTab('areas')}>
          🗺 Viloyatlar
        </button>
      </div>

      {tab === 'region' ? (
        <div className="card">
          <label className="admin-field">
            <span className="tiny muted">Viloyat / hudud</span>
            <select className="acct-input" value={wallet.region} onChange={(e) => pickRegion(e.target.value)}>
              <option value="">— Tanlang —</option>
              {REGIONS.map((region) => (
                <option key={region} value={region}>
                  {region}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}

      {note ? <div className="card acct-msg">{note}</div> : null}

      {tab !== 'areas' ? (
        <div className="card rating-list">
          <div className="rating-list-head">
            <b>{tab === 'uz' ? 'Top-100 O‘zbekiston' : `${wallet.region || 'Viloyat'} — Top-50`}</b>
            {loading ? <span className="tiny muted">Yuklanmoqda…</span> : null}
          </div>
          {players.length ? (
            players.map((row) => (
              <div key={row.pid} className={`rating-row${row.pid === you?.pid ? ' is-me' : ''}`}>
                <span className="rating-rank">{rankMark(row.rank)}</span>
                <span className="rating-name">
                  <b>
                    {row.medal ? `${row.medal} ` : ''}
                    {row.name}
                  </b>
                  <span className="tiny muted">
                    {row.region ? `${row.region} · ` : ''}
                    {row.games} partiya
                  </span>
                </span>
                <span className="rating-elo">{row.elo}</span>
              </div>
            ))
          ) : !loading ? (
            <p className="tiny muted">Hali reytingli o‘yinchi yo‘q. PVP o‘ynab birinchi bo‘ling!</p>
          ) : null}
        </div>
      ) : (
        <div className="card rating-list">
          <div className="rating-list-head">
            <b>Viloyatlar jangi</b>
            <span className="tiny muted">ochko · o‘rtacha ELO</span>
          </div>
          {areas.map((row) => (
            <div key={row.region} className={`rating-row${row.region === wallet.region ? ' is-me' : ''}`}>
              <span className="rating-rank">{rankMark(row.rank)}</span>
              <span className="rating-name">
                <b>{row.region}</b>
                <span className="tiny muted">{row.players} o‘yinchi</span>
              </span>
              <span className="rating-elo">
                {row.points}
                <span className="tiny muted"> · {row.avgElo} ELO</span>
              </span>
            </div>
          ))}
          {!areas.length && !loading ? <p className="tiny muted">Jadval bo‘sh.</p> : null}
        </div>
      )}

      <div className="card rating-me">
        <span className="tiny muted">Sizning o‘rningiz</span>
        <b>
          {you?.medal ? `${you.medal} ` : ''}
          {you ? `#${you.rank}` : tab === 'region' && !wallet.region ? '—' : '#—'}
        </b>
        {you ? <span className="tiny muted">{you.elo} ELO · {you.games} partiya</span> : null}
      </div>
    </div>
  );
}
