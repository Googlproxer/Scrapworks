import { DOCUMENT, inject, InjectionToken } from '@angular/core';

/** Shared with the startup script in index.html, which covers the time before any code has loaded. */
const RELOADED_AT = 'scrapworks:reloaded-at';
const RETRY_AFTER_MS = 60_000;

/** Chromium, Firefox and Safari each word a failed `import()` differently. */
const MISSING_FILE = /dynamically imported module|importing a module script failed/i;

/**
 * Publishing a version removes the previous one's files, but a reopened tab still starts from the
 * page the browser kept. Reloading fetches the current page. Returns whether a reload has begun; it
 * is tried once a minute at most, so a file that is really missing still reaches the error screen.
 */
export type MissingFileReload = (error: unknown) => boolean;

export function createMissingFileReload(
  storage: () => Pick<Storage, 'getItem' | 'setItem'>,
  reload: () => void,
): MissingFileReload {
  return (error) => {
    if (!(error instanceof Error) || !MISSING_FILE.test(error.message)) return false;
    try {
      const store = storage();
      if (Date.now() - Number(store.getItem(RELOADED_AT)) < RETRY_AFTER_MS) return false;
      store.setItem(RELOADED_AT, String(Date.now()));
    } catch {
      // Without storage a repeated failure could not be told apart, and would reload for ever.
      return false;
    }
    reload();
    return true;
  };
}

export const MISSING_FILE_RELOAD = new InjectionToken<MissingFileReload>('MissingFileReload', {
  providedIn: 'root',
  factory: () => {
    const view = inject(DOCUMENT).defaultView;
    return view
      ? createMissingFileReload(
          () => view.sessionStorage,
          () => view.location.reload(),
        )
      : () => false;
  },
});
