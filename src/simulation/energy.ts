import { ENVIRONMENT_SETTINGS as settings, energyRules } from '@content/environment';
import { FACTORY_SETTINGS } from '@content/factory';
import { LEGACY_OPENING } from '@content/opening';
import type { SimulationEntity } from './opening-context';
import type { PowerNetworkSummary } from '@contracts/factory';
import type { FactoryContext } from './factory';
import { EnvironmentSystem } from './environment';
import type { PowerNetwork } from './power-network';
import { weatherFactors } from './weather';
import { consumeWater, waterQuality, waterVolume } from './water';
import { quantity, transact } from './domain/inventory';

interface CoalPlan {
  entity: SimulationEntity;
  watts: number;
}

/** What each network can generate this tick, before anyone draws from it. */
interface NetworkPlan {
  network: PowerNetwork;
  renewable: number;
  coal: CoalPlan[];
  discharge: number;
}

/** Watts from one of each renewable. */
interface RenewableRates {
  solar: number;
  wind: number;
}

/** Dispatch plans capacity; final settlement charges fuel/storage against actual performed work. */
export class EnergySystem {
  private plans: NetworkPlan[] = [];

  private readonly rules;

  public constructor(
    private readonly context: FactoryContext,
    private readonly environment: EnvironmentSystem,
    private readonly onFuelTaken: (generator: SimulationEntity) => void,
  ) {
    this.rules = energyRules(context.catalogue);
  }

  private rates(tick: number): RenewableRates {
    const factors = weatherFactors(
      this.environment.state.weather,
      tick,
      this.context.resources.tick,
    );
    return {
      solar: FACTORY_SETTINGS.solarWatts * factors.daylight,
      wind:
        (FACTORY_SETTINGS.windFloorWatts + FACTORY_SETTINGS.windVariableWatts * factors.wind) *
        factors.windScale,
    };
  }

  /** Set each network's supply from the demand it already carries. */
  public plan(networks: readonly PowerNetwork[], delta: number): void {
    this.plans = [];
    this.environment.pollutionRate = 0;
    this.environment.renewableAvailable =
      this.environment.renewableUsed =
      this.environment.coalUsed =
      this.environment.batteryRate =
      this.environment.forecastRenewable =
        0;
    const { tick } = this.context.resources;
    const outlook: RenewableRates[] = [];
    for (let ahead = 0; ahead <= settings.forecastSeconds; ahead += 5)
      outlook.push(this.rates(tick + ahead * 20));
    for (const network of networks) {
      network.supply = network.used = network.curtailed = 0;
      if (network.id === null) continue;
      const { batteries, demand } = network;

      const renewables = ({ solar, wind }: RenewableRates) =>
        network.solarPanels * solar + network.windTurbines * wind;

      const renewable = renewables(outlook[0]);
      const forecast = outlook.reduce(
        (least, rates) => Math.min(least, renewables(rates)),
        Infinity,
      );
      const charging = batteries.reduce(
        (n, e) =>
          n +
          Math.min(
            settings.batteryWatts,
            Math.max(0, settings.batteryJoules - e.machine!.utility!.charge) /
              settings.forecastSeconds /
              settings.batteryEfficiency,
          ),
        0,
      );
      const coal: NetworkPlan['coal'] = [];
      for (const entity of network.generators) {
        const machine = entity.machine!,
          data = machine.utility!;
        const available =
          (data.fuelEnergy > 1e-8 || quantity(machine.input, 'coal') > 0) &&
          waterVolume(data.water) > 1e-8;
        const needed = machine.enabled && available && forecast < demand + charging - 1e-8;
        data.hold = Math.max(0, data.hold - delta);
        if (!available) {
          data.phase = 'off';
          data.transition = 0;
        } else if (data.phase === 'off' && needed && !data.hold) {
          data.phase = 'starting';
          data.transition = 0;
        } else if (data.phase === 'starting' && !needed) {
          data.phase = 'stopping';
          data.transition =
            (settings.coalStopSeconds * data.transition) / settings.coalStartSeconds;
        } else if (data.phase === 'running' && !needed && !data.hold) {
          data.phase = 'stopping';
          data.transition = settings.coalStopSeconds;
        }
        // A forecast reversal during shutdown reverses the ramp without a free full-output jump.
        else if (data.phase === 'stopping' && needed) {
          data.phase = 'starting';
          data.transition =
            (settings.coalStartSeconds * data.transition) / settings.coalStopSeconds;
        }
        if (data.phase === 'starting') {
          data.transition = Math.min(settings.coalStartSeconds, data.transition + delta);
          if (data.transition === settings.coalStartSeconds) {
            data.phase = 'running';
            data.hold = settings.coalHoldSeconds;
            data.transition = 0;
          }
        } else if (data.phase === 'stopping') {
          data.transition = Math.max(0, data.transition - delta);
          if (!data.transition) {
            data.phase = 'off';
            data.hold = settings.coalHoldSeconds;
          }
        }
        const ramp =
          data.phase === 'running'
            ? 1
            : data.phase === 'starting'
              ? data.transition / settings.coalStartSeconds
              : data.phase === 'stopping'
                ? data.transition / settings.coalStopSeconds
                : 0;
        const watts = Math.min(
          settings.coalWatts * ramp,
          (data.fuelEnergy + quantity(machine.input, 'coal') * this.rules.coalJoules) / delta,
          waterVolume(data.water) / settings.coalWaterPerJoule / delta,
        );
        coal.push({ entity, watts });
        data.generated = 0;
      }
      const discharge = batteries.reduce(
        (n, e) => n + Math.min(settings.batteryWatts, e.machine!.utility!.charge / delta),
        0,
      );
      this.plans.push({ network, renewable, coal, discharge });
      network.supply = renewable + coal.reduce((n, c) => n + c.watts, 0) + discharge;
      this.environment.renewableAvailable += renewable;
      this.environment.forecastRenewable += forecast;
    }
  }

  public settle(delta: number): void {
    for (const plan of this.plans) {
      const { network } = plan;
      const { batteries } = network;
      const actual = network.drawn / delta;
      const coalCapacity = plan.coal.reduce((n, c) => n + c.watts, 0);
      const deficit = Math.max(0, actual - plan.renewable - coalCapacity);
      let batteryOut = 0;
      if (deficit > 0) {
        const available = plan.discharge;
        for (const entity of batteries) {
          const data = entity.machine!.utility!,
            limit = Math.min(settings.batteryWatts, data.charge / delta);
          const used = available
            ? Math.min(data.charge, ((deficit * limit) / available) * delta)
            : 0;
          data.charge = Math.max(0, data.charge - used);
          batteryOut += used / delta;
        }
      }
      const chargeCapacity =
        deficit > 0
          ? 0
          : batteries.reduce(
              (n, e) =>
                n +
                Math.min(
                  settings.batteryWatts,
                  (settings.batteryJoules - e.machine!.utility!.charge) /
                    delta /
                    settings.batteryEfficiency,
                ),
              0,
            );
      const generated = Math.min(
        plan.renewable + coalCapacity,
        Math.max(0, actual - batteryOut) + chargeCapacity,
      );
      // Base load takes precedence; its slow transitions put the curtailment pressure on renewables.
      const coalUsed = Math.min(coalCapacity, generated),
        renewableUsed = Math.min(plan.renewable, Math.max(0, generated - coalUsed));
      const surplus = Math.max(0, generated - actual + batteryOut);
      if (surplus > 0 && chargeCapacity > 0)
        for (const entity of batteries) {
          const data = entity.machine!.utility!,
            limit = Math.min(
              settings.batteryWatts,
              (settings.batteryJoules - data.charge) / delta / settings.batteryEfficiency,
            );
          data.charge = Math.min(
            settings.batteryJoules,
            data.charge + ((surplus * limit) / chargeCapacity) * delta * settings.batteryEfficiency,
          );
        }
      for (const coal of plan.coal) {
        const data = coal.entity.machine!.utility!,
          joules = coalCapacity ? ((coalUsed * coal.watts) / coalCapacity) * delta : 0;
        if (joules > data.fuelEnergy + 1e-8) {
          const count = Math.ceil((joules - data.fuelEnergy) / this.rules.coalJoules);
          if (
            !transact(
              coal.entity.machine!.input,
              [{ item: 'coal', quantity: count }],
              [],
              (this.context.catalogue ?? LEGACY_OPENING).content,
            )
          )
            throw new Error('Coal dispatch exceeded reserved fuel');
          data.fuelEnergy += count * this.rules.coalJoules;
          this.onFuelTaken(coal.entity);
        }
        data.fuelEnergy = Math.max(0, data.fuelEnergy - joules);
        const water = consumeWater(
          this.environment.state.sources,
          data.water,
          joules * settings.coalWaterPerJoule,
        );
        const quality = waterQuality(water);
        const emissions =
          joules *
          this.rules.coalPollutionPerJoule *
          (2 - quality / 100) *
          (this.context.resources.research['pollution-mitigation']?.unlocked ? 0.6 : 1);
        data.negative += emissions;
        this.environment.pollutionRate += emissions / delta;
        data.generated = joules / delta;
      }
      network.used = actual;
      network.curtailed = Math.max(0, plan.renewable - renewableUsed);
      this.environment.renewableUsed += renewableUsed;
      this.environment.coalUsed += coalUsed;
      this.environment.batteryRate += surplus - batteryOut;
    }
  }

  /** Settled per-network figures; wired groups without a power source are left out. */
  public networks(): PowerNetworkSummary[] {
    return this.plans
      .map(({ network }) => ({
        id: network.id!,
        members: network.memberIds,
        sources: network.sources,
        available: network.supply,
        requested: network.demand,
        used: network.used,
        curtailed: network.curtailed,
        stored: network.batteries.reduce((n, e) => n + e.machine!.utility!.charge, 0),
        capacity: network.batteries.length * settings.batteryJoules,
      }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
}
