import type { SaveMetadata, SaveRepository, SaveSnapshot, SaveCatalog } from '@contracts/save';
import { decodeMetadata, decodeSave, saveMetadata } from './save-codec';
import {
  assertAppend,
  assertDelete,
  orderedRevisions,
  prunedTokens,
  SaveConflictError,
  type RunHead,
} from './revision-policy';

export { SaveConflictError } from './revision-policy';

export class MemorySaveRepository implements SaveRepository {
  private readonly values = new Map<string, SaveSnapshot>();
  private readonly originals = new Map<string, unknown>();
  private readonly heads = new Map<string, RunHead>();
  private closed = false;

  /** `originals` are revisions as an earlier version stored them, one per run. */
  public constructor(originals: readonly unknown[] = []) {
    for (const value of originals) {
      const metadata = decodeMetadata(value);
      this.originals.set(metadata.token, value);
      this.heads.set(metadata.runId, metadata);
    }
  }

  private all(): SaveMetadata[] {
    return [
      ...[...this.originals.values()].map(decodeMetadata),
      ...[...this.values.values()].map(saveMetadata),
    ];
  }

  private check(): void {
    if (this.closed) throw new Error('Save storage is closed.');
  }

  public async list() {
    this.check();
    return orderedRevisions(this.all()).map((m) => structuredClone(m));
  }

  public async catalog(): Promise<SaveCatalog> {
    return { revisions: await this.list(), issues: [] };
  }

  public async deleteDamaged(): Promise<void> {
    this.check();
    throw new SaveConflictError();
  }

  public async load(token?: string) {
    this.check();
    const selected = token ?? (await this.list())[0]?.token ?? '';
    const value = this.values.get(selected) ?? this.originals.get(selected);
    return value ? decodeSave(value) : undefined;
  }

  public async original(token: string): Promise<unknown> {
    this.check();
    return structuredClone(this.originals.get(token));
  }

  public async save(snapshot: SaveSnapshot, expectedToken: string | null): Promise<void> {
    this.check();
    const next = decodeSave(snapshot);
    assertAppend(next, this.heads.get(next.runId), expectedToken);
    if (this.values.has(next.token)) throw new SaveConflictError();
    this.values.set(next.token, next);
    this.heads.set(next.runId, { runId: next.runId, token: next.token, sequence: next.sequence });
    for (const token of prunedTokens(this.all(), next)) this.remove(token);
  }

  public async delete(
    token: string,
    scope: 'run' | 'revision' = 'run',
    expectedTokens?: readonly string[],
  ): Promise<void> {
    this.check();
    const revisions = this.all();
    const selected = revisions.find((value) => value.token === token);
    if (!selected) throw new SaveConflictError();
    const run = revisions.filter((v) => v.runId === selected.runId);
    assertDelete(run, expectedTokens);
    if (
      scope === 'revision' &&
      !run.some((r) => r.kind === selected.kind && r.sequence > selected.sequence)
    )
      throw new Error('Delete the run to remove its latest manual or autosave revision.');
    for (const value of scope === 'run' ? run : [selected]) this.remove(value.token);
    if (scope === 'run') this.heads.delete(selected.runId);
  }

  private remove(token: string): void {
    this.values.delete(token);
    this.originals.delete(token);
  }

  public async legacy() {
    this.check();
    return false;
  }

  public async deleteLegacy() {
    this.check();
  }

  public close(): void {
    this.closed = true;
  }
}
