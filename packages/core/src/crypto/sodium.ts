import sodium from "libsodium-wrappers-sumo";

export type SodiumInstance = typeof sodium;

let readyInstance: SodiumInstance | null = null;
let readyPromise: Promise<SodiumInstance> | null = null;

/**
 * Ensures libsodium WASM is initialized and returns the ready instance.
 */
export async function getSodium(): Promise<SodiumInstance> {
  if (readyInstance) {
    return readyInstance;
  }
  if (!readyPromise) {
    readyPromise = sodium.ready.then(() => {
      readyInstance = sodium;
      return sodium;
    });
  }
  return readyPromise;
}

/**
 * Returns the already-initialized libsodium instance synchronously, or null if not yet loaded.
 */
export function getSodiumSyncIfReady(): SodiumInstance | null {
  return readyInstance;
}
