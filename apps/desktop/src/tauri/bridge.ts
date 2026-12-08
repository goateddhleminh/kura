import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { listen as tauriListen, type UnlistenFn } from "@tauri-apps/api/event";

export type InvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
export type ListenFn = <T>(
  event: string,
  handler: (event: { payload: T }) => void,
) => Promise<UnlistenFn>;

export interface TauriBridge {
  invoke: InvokeFn;
  listen: ListenFn;
}

export function createDefaultTauriBridge(): TauriBridge {
  return {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => tauriInvoke<T>(cmd, args),
    listen: <T>(event: string, handler: (event: { payload: T }) => void) =>
      tauriListen<T>(event, handler),
  };
}
