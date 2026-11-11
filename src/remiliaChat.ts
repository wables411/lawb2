/**
 * Post to RemiliaNET global chat as the signed-in user.
 *
 * POST /api/v1/global-chat/messages — scope `remilia:chat.write`, user-delegated
 * token only. The API is CORS-open for bearer requests, so this goes straight
 * from the browser to remilia.net: no lawb function, no lawb database.
 */
import { REMILIA_API_BASE, REMILIA_ORIGIN } from './config/remiliaNet';
import { clearRemiliaSession, getRemiliaAccessToken } from './remiliaSession';

export const REMILIA_CHAT_WRITE_SCOPE = 'remilia:chat.write';
/** The mirror shows at most this many characters of a message, so do not let people type more. */
export const REMICHAT_MAX_CHARS = 1000;
/** Documented limit is one message per 2 seconds. */
export const REMICHAT_COOLDOWN_MS = 2500;

export interface RemichatMessage {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  text: string;
  created_at: number;
}

export type RemichatPostCode =
  | 'reconnect' // no usable session — sign in with RemiliaNET again
  | 'no_scope' // lawb.xyz's client has not been granted chat.write
  | 'forbidden' // muted / not allowed to post
  | 'slow_down'
  | 'invalid'
  | 'offline'
  | 'failed';

export class RemichatPostError extends Error {
  code: RemichatPostCode;
  constructor(code: RemichatPostCode) {
    super(code);
    this.code = code;
  }
}

/** HTTP status + API error code → what went wrong, in our terms. */
export function classifyPostFailure(status: number, apiCode: string | undefined): RemichatPostCode {
  if (status === 401) return 'reconnect';
  if (status === 403) {
    if (apiCode === 'insufficient_scope') return 'no_scope';
    if (apiCode === 'requires_user') return 'reconnect';
    return 'forbidden';
  }
  if (status === 429) return 'slow_down';
  if (status === 400 || status === 413) return 'invalid';
  return 'failed';
}

/** One sentence per failure; `reconnect` tells the composer to offer the sign-in button. */
export function describePostError(code: RemichatPostCode): { message: string; reconnect?: boolean } {
  switch (code) {
    case 'reconnect':
      return { message: 'Your RemiliaNET session ended.', reconnect: true };
    case 'no_scope':
      return { message: 'RemiliaNET has not switched on posting for lawb.xyz yet.' };
    case 'forbidden':
      return { message: 'RemiliaNET is not letting this account post right now.' };
    case 'slow_down':
      return { message: 'Too fast — wait a couple of seconds.' };
    case 'invalid':
      return { message: 'RemiliaNET rejected that message.' };
    case 'offline':
      return { message: 'Could not reach RemiliaNET. Your message was not sent.' };
    default:
      return { message: 'Not sent. Try again.' };
  }
}

/** Default avatars come absolute; NFT avatars come as /imgproxy/… (same rule as the mirror). */
function absoluteAvatar(u: unknown): string | null {
  if (typeof u !== 'string' || !u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  return `${REMILIA_ORIGIN}${u.startsWith('/') ? '' : '/'}${u}`;
}

/** API message shape → the mirror's flat shape, so a fresh post renders like any other row. */
export function toRemichatMessage(raw: any): RemichatMessage | null {
  if (!raw || (typeof raw.id !== 'string' && typeof raw.id !== 'number')) return null;
  const author = raw.author && typeof raw.author === 'object' ? raw.author : {};
  return {
    id: String(raw.id),
    handle: typeof author.handle === 'string' ? author.handle : '',
    display_name: typeof author.display_name === 'string' ? author.display_name : '',
    avatar_url: absoluteAvatar(author.avatar_url ?? author.pfp_url),
    text: typeof raw.text === 'string' ? raw.text : '',
    created_at: typeof raw.created_at === 'number' ? raw.created_at : Date.now(),
  };
}

async function send(token: string, text: string): Promise<Response> {
  try {
    return await fetch(`${REMILIA_API_BASE}/global-chat/messages`, {
      method: 'POST',
      credentials: 'omit',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  } catch {
    throw new RemichatPostError('offline');
  }
}

/** Post `text` as the wallet's linked RemiliaNET account. Throws {@link RemichatPostError}. */
export async function postRemichatMessage(walletKey: string, rawText: string): Promise<RemichatMessage> {
  const text = rawText.trim().slice(0, REMICHAT_MAX_CHARS);
  if (!text) throw new RemichatPostError('invalid');

  let token = await getRemiliaAccessToken(walletKey);
  if (!token) throw new RemichatPostError('reconnect');

  let res = await send(token, text);
  if (res.status === 401) {
    // Access token died early — one forced refresh, one retry.
    token = await getRemiliaAccessToken(walletKey, true);
    if (!token) throw new RemichatPostError('reconnect');
    res = await send(token, text);
  }

  const body = (await res.json().catch(() => null)) as { data?: unknown; error?: { code?: string } } | null;
  if (!res.ok) {
    const code = classifyPostFailure(res.status, body?.error?.code);
    if (code === 'reconnect') clearRemiliaSession(walletKey);
    throw new RemichatPostError(code);
  }
  const message = toRemichatMessage(body?.data);
  if (!message) throw new RemichatPostError('failed');
  return message;
}
