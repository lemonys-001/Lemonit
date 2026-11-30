/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** App version injected at build time (see vite.config.ts define). */
declare const __APP_VERSION__: string;

declare module '@jitsi/rnnoise-wasm' {
  export function createRNNWasmModule(opts?: Record<string, unknown>): Promise<Record<string, unknown>>;
  export function createRNNWasmModuleSync(opts?: Record<string, unknown>): Record<string, unknown>;
}
