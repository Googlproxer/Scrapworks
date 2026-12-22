import assert from 'node:assert/strict';
import type { FactorySummary } from '@contracts/factory';
import type { FactorySystem } from '@simulation/factory';
import { FactoryCache } from '../../src/session/factory-cache';

const byId = <T extends { readonly id: string }>(list: readonly T[] = []): T[] =>
  [...list].sort((a, b) => (a.id < b.id ? -1 : 1));

/** Lists have no fixed order, and only a publication says which land has changed. */
function comparable({ environment, transport, ...rest }: FactorySummary): unknown {
  return {
    ...rest,
    environment: {
      ...environment,
      landscapeHealth: undefined,
      connections: byId(environment?.connections),
    },
    transport: {
      connections: byId(transport?.connections),
      segments: byId(transport?.segments),
      jams: byId(transport?.jams),
    },
    networks: byId(rest.networks),
    alerts: byId(rest.alerts),
    connections: byId(rest.connections),
  };
}

/** Receives a factory's publications as the page does. The factory must fit near the player. */
export class PublishedFactory {
  private readonly cache = new FactoryCache();
  private started = false;

  /** Publish once and check that the page now has the same picture as the factory itself. */
  public check(system: FactorySystem, label: string): void {
    const update = structuredClone(system.publish(!this.started));
    this.started = true;
    assert.deepEqual(
      comparable(this.cache.apply(update)),
      comparable(system.summary(true)),
      `${label} published`,
    );
  }
}
