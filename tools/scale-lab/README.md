# Scale lab

Throwaway probes for the December 2026 question of millions of entities. Not for merging. Everything here is run by hand.

- `production.ts <entities> [ticks]` builds a powered factory in the shipped simulation and times each stage. `WARM` sets warm-up ticks. `PER_NET=2 PARITY=300,9000` prints totals to compare with `parity.ts`.
- `rendering.ts <belts>` times the shipped views on Babylon's NullEngine. It excludes GPU work.
- `engines.ts` holds the two prototypes, and `rust/` holds their WebAssembly ports. `parity.ts <ticks...>` prints their totals.
- `bench.ts <entities> <flowing,backed> <belt run> <engines> <threads>` times the prototypes.
- `state-size.ts <entities>` copies and compresses the prototype's state.

Rebuild the port with `RUSTFLAGS="-C target-feature=+simd128,+bulk-memory" cargo build --release --target wasm32-unknown-unknown` in `rust/`, then copy `scale_lab.wasm` beside `bench.ts`.

The prototypes have straight belts, one recipe and one item type. They have no sorters, merges, water, pollution, commands or saves.
