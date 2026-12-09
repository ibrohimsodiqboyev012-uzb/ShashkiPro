type Env = Record<string, string | undefined>;

export interface CoachConfig {
  baseUrl: string;
  model: string;
  key: string;
  reasoning?: string;
}

export interface GroqConfig {
  baseUrl: string;
  model: string;
  visionModel: string;
  key: string;
}

export interface CoachReply {
  status: number;
  cached: boolean;
  body: unknown;
  /** Javob bergan provayder: 'groq' bo'lsa — Gemini ishlamay zaxiraga o'tgan. */
  provider?: string;
}

export declare const BUSY_MESSAGE: string;
export declare const NO_KEY_MESSAGE: string;

export declare function coachConfig(env?: Env): CoachConfig | null;
export declare function coachStatus(env?: Env): {
  llm: boolean;
  provider: string | null;
  model: string | null;
  fallback: string | null;
};
export declare function groqConfig(env?: Env): GroqConfig | null;
export declare function checkRate(ip: string, env?: Env): boolean;
export declare function coachChat(payload: unknown, env?: Env): Promise<CoachReply>;
