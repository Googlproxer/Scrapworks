/** Records added, changed or removed since the last publication, or every record on a full one. */
export interface ListChanges<T extends { readonly id: string }> {
  readonly full: boolean;
  readonly set: readonly T[];
  readonly removed: readonly string[];
}
