/** What a published build says about itself in `version.json`, beside its `index.html`. */
export interface PublishedVersion {
  /** Commit the build was made from. */
  readonly version: string;
  /** Which saves that build can continue. */
  readonly saves: {
    readonly schemas: readonly number[];
    readonly contentVersions: readonly string[];
    readonly physicsVersion: string;
    readonly mapKey: string;
  };
}
