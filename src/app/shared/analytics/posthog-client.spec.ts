interface SentEvent {
  readonly event: string;
  readonly properties: Record<string, unknown>;
}

/** Uses the real library, with only the network replaced. */
describe('PostHog client', () => {
  it('sends only our events, without private details, and leaves nothing behind when stopped', async () => {
    // PostHog ignores automated browsers, so the test browser has to look like a player's.
    const { userAgent } = navigator;
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent.replace('Headless', ''));
    vi.spyOn(navigator, 'webdriver', 'get').mockReturnValue(false);
    const bodies: Promise<string>[] = [];
    const addresses: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      addresses.push(input instanceof Request ? input.url : String(input));
      if (init?.body) bodies.push(readBody(init.body));
      return new Response('{}', { status: 200 });
    });
    const beacon = vi.spyOn(navigator, 'sendBeacon').mockReturnValue(true);
    const before = storedKeys();
    // Loaded after the network is replaced, because PostHog keeps the `fetch` it finds on loading.
    const { createPostHogClient } = await import('./posthog-client');
    const client = createPostHogClient({
      token: 'phc_test',
      host: 'https://analytics.test',
      version: 'v1',
    });
    document.body.click();
    client.capture('game_started', { start: 'new' });
    client.captureError(new Error('x'.repeat(2000)), { platform: 'web' });
    await vi.waitFor(() => expect(bodies.length).toBeGreaterThan(0), { timeout: 8000 });
    await vi.waitFor(async () => expect(await sent()).toHaveLength(2), { timeout: 8000 });

    async function sent(): Promise<SentEvent[]> {
      const batches = await Promise.all(bodies);
      return batches.flatMap((body) => {
        const value = JSON.parse(body) as SentEvent | SentEvent[] | { batch: SentEvent[] };
        return Array.isArray(value) ? value : 'batch' in value ? value.batch : [value];
      });
    }

    const [started, fault] = await sent();
    expect(started.event).toBe('game_started');
    expect(started.properties).toMatchObject({ start: 'new', $geoip_disable: true });
    for (const property of ['$current_url', '$referrer', '$raw_user_agent', '$timezone', '$ip'])
      expect(started.properties).not.toHaveProperty(property);
    expect(Object.keys(started.properties).join()).not.toContain('$session_entry_');
    expect(fault.event).toBe('$exception');
    const [exception] = fault.properties['$exception_list'] as { value: string }[];
    expect(exception.value).toHaveLength(500);
    expect(addresses.every((address) => address.startsWith('https://analytics.test/'))).toBe(true);
    expect(document.querySelector('script[src*="analytics.test"]')).toBeNull();
    expect(storedKeys()).not.toEqual(before);

    client.stop();
    expect(storedKeys()).toEqual(before);
    client.capture('game_started', { start: 'load' });
    client.resume();
    client.capture('game_started', { start: 'continue' });
    await vi.waitFor(async () => expect(await sent()).toHaveLength(3), { timeout: 8000 });
    const resumed = (await sent())[2];
    expect(resumed.properties['start']).toBe('continue');
    expect(resumed.properties['distinct_id']).not.toBe(started.properties['distinct_id']);
    client.stop();

    // One requested report arrives by itself, and the player learns when it does not.
    const { sendPostHogReport } = await import('./posthog-client');
    const settings = { token: 'phc_test', host: 'https://analytics.test', version: 'v1' };
    await sendPostHogReport(settings, new Error('y'.repeat(2000)), { platform: 'web' });
    expect(storedKeys()).toEqual(before);
    expect(await sent()).toHaveLength(4);
    const report = (await sent())[3];
    expect(report).toMatchObject({ api_key: 'phc_test', event: '$exception' });
    expect(report.properties).toMatchObject({ platform: 'web', $geoip_disable: true });
    expect(report.properties).not.toHaveProperty('$current_url');
    expect(report.properties['distinct_id']).not.toBe(resumed.properties['distinct_id']);
    const [reported] = report.properties['$exception_list'] as {
      value: string;
      stacktrace: { frames: unknown[] };
    }[];
    expect(reported.value).toHaveLength(500);
    expect(reported.stacktrace.frames.length).toBeGreaterThan(0);
    vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 503 }));
    await expect(sendPostHogReport(settings, new Error('z'), {})).rejects.toThrow('503');
    expect(beacon).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  }, 30_000);
});

function storedKeys(): string[] {
  return [
    ...Object.keys(localStorage),
    ...Object.keys(sessionStorage),
    ...document.cookie.split('; ').map((cookie) => cookie.split('=')[0]),
  ].sort();
}

async function readBody(body: BodyInit): Promise<string> {
  const bytes = new Uint8Array(await new Response(body).arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}
