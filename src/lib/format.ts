/** Centipawn score as a signed draughts score: +1.4 / −0.9 / 0.0 */
export function fmtScore(cp: number): string {
  if (!Number.isFinite(cp)) return '—';
  const abs = Math.abs(cp);
  if (abs >= 900_000) return cp > 0 ? '+∞' : '−∞';
  const value = (abs / 100).toFixed(1);
  if (Number(value) === 0) return '0.0';
  return `${cp > 0 ? '+' : '−'}${value}`;
}

export function moveNumber(index: number): string {
  return `${Math.floor(index / 2) + 1}.`;
}
