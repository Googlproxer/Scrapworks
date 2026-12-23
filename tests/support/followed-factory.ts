import assert from 'node:assert/strict';
import type { EntityData, WorldResources } from '@contracts/simulation';
import { packData, unpackData } from '@core/packed-data';
import type { FactorySystem } from '@simulation/factory';
import type { SimulationEntity } from '@simulation/opening-context';
import { SaveAssembler } from '@simulation/save-assembler';
import { SaveFollower } from '@simulation/save-follower';
import { packTotals } from '@simulation/totals-copy';

const COMPONENTS = ['transform', 'building', 'machine', 'transport'] as const;

function record(entity: SimulationEntity): EntityData {
  const data: EntityData = { id: entity.id, kind: entity.kind };
  for (const key of COMPONENTS)
    if (entity[key] !== undefined) Object.assign(data, { [key]: entity[key] });
  return data;
}

/** Follows a factory as the save worker does, and compares what it would save with the records. */
export class FollowedFactory {
  private readonly follower = new SaveFollower();
  private readonly assembler = new SaveAssembler();

  public follow(system: FactorySystem): void {
    system.prepareSave();
    const follow = this.follower.advance(system.followed());
    if (follow) this.assembler.follow(follow);
  }

  public check(
    system: FactorySystem,
    {
      entities,
      player,
      resources,
    }: {
      entities: readonly SimulationEntity[];
      player: SimulationEntity;
      resources: WorldResources;
    },
    label: string,
  ): void {
    const saved = this.assembler.save({
      version: 5,
      contentVersion: 'test',
      worldId: resources.worldId,
      mapKey: 'test',
      tick: resources.tick,
      resources: packTotals(resources),
      others: packData([{ id: player.id, kind: player.kind, transform: player.transform }]),
      ...structuredClone(system.save(this.follower)),
      physics: {
        format: 4,
        engine: 'rapier3d',
        engineVersion: 'test',
        player: { x: 0, y: 0, z: 0 },
        verticalVelocity: 0,
        moving: [],
      },
    });
    const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);
    const actual = saved.regions.flatMap(({ bytes }) => unpackData(bytes) as EntityData[]);
    for (const entity of entities) system.sync(entity);
    system.transport.syncConnections();
    assert.deepEqual(actual.sort(byId), entities.map(record).sort(byId), `${label} buildings`);
    assert.deepEqual(unpackData(saved.resources), resources, `${label} totals`);
  }
}
