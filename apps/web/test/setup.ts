import "fake-indexeddb/auto";

// Ensure TextEncoder.encode returns a Uint8Array from the active test realm
// so libsodium-wrappers-sumo's `instanceof Uint8Array` checks succeed in jsdom.
const OriginalTextEncoder = globalThis.TextEncoder;
if (OriginalTextEncoder) {
  const probe = new OriginalTextEncoder().encode("x");
  if (!(probe instanceof Uint8Array)) {
    const origEncode = OriginalTextEncoder.prototype.encode;
    OriginalTextEncoder.prototype.encode = function encodePatched(
      input?: string,
    ): Uint8Array<ArrayBuffer> {
      const result = origEncode.call(this, input);
      const copy = new Uint8Array(new ArrayBuffer(result.byteLength));
      copy.set(result);
      return copy;
    };
  }
}
