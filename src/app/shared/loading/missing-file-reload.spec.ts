import { createMissingFileReload } from './missing-file-reload';

describe('reloading for a missing file', () => {
  const missing = new TypeError(
    'Failed to fetch dynamically imported module: https://example.test/chunk-OLD.js',
  );

  function setup() {
    const stored = new Map<string, string>();
    const reload = vi.fn();
    const storage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    };
    return { reload, attempt: createMissingFileReload(() => storage, reload) };
  }

  afterEach(() => vi.useRealTimers());

  it.each([
    missing,
    new TypeError('error loading dynamically imported module: https://example.test/chunk-OLD.js'),
    new TypeError('Importing a module script failed.'),
  ])('reloads for $message', (error) => {
    const { attempt, reload } = setup();
    expect(attempt(error)).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('leaves other failures to the error screen', () => {
    const { attempt, reload } = setup();
    expect(attempt(new Error('WebGL is not supported'))).toBe(false);
    expect(attempt('Failed')).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload in a loop, but can help again after a later update', () => {
    vi.useFakeTimers();
    const { attempt, reload } = setup();
    expect(attempt(missing)).toBe(true);
    vi.advanceTimersByTime(5_000);
    expect(attempt(missing)).toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(attempt(missing)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload when it cannot remember having done so', () => {
    const reload = vi.fn();
    const attempt = createMissingFileReload(() => {
      throw new Error('Storage is blocked');
    }, reload);
    expect(attempt(missing)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
