import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';
import { dayClock } from '@content/factory';
import { LEGACY_OPENING, openingCatalogue } from '@content/opening';
import { WEATHER_NAMES } from '../../game/status-strip/weather-label';
import type { InspectedSave } from '../inspected-save';
import { itemName, type Finding, type SavedFactory } from '../save-factory';

const NUMBERS = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

const fileSize = (bytes: number): string =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1024 ** 2
      ? `${NUMBERS.format(bytes / 1024)} KB`
      : `${NUMBERS.format(bytes / 1024 ** 2)} MB`;

function playTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes} min ${Math.floor(seconds % 60)} s`
    : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** What a save is, what is in it, and anything in it that looks wrong. */
@Component({
  selector: 'app-save-overview',
  imports: [DatePipe, DecimalPipe],
  templateUrl: './save-overview.component.html',
  styleUrl: './save-overview.component.scss',
})
export class SaveOverviewComponent {
  public readonly save = input.required<InspectedSave>();
  public readonly factory = input.required<SavedFactory>();
  /** Open a finding's things on the map. */
  public readonly show = output<Finding>();
  protected readonly fileSize = fileSize;
  protected readonly problems = computed(() =>
    this.factory().findings.filter(({ severity }) => severity === 'problem'),
  );
  protected readonly notes = computed(() =>
    this.factory().findings.filter(({ severity }) => severity === 'note'),
  );
  protected readonly tick = computed(
    () => this.save().resources.tick ?? this.save().metadata?.tick ?? 0,
  );
  protected readonly playTime = computed(() =>
    playTime(this.tick() * (this.save().resources.stepSeconds ?? 0.05)),
  );
  protected readonly clock = computed(() => {
    const { day, hour, minute } = dayClock(this.tick());

    const two = (value: number) => String(value).padStart(2, '0');

    return `Day ${day}, ${two(hour)}:${two(minute)}`;
  });
  protected readonly weather = computed(() => {
    const kind = this.save().resources.environment?.weather?.kind;
    return kind ? (WEATHER_NAMES[kind] ?? kind) : 'Not recorded';
  });
  protected readonly size = computed(() =>
    this.save().parts.reduce((sum, { bytes }) => sum + (bytes ?? 0), 0),
  );
  protected readonly types = computed(() => {
    const types = new Map<string, { name: string; count: number; states: Map<string, number> }>();
    for (const { name, statusLabel } of this.factory().things) {
      let type = types.get(name);
      if (!type) types.set(name, (type = { name, count: 0, states: new Map() }));
      type.count++;
      if (statusLabel) type.states.set(statusLabel, (type.states.get(statusLabel) ?? 0) + 1);
    }
    return [...types.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, count, states }) => ({
        name,
        count,
        states: [...states].map(([state, number]) => `${number} ${state.toLowerCase()}`).join(', '),
      }));
  });
  protected readonly links = computed(() => {
    const count = (medium: string) =>
      this.factory().links.filter((link) => link.medium === medium).length;

    return [
      { label: 'Item connections', count: count('items') },
      { label: 'Power wires', count: count('power') },
      { label: 'Water connections', count: count('water') },
    ];
  });
  protected readonly research = computed(() => {
    const { resources, metadata, player } = this.save();
    const catalogue = openingCatalogue(metadata?.contentVersion) ?? LEGACY_OPENING;

    const name = (id: string) =>
      catalogue.technologies.find((technology) => technology.id === id)?.name ?? id;

    const entries = Object.entries(resources.research ?? {});
    return {
      done: entries.filter(([, { unlocked }]) => unlocked).map(([id]) => name(id)),
      started: entries
        .filter(([, { unlocked, work }]) => !unlocked && work > 0)
        .map(([id, { work }]) => `${name(id)} (${NUMBERS.format(work)} s done)`),
      queued: (player?.opening?.researchQueue ?? []).map(name),
    };
  });
  protected readonly totals = computed(() => {
    const { extractionTotals = {}, productionTotals = {} } = this.save().resources;
    return [...new Set([...Object.keys(extractionTotals), ...Object.keys(productionTotals)])]
      .map((item) => ({
        name: itemName(item),
        extracted: extractionTotals[item] ?? 0,
        made: productionTotals[item] ?? 0,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}
