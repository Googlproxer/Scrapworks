import { keepStartRequest, takeStartRequest } from './start-request';

describe('start request kept across a reload', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.useRealTimers();
    sessionStorage.clear();
  });

  it('is handed over once', () => {
    keepStartRequest(sessionStorage, { start: 'load', token: 'save-1' });
    expect(takeStartRequest(sessionStorage)).toEqual({ start: 'load', token: 'save-1' });
    expect(takeStartRequest(sessionStorage)).toBeNull();
    keepStartRequest(sessionStorage, { start: 'new' });
    expect(takeStartRequest(sessionStorage)).toEqual({ start: 'new' });
  });

  it('is ignored when it is old or damaged', () => {
    vi.useFakeTimers();
    keepStartRequest(sessionStorage, { start: 'new' });
    vi.advanceTimersByTime(6 * 60_000);
    expect(takeStartRequest(sessionStorage)).toBeNull();
    const key = 'scrapworks:start-after-reload';
    for (const text of ['{', 'null', JSON.stringify({ start: 'delete', at: Date.now() })]) {
      sessionStorage.setItem(key, text);
      expect(takeStartRequest(sessionStorage)).toBeNull();
    }
  });
});
