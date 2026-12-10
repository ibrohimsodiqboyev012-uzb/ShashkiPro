/** `api/promo.js` — Vercel funksiyasining tipi (dev proksi uchun). */
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface PromoRequest extends IncomingMessage {
  body?: unknown;
}

export default function handler(req: PromoRequest, res: ServerResponse): Promise<unknown>;
