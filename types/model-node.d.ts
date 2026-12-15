/**
 * Type-only shim for the headless model check (tsconfig.model.json), never bundled.
 * `BlobPart` is a DOM lib type alias with no runtime presence; here it is whatever Node 22's own Blob constructor accepts
 * in `new Blob([...])`. Used by the copied propagation/scenarioIO.ts, which we keep unmodified.
 */
type BlobPart = ConstructorParameters<typeof Blob>[0] extends Iterable<infer P> | undefined ? P : never;
