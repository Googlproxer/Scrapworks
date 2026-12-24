/** Bootstrap warms the runtime without constructing or advancing a gameplay world. */
export const SIMULATION_WARMUP = { kind: 'simulation-warmup', version: 1 } as const;

export const SIMULATION_READY = { kind: 'simulation-ready', version: 1 } as const;

/** Sent just before the worker fails, because its native error event carries no stack. */
export interface SimulationFault {
  readonly kind: 'simulation-fault';
  readonly stack: string;
}

export function isSimulationFault(value: unknown): value is SimulationFault {
  return (
    isBootstrapMessage(value, 'simulation-fault') &&
    typeof (value as Partial<SimulationFault>).stack === 'string'
  );
}

export function isBootstrapMessage(value: unknown, kind: string): boolean {
  return !!value && typeof value === 'object' && 'kind' in value && value.kind === kind;
}

export function isBootstrapVersion(value: unknown): boolean {
  return !!value && typeof value === 'object' && 'version' in value && value.version === 1;
}
