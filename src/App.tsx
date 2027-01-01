import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from './components/Play';
import { FreeBoard } from './components/FreeBoard';
import { CoachChat } from './components/CoachChat';
import { Puzzles } from './components/Puzzles';
import { Library } from './components/Library';
import { Import } from './components/Import';
import { Account } from './components/Account';
import { Premium } from './components/Premium';
import { Promo } from './components/Promo';
import { Shop } from './components/Shop';
import { Feedback } from './components/Feedback';
import { Admin } from './components/Admin';
import { Pvp } from './components/Pvp';
import { History } from './components/History';
import { Combinations } from './components/Combinations';
import { ReelsStudio } from './components/ReelsStudio';
import { Rating } from './components/Rating';
import { Tournament } from './components/Tournament';
import { Tv } from './components/Tv';
import { QuickReview } from './components/QuickReview';
import { claimReferralCoins, fetchPremiumStatus, syncProfile } from './lib/competition';
import { syncSkin } from './lib/skins';
import { startWalletSync } from './lib/walletSync';
import { activateProUntil, earnCoins, ensureProfile, isAdmin, setElo, telegramUser, useAccount } from './lib/account';
import { fetchRating } from './lib/pvp';
import { useEngine } from './lib/useEngine';
import type { ArchiveGame, EndgameStudy, Meta, OpeningsData, Puzzle } from './lib/types';
import { START_FEN } from './engine/rules';

type Live = { fen: string; moves: string[]; side: 'white' | 'black' };

type Tab = 'play' | 'pvp' | 'arena' | 'tv' | 'rating' | 'free' | 'puzzles' | 'library' | 'data';
type PanelId =
  | 'profile'
  | 'premium'
  | 'shop'
  | 'promo'
  | 'feedback'
  | 'admin'
  | 'history'
  | 'combos'
  | 'reels'
  | 'tournament'
  | 'quick';

const TABS: Array<{ id: Tab; label: string; icon: string }> = [
  { id: 'play', label: 'O‘yin', icon: 'M4 5h16v11H4zM9 20h6M12 16v4' },
  { id: 'pvp', label: 'PVP', icon: 'M7 4l3 3-4 4-3-3zM17 4l3 3-4 4-3-3zM8 16h8v4H8zM12 11v5' },
  { id: 'arena', label: 'Turnir', icon: 'M5 3h14v18l-7-4.5L5 21z' },
  { id: 'tv', label: 'Jonli TV', icon: 'M4 6h16v9H4zM10 9.5l4.5 2.5-4.5 2.5zM9 19h6M12 15v4' },
  { id: 'rating', label: 'Reyting', icon: 'M8 3h8v4a4 4 0 0 1-8 0zM5 5h3v2a3 3 0 0 1-3-3zM19 5h-3v2a3 3 0 0 0 3-3zM11 11h2v5h3v2H8v-2h3z' },
  { id: 'free', label: 'Erkin doska', icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
  { id: 'puzzles', label: 'Masalalar', icon: 'M12 3l2.6 6.2 6.4.5-4.9 4.2 1.5 6.3L12 16.9 6.4 20.2l1.5-6.3L3 9.7l6.4-.5z' },
  { id: 'library', label: 'Kutubxona', icon: 'M4 4h4v16H4zM10 4h4v16h-4zM17 5l3.5 1-3 15-3.5-1z' },
  { id: 'data', label: 'Baza', icon: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6' },
];

interface Data {
  meta: Meta;
  openings: OpeningsData;
  tactics: Puzzle[];
  endgames: EndgameStudy[];
  games: ArchiveGame[];
}

/** Taxta sahifalari: yuqori panel ixcham bo‘ladi, taxta ekran bo‘shlig‘ini to‘ldiradi. */
const GAME_TABS: Tab[] = ['play', 'pvp', 'tv', 'free', 'puzzles'];

const base = import.meta.env.BASE_URL;
const getJson = <T,>(file: string) => fetch(`${base}data/${file}`).then((r) => r.json() as Promise<T>);

/**
 * Bot havolasidagi xona kodi: `room_123456` (startapp) yoki `?room=123456`.
 * Guruhdagi /play jangi shu kod bilan ochiladi.
 */
/** Bot havolasi turnir sahifasini ochsinmi (`startapp=tournament`). */
function isTournamentLink(): boolean {
  try {
    const tg = (window as any).Telegram?.WebApp;
    const params = new URLSearchParams(window.location.search);
    const raw = String(tg?.initDataUnsafe?.start_param ?? '') || params.get('startapp') || '';
    return raw.trim() === 'tournament';
  } catch {
    return false;
  }
}

function startRoom(): string | null {
  try {
    const tg = (window as any).Telegram?.WebApp;
    const params = new URLSearchParams(window.location.search);
    const raw = String(tg?.initDataUnsafe?.start_param ?? '') || params.get('startapp') || params.get('room') || '';
    // `room_123456` (bot menyusi), `join_123456` (guruhdagi jang havolasi).
    const match = raw.trim().match(/^(?:room_|join_)?([A-Za-z0-9]{4,8})$/);
    return match ? match[1].toUpperCase() : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [initialRoom] = useState<string | null>(() => startRoom());
  const [tab, setTab] = useState<Tab>(initialRoom ? 'pvp' : isTournamentLink() ? 'arena' : 'play');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<Live>({ fen: START_FEN, moves: [], side: 'white' });
  const [chatOpen, setChatOpen] = useState(false);
  const [arrow, setArrow] = useState<{ from: number; to: number } | null>(null);
  const [panel, setPanel] = useState<PanelId | null>(null);
  const [pvpCode, setPvpCode] = useState<string | null>(null);
  /** Arena o'yini: tugagach «Turnir» bo'limiga qaytamiz. */
  const [arenaGame, setArenaGame] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [quickId, setQuickId] = useState<string | null>(null);
  const [menu, setMenu] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [design, setDesign] = useState<'1' | '2'>(() => {
    try {
      return window.localStorage.getItem('shashki-design') === '2' ? '2' : '1';
    } catch {
      return '1';
    }
  });
  useEffect(() => {
    document.documentElement.dataset.design = design;
    try {
      window.localStorage.setItem('shashki-design', design);
    } catch {
      /* localStorage yo‘q bo‘lsa ham dizayn ishlaydi */
    }
  }, [design]);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 900px)').matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  const arrowTimer = useRef<number | null>(null);
  // Telegram «Назад» tugmasi uchun joriy holat (stale closure oldini olish).
  const chatOpenRef = useRef(chatOpen);
  const panelRef = useRef<PanelId | null>(panel);
  const tabRef = useRef<Tab>(tab);
  const arenaGameRef = useRef(arenaGame);
  useEffect(() => { chatOpenRef.current = chatOpen; }, [chatOpen]);
  useEffect(() => { panelRef.current = panel; }, [panel]);
  useEffect(() => { tabRef.current = tab; }, [tab]);
  useEffect(() => { arenaGameRef.current = arenaGame; }, [arenaGame]);

  useEffect(() => {
    const tg = (window as any).Telegram?.WebApp;
    if (!tg) return;
    // Eski Telegram versiyalari yangi metodlarni bilmaydi — avval versiyani tekshiramiz.
    const version = Number.parseFloat(String(tg.version ?? '0')) || 0;
    if (typeof tg.ready === 'function') tg.ready();
    if (typeof tg.expand === 'function') tg.expand();
    if (version >= 7.7 && typeof tg.disableVerticalSwipes === 'function') tg.disableVerticalSwipes();
    const platform = String(tg.platform ?? '').toLowerCase();
    const phonePlatform = platform === 'android' || platform === 'ios' || platform === '';
    // Telegram «Назад» tugmasi: barcha bo‘limlarda ko‘rinadi va orqaga qaytaradi.
    try {
      if (version >= 6.1 && tg.BackButton) {
        const goBack = () => {
          if (chatOpenRef.current) { setChatOpen(false); return; }
          if (panelRef.current) { setPanel(null); return; }
          const currentTab = tabRef.current;
          if (currentTab !== 'play') {
            if (arenaGameRef.current) {
              setArenaGame(false);
              setPvpCode(null);
              setTab('arena');
            } else {
              setTab('play');
            }
            return;
          }
          // Bosh sahifa: telefonda «Назад» ilovani yopadi, kompyuterda «O‘yin»ni yopmaydi.
          if (phonePlatform) {
            try { if (typeof tg.close === 'function') tg.close(); } catch { /* */ }
          }
        };
        if (typeof tg.BackButton.onClick === 'function') tg.BackButton.onClick(goBack);
        if (typeof tg.BackButton.show === 'function') tg.BackButton.show();
      }
    } catch {
      /* eski Telegram — BackButton yo‘q */
    }
    // To‘liq ekran: Telegram yuqorida o‘z «Закрыть» tugmasini ko‘rsatadi.
    // Panel ostiga tugmalar kirmasin — CSS `--tg-content-safe-area-inset-top`
    // ni hisobga oladi (styles.css: --safe-top).
    const isMobile = platform === 'android' || platform === 'ios' || platform === '';
    const goFullscreen = () => {
      try {
        // Desktop Telegram'da to'liq ekran yopish tugmasini ekrandan tashqariga
        // surib qo'yishi mumkin — faqat mobil qurilmalarda ishlatiladi.
        if (isMobile && version >= 8.0 && typeof tg.requestFullscreen === 'function' && tg.isFullscreen !== true) {
          tg.requestFullscreen();
        }
      } catch {
        /* eski Telegram — expand() yetarli */
      }
      try {
        (window as any).__syncTelegramSafeArea?.();
      } catch {
        /* eski Telegram — CSS o‘zgaruvchilari o‘zi yangilanadi */
      }
      try {
        if (version >= 7.3 && typeof tg.setHeaderColor === 'function') tg.setHeaderColor('#0b0f14');
      } catch {
        /* rang o‘rnatilmadi */
      }
    };
    goFullscreen();
    // Ba’zi versiyalar to‘liq ekranni birinchi teginishdan keyin qabul qiladi.
    window.addEventListener('pointerdown', goFullscreen, { once: true });
    return () => window.removeEventListener('pointerdown', goFullscreen);
  }, []);
  const engine = useEngine();
  const account = useAccount();
  const admin = isAdmin();
  const tgUser = telegramUser();

  // Birinchi kirish: profil Telegram ismi bilan o'zi ochiladi.
  useEffect(() => {
    ensureProfile();
  }, []);

  // Telefon va kompyuterda bir xil balans, PREMIUM va streak bo'lsin.
  useEffect(() => {
    startWalletSync();
  }, []);

  // ELO serverdan olinadi: baza tozalanganda qurilmadagi eski qiymat qolmaydi.
  useEffect(() => {
    if (!tgUser) return;
    void fetchRating().then((elo) => {
      if (elo !== null) setElo(elo);
    });
  }, [tgUser]);

  // Serverdagi tangalar (referal, admin grant) va PREMIUM holati sinxronlanadi.
  useEffect(() => {
    const id = tgUser?.id;
    const sync = () => {
      void claimReferralCoins().then((n) => {
        if (n > 0) earnCoins(n, 'server');
      });
      if (!id) return;
      void fetchPremiumStatus().then((status) => {
        if (status.until > 0) activateProUntil(status.until);
      });
    };
    sync();
    const timer = window.setInterval(sync, 30_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [tgUser?.id]);

  // Saqlangan taxta skini qo'llanadi (`html[data-skin=...]`).
  useEffect(() => {
    syncSkin();
  }, []);

  // Ism va viloyat serverga yoziladi (reyting jadvali uchun).
  useEffect(() => {
    if (account.name) void syncProfile(account.name, account.region);
  }, [account.name, account.region]);

  const onLive = useCallback((state: Live) => setLive(state), []);
  const showArrow = useCallback((next: { from: number; to: number } | null) => {
    if (arrowTimer.current) window.clearTimeout(arrowTimer.current);
    setArrow(next);
    if (next) arrowTimer.current = window.setTimeout(() => setArrow(null), 8000);
  }, []);

  useEffect(() => {
    Promise.all([
      getJson<Meta>('meta.json'),
      getJson<OpeningsData>('openings.json'),
      getJson<Puzzle[]>('tactics.json'),
      getJson<EndgameStudy[]>('endgames.json'),
      getJson<ArchiveGame[]>('games.json'),
    ])
      .then(([meta, openings, tactics, endgames, games]) => setData({ meta, openings, tactics, endgames, games }))
      .catch((e) => setError(String(e)));
  }, []);

  const stats = useMemo(
    () =>
      data
        ? [
            { value: data.meta.games.toLocaleString(), label: 'partiya' },
            { value: data.meta.positions.toLocaleString(), label: 'pozitsiya' },
            { value: data.meta.puzzles.toLocaleString(), label: 'masala' },
          ]
        : [],
    [data],
  );

  const isGame = GAME_TABS.includes(tab);

  const PAGE_TITLES: Record<string, string> = {
    play: 'O\u2018yin',
    pvp: 'PVP',
    arena: 'Turnir',
    tv: 'Jonli TV',
    rating: 'Reyting',
    free: 'Erkin doska',
    puzzles: 'Masalalar',
    library: 'Kutubxona',
    data: 'Baza',
  };
  const PANEL_TITLES: Record<string, string> = {
    profile: 'Profil',
    premium: 'Premium',
    shop: 'Do\u2018kon',
    promo: 'Promokod',
    feedback: 'Izoh',
    admin: 'Sozlamalar',
    history: 'Tarix',
    combos: 'Kombinatsiyalar',
    reels: 'Reels',
    tournament: 'Turnir',
    quick: 'Tahlil',
  };
  const mobileTitle = panel ? (PANEL_TITLES[panel] ?? 'Shashki Pro') : (PAGE_TITLES[tab] ?? 'Shashki Pro');

  return (
    <div className={`app tab-${tab}${isGame ? ' is-game' : ''}`}>
      <header className="topbar">
        {isMobile ? (
          <div className="mobile-title-wrap">
            <h1 className="mobile-title">{mobileTitle}</h1>
          </div>
        ) : (
          <div className="desktop-title-wrap">
            <h1 className="desktop-title">{mobileTitle}</h1>
          </div>
        )}
        {!isMobile ? (
          <div className="design-switch" role="group" aria-label="Dizayn">
            <span className="design-label">Dizayn</span>
            <button type="button" className={design === '1' ? 'active' : ''} onClick={() => setDesign('1')}>
              1-variant
            </button>
            <button type="button" className={design === '2' ? 'active' : ''} onClick={() => setDesign('2')}>
              2-variant
            </button>
          </div>
        ) : null}
        {isMobile ? (
          <div className="hdr-actions">
          <button
            className={`hbtn hbtn-live ${tab === 'tv' ? 'is-on' : ''}`}
            onClick={() => setTab('tv')}
            title="Jonli o‘yinlarni tomosha qilish"
          >
            🔴 Jonli
          </button>
          <button className="hbtn hbtn-premium" onClick={() => setPanel('premium')}>
            💎 Premium
          </button>
          <button className="hbtn hbtn-icon" onClick={() => setPanel('promo')} title="Promokod">
            🎁 Promokod
          </button>
          <button className="hbtn hbtn-icon" onClick={() => setPanel('feedback')} title="Izoh">
            💬 Izoh
          </button>
          {admin ? (
            <button className="hbtn hbtn-icon hbtn-admin" onClick={() => setPanel('admin')} title="Sozlamalar">
              ⚙️ Sozlamalar
            </button>
          ) : null}
        </div>
        ) : null}

        {isMobile ? (
        <div className="topbar-stats">
          {stats.map((s) => (
            <div className="mini-stat" key={s.label}>
              <b>{s.value}</b>
              <span>{s.label}</span>
            </div>
          ))}
        </div>
        ) : null}

        {/* Balans: "56 [+]" — raqam chapda, yonida alohida "+" tugmasi. */}
        <div className="wallet-box">
          <button
            type="button"
            className={`wallet-balance ${account.pro ? 'is-pro' : ''}`}
            onClick={() => setPanel('shop')}
            aria-label={`Balans: ${account.coins} tanga. Do‘konni ochish`}
          >
            <span className="coin-dot" aria-hidden="true">
              🪙
            </span>
            <b>{account.coins.toLocaleString()}</b>
          </button>
          <button
            type="button"
            className="wallet-plus"
            onClick={() => setPanel('shop')}
            aria-label="Balansni to‘ldirish"
            title="Balansni to‘ldirish"
          >
            +
          </button>
        </div>
      </header>

      {menu ? (
        <>
          <div className="menu-backdrop" onClick={() => setMenu(false)} />
          <div className="app-menu" role="menu" aria-label="Menyu">
            <button
              type="button"
              className="app-menu-profile"
              onClick={() => {
                setMenu(false);
                setPanel('profile');
              }}
            >
              👤 Profil
            </button>
            <div className="app-menu-grid">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  className={tab === t.id ? 'active' : ''}
                  onClick={() => {
                    setTab(t.id);
                    setMenu(false);
                  }}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="app-menu-row">
              <button
                onClick={() => {
                  setMenu(false);
                  setPanel('shop');
                }}
              >
                🪙 Do‘kon
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  setPanel('premium');
                }}
              >
                💎 Premium
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  setPanel('promo');
                }}
              >
                🎁 Promokod
              </button>
              <button
                onClick={() => {
                  setMenu(false);
                  setPanel('feedback');
                }}
              >
                💬 Izoh
              </button>
              {admin ? (
                <button
                  onClick={() => {
                    setMenu(false);
                    setPanel('admin');
                  }}
                >
                  ⚙️ Sozlamalar
                </button>
              ) : null}
            </div>
          </div>
        </>
      ) : null}

      {!isMobile ? (
        <aside className="side-nav" aria-label="Bo‘limlar">
          <nav className="side-nav-main">
            {TABS.map((t) => (
              <button
                key={t.id}
                className={tab === t.id && !panel ? 'active' : ''}
                onClick={() => {
                  setTab(t.id);
                  setPanel(null);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={t.icon} />
                </svg>
                <span>{t.label}</span>
              </button>
            ))}
          </nav>
          <div className="side-nav-bottom">
            <button className={panel === 'profile' ? 'active' : ''} onClick={() => setPanel('profile')}>
              👤 Profil
            </button>
            <button className={panel === 'shop' ? 'active' : ''} onClick={() => setPanel('shop')}>
              🪙 Do‘kon
            </button>
            <button className={panel === 'premium' ? 'active' : ''} onClick={() => setPanel('premium')}>
              💎 Premium
            </button>
            <button className={panel === 'promo' ? 'active' : ''} onClick={() => setPanel('promo')}>
              🎁 Promokod
            </button>
            <button className={panel === 'feedback' ? 'active' : ''} onClick={() => setPanel('feedback')}>
              💬 Izoh
            </button>
            {admin ? (
              <button className={panel === 'admin' ? 'active' : ''} onClick={() => setPanel('admin')}>
                ⚙️ Sozlamalar
              </button>
            ) : null}
          </div>
        </aside>
      ) : null}

      <main
        className={
          tab === 'play' || tab === 'puzzles'
            ? 'stage stage-fixed'
            : tab === 'pvp'
              ? 'stage stage-pvp'
              : 'stage'
        }
      >
        {error ? (
          <div className="card state-card">
            <h3>Ma’lumot yuklanmadi</h3>
            <p className="small muted">
              {error}. Avval <code>bun scripts/build-db.ts</code> buyrug‘ini ishga tushiring.
            </p>
          </div>
        ) : null}

        {tab === 'arena' ? (
          <Tournament
            inline
            onPlay={(code) => {
              setPvpCode(code.toUpperCase());
              setArenaGame(true);
              setTab('pvp');
            }}
          />
        ) : null}

        {tab === 'rating' ? <Rating /> : null}

        {tab === 'tv' ? <Tv onGoPvp={() => setTab('pvp')} /> : null}

        {tab === 'pvp' ? (
          <Pvp
            initialRoom={pvpCode ?? initialRoom}
            arenaMode={arenaGame}
            onQuickReview={(id) => {
              setQuickId(id);
              setPanel('quick');
            }}
            onHistory={() => {
              setHistoryId(null);
              setPanel('history');
            }}
            onHome={() => {
              setPanel(null);
              if (arenaGame) {
                setArenaGame(false);
                setPvpCode(null);
                setTab('arena');
              } else {
                setTab('play');
              }
            }}
          />
        ) : null}

        {!data && !error && tab !== 'pvp' && tab !== 'tv' ? (
          <div className="card state-card">
            <div className="logo" aria-hidden="true" style={{ margin: '0 auto 12px' }}>
              <svg viewBox="0 0 24 24">
                <circle cx="12" cy="8.4" r="4.2" />
                <circle cx="12" cy="15.8" r="6" />
                <path d="M6 21.6h12v1.6H6z" />
              </svg>
            </div>
            <div className="loader" aria-hidden="true" />
            <p className="muted">Yuklanmoqda...</p>
          </div>
        ) : null}

        {data ? (
          <>
            {tab === 'play' ? (
              <Play
                engine={engine}
                onLive={onLive}
                externalArrow={arrow}
                onCoach={() => setChatOpen(true)}
                onPremium={() => setPanel('premium')}
              />
            ) : null}
            {tab === 'free' ? <FreeBoard engine={engine} onLive={onLive} /> : null}
            {tab === 'puzzles' ? <Puzzles counts={data.meta.puzzlesByLevel} /> : null}
            {tab === 'library' ? (
              <Library openings={data.openings} tactics={data.tactics} endgames={data.endgames} />
            ) : null}
            {tab === 'data' ? <Import meta={data.meta} games={data.games} /> : null}
          </>
        ) : null}
      </main>

      {panel === 'profile' ? (
        <Account
          onClose={() => setPanel(null)}
          onPremium={() => setPanel('premium')}
          onPromo={() => setPanel('promo')}
          onHistory={() => {
            setHistoryId(null);
            setPanel('history');
          }}
        />
      ) : null}
      {panel === 'premium' ? <Premium onClose={() => setPanel(null)} /> : null}
      {panel === 'shop' ? <Shop onClose={() => setPanel(null)} /> : null}
      {panel === 'promo' ? <Promo onClose={() => setPanel(null)} /> : null}
      {panel === 'feedback' ? <Feedback onClose={() => setPanel(null)} user={{ name: account.name || tgUser?.name, id: tgUser?.id ?? null, username: tgUser?.username ?? null }} /> : null}
      {panel === 'admin' && admin ? (
        <Admin onClose={() => setPanel(null)} onCombos={() => setPanel('combos')} onReels={() => setPanel('reels')} />
      ) : null}
      {panel === 'combos' && admin ? <Combinations onClose={() => setPanel(null)} /> : null}
      {panel === 'reels' && admin ? <ReelsStudio onClose={() => setPanel(null)} /> : null}
      {panel === 'tournament' ? (
        <Tournament
          onClose={() => setPanel(null)}
          onPlay={(code) => {
            setPvpCode(code.toUpperCase());
            setArenaGame(true);
            setPanel(null);
            setTab('pvp');
          }}
        />
      ) : null}
      {panel === 'quick' && quickId ? (
        <QuickReview
          roomId={quickId}
          onClose={() => setPanel(null)}
          onFull={(id) => {
            setHistoryId(id);
            setPanel('history');
          }}
        />
      ) : null}
      {panel === 'history' ? (
        <History
          engine={engine}
          initialId={historyId}
          onClose={() => setPanel(null)}
          onPremium={() => setPanel('premium')}
          onShop={() => setPanel('shop')}
        />
      ) : null}

      {chatOpen && data ? (
        <CoachChat
          engine={engine}
          live={live}
          openings={data.openings}
          side={live.side}
          onArrow={showArrow}
          onClose={() => setChatOpen(false)}
        />
      ) : null}

      {isMobile ? (
        <>
          {moreOpen ? (
            <div className="more-backdrop" onClick={() => setMoreOpen(false)} />
          ) : null}
          {moreOpen ? (
            <div className="more-sheet" role="dialog" aria-label="Yana">
              <div className="more-sheet-head">
                <h3>Yana</h3>
              </div>
              <div className="design-switch design-switch-mobile" role="group" aria-label="Dizayn">
                <span className="design-label">Dizayn</span>
                <button type="button" className={design === '1' ? 'active' : ''} onClick={() => setDesign('1')}>
                  1-variant
                </button>
                <button type="button" className={design === '2' ? 'active' : ''} onClick={() => setDesign('2')}>
                  2-variant
                </button>
              </div>
              <div className="more-grid">
                {[
                  { icon: '📊', label: 'Reyting', action: () => setTab('rating') },
                  { icon: '♟', label: 'Erkin doska', action: () => setTab('free') },
                  { icon: '📚', label: 'Kutubxona', action: () => setTab('library') },
                  { icon: '🗄', label: 'Baza', action: () => setTab('data') },
                  { icon: '📺', label: 'Jonli TV', action: () => setTab('tv') },
                  { icon: '👤', label: 'Profil', action: () => setPanel('profile') },
                  { icon: '🪙', label: 'Do‘kon', action: () => setPanel('shop') },
                  { icon: '💎', label: 'Premium', action: () => setPanel('premium') },
                  { icon: '🎁', label: 'Promokod', action: () => setPanel('promo') },
                  { icon: '💬', label: 'Izoh', action: () => setPanel('feedback') },
                  ...(admin ? [{ icon: '⚙️', label: 'Sozlamalar', action: () => setPanel('admin') }] : []),
                ].map((item) => (
                  <button
                    key={item.label}
                    onClick={() => {
                      item.action();
                      setMoreOpen(false);
                    }}
                  >
                    <span className="more-icon" aria-hidden="true">{item.icon}</span>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          <nav className="bottom-nav" aria-label="Asosiy menyu">
            {[
              { id: 'play', label: 'O‘yin', icon: 'M4 5h16v11H4zM9 20h6M12 16v4' },
              { id: 'pvp', label: 'PVP', icon: 'M7 4l3 3-4 4-3-3zM17 4l3 3-4 4-3-3zM8 16h8v4H8zM12 11v5' },
              { id: 'puzzles', label: 'Masalalar', icon: 'M12 3l2.6 6.2 6.4.5-4.9 4.2 1.5 6.3L12 16.9 6.4 20.2l1.5-6.3L3 9.7l6.4-.5z' },
              { id: 'arena', label: 'Turnir', icon: 'M5 3h14v18l-7-4.5L5 21z' },
            ].map((item) => (
              <button
                key={item.id}
                className={tab === item.id && !panel ? 'active' : ''}
                onClick={() => {
                  setTab(item.id as Tab);
                  setPanel(null);
                  setMoreOpen(false);
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={item.icon} />
                </svg>
                {item.label}
              </button>
            ))}
            <button className={moreOpen ? 'active' : ''} onClick={() => setMoreOpen((v) => !v)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
              </svg>
              Yana
            </button>
          </nav>
        </>
      ) : null}
    </div>
  );
}
