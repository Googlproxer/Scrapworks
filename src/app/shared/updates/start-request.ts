import type { SaveStart } from '../../../persistence/save-coordinator';

/** A game to open as soon as the page has reloaded. */
export interface StartRequest {
  readonly start: SaveStart;
  /** The save to load. Without one, Continue takes the newest. */
  readonly token?: string;
}

const KEY = 'scrapworks:start-after-reload';
/** A request left behind by a reload that never happened must not start a game much later. */
const EXPIRES_AFTER_MS = 5 * 60_000;

type RequestStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function keepStartRequest(storage: RequestStorage, request: StartRequest): void {
  storage.setItem(KEY, JSON.stringify({ ...request, at: Date.now() }));
}

/** Returns the kept request once, so that a game which fails to open is not tried for ever. */
export function takeStartRequest(storage: RequestStorage): StartRequest | null {
  try {
    const text = storage.getItem(KEY);
    if (!text) return null;
    storage.removeItem(KEY);
    const { start, token, at }: Record<string, unknown> = JSON.parse(text);
    if (typeof at !== 'number' || Math.abs(Date.now() - at) > EXPIRES_AFTER_MS) return null;
    if (start !== 'new' && start !== 'continue' && start !== 'load') return null;
    return typeof token === 'string' ? { start, token } : { start };
  } catch {
    return null;
  }
}
