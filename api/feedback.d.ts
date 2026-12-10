/** `api/feedback.js` — Vercel funksiyasining tipi (dev proksi uchun). */
import type { IncomingMessage, ServerResponse } from 'node:http';

export interface FeedbackRequest extends IncomingMessage {
  body?: unknown;
}

export default function handler(req: FeedbackRequest, res: ServerResponse): Promise<unknown>;
