import type { EnvironmentResources } from '@contracts/environment';
import type { WorldResources } from '@contracts/simulation';
import { packData, unpackData } from '@core/packed-data';

/** Values by place in each chunk of the map, such as land health and vehicle tracks. */
type Chunks = Record<string, Record<string, number>>;

/** Chunk names, places and values each run on, because one long text copies faster than many. */
interface FlatChunks {
  readonly names: string;
  readonly sizes: Uint8Array;
  readonly places: string;
  readonly values: Uint8Array;
}

/** Neither chunk names nor places hold a space. */
const SEPARATOR = ' ';

const bytesOf = (values: Float64Array): Uint8Array => new Uint8Array(values.buffer);

const numbers = (values: readonly number[]): Uint8Array => bytesOf(Float64Array.from(values));

/** The bytes are copied first, since a packed value can start anywhere. */
const readNumbers = (bytes: Uint8Array): number[] =>
  Array.from(new Float64Array(bytes.slice().buffer));

const joined = (names: readonly string[]): string => names.join(SEPARATOR);

const split = (names: string): string[] => (names ? names.split(SEPARATOR) : []);

function flatten(chunks: Chunks): FlatChunks {
  const names = Object.keys(chunks);
  const places: string[] = [];
  const sizes: number[] = [];
  const values: number[] = [];
  for (const name of names) {
    const chunk = Object.keys(chunks[name]);
    places.push(joined(chunk));
    sizes.push(chunk.length);
    for (const value of Object.values(chunks[name])) values.push(value);
  }
  return {
    names: joined(names),
    sizes: numbers(sizes),
    places: joined(places.filter((chunk) => chunk)),
    values: numbers(values),
  };
}

function unflatten(flat: FlatChunks): Chunks {
  const places = split(flat.places);
  const values = readNumbers(flat.values);
  const sizes = readNumbers(flat.sizes);
  let at = 0;
  return Object.fromEntries(
    split(flat.names).map((name, chunk) => {
      const start = at;
      at += sizes[chunk];
      return [
        name,
        Object.fromEntries(places.slice(start, at).map((place, i) => [place, values[start + i]])),
      ];
    }),
  );
}

type FlatEnvironment = Omit<
  EnvironmentResources,
  'connections' | 'health' | 'landscapeHealth' | 'suppressedLand' | 'sources'
> & {
  readonly health: Uint8Array;
  readonly landscapeHealth?: FlatChunks;
  readonly suppressedLand?: string;
  readonly sources: readonly (Omit<EnvironmentResources['sources'][number], 'cells'> & {
    readonly cells: Uint8Array;
  })[];
};

type FlatTotals = Omit<WorldResources, 'factory' | 'environment' | 'groundWear'> & {
  readonly environment: FlatEnvironment;
  readonly groundWear?: FlatChunks;
};

/** Pack the world totals without the lists that are followed. The land is copied as plain numbers. */
export function packTotals(resources: WorldResources): Uint8Array {
  const { environment, groundWear, ...totals } = resources;
  delete totals.factory;
  const { health, landscapeHealth, suppressedLand, sources, ...rest } = environment!;
  const others: Partial<EnvironmentResources> = rest;
  delete others.connections;
  return packData({
    ...totals,
    ...(groundWear ? { groundWear: flatten(groundWear) } : {}),
    environment: {
      ...rest,
      health: numbers(health),
      ...(landscapeHealth ? { landscapeHealth: flatten(landscapeHealth) } : {}),
      ...(suppressedLand ? { suppressedLand: joined(Object.keys(suppressedLand)) } : {}),
      sources: sources.map((source) => ({ ...source, cells: numbers(source.cells) })),
    },
  } satisfies FlatTotals);
}

/** The totals as they were, still without the lists that are followed. */
export function unpackTotals(bytes: Uint8Array): Omit<WorldResources, 'environment'> & {
  readonly environment: Omit<EnvironmentResources, 'connections'>;
} {
  const { environment, groundWear, ...totals } = unpackData(bytes) as FlatTotals;
  const { health, landscapeHealth, suppressedLand, sources, ...rest } = environment;
  return {
    ...totals,
    ...(groundWear ? { groundWear: unflatten(groundWear) } : {}),
    environment: {
      ...rest,
      health: readNumbers(health),
      ...(landscapeHealth ? { landscapeHealth: unflatten(landscapeHealth) } : {}),
      ...(suppressedLand === undefined
        ? {}
        : {
            suppressedLand: Object.fromEntries(
              split(suppressedLand).map((place) => [place, true] as const),
            ),
          }),
      sources: sources.map((source) => ({ ...source, cells: readNumbers(source.cells) })),
    },
  };
}
