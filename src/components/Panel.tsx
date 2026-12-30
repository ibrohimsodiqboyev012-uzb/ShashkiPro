import type { ReactNode } from 'react';

/** Barcha panellar uchun umumiy oyna (glassmorphism). */
export function Panel({
  title,
  onClose,
  children,
  wide = false,
  inline = false,
}: {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  wide?: boolean;
  /** `true` — panel modal emas, sahifa ichida (bo‘limda) ko‘rinadi. */
  inline?: boolean;
}) {
  if (inline) {
    return (
      <div className="acct-panel is-inline" role="region" aria-label={title}>
        <div className="acct-head">
          <b>{title}</b>
        </div>
        <div className="acct-body">{children}</div>
      </div>
    );
  }
  return (
    <div className="acct-overlay" role="dialog" aria-label={title} onClick={onClose}>
      <div className={`acct-panel${wide ? ' is-wide' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="acct-head">
          <b>{title}</b>
          <button className="btn btn-mini" onClick={onClose} aria-label="Yopish">
            ×
          </button>
        </div>
        <div className="acct-body">{children}</div>
      </div>
    </div>
  );
}
