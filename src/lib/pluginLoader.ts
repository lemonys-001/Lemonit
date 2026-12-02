/**
 * Browser-side plugin loader: fetches plugin code, evaluates it, wires the
 * permission-gated API to the real store, and manages the installed set.
 *
 * Plugin code is evaluated with `new Function` (the user explicitly installed
 * it). It runs in the page context; the API object is the only sanctioned
 * surface and is gated by the manifest's permissions. See docs/plugins.md for
 * the trust model.
 */
import { registerCommand, runCommand } from './commands';
import { useStore } from '../state/store';
import {
  activatePlugin, parseRegistry, validateManifest, buildPluginApi,
  loadInstalled, upsertInstalled, removeInstalled, setEnabled,
  DEFAULT_REGISTRY_URL,
  type PluginManifest, type InstalledPlugin, type ActivePlugin, type PluginDeps, type ActivateFn, type Registry,
} from './plugins';

const active = new Map<string, ActivePlugin>();

function deps(): PluginDeps {
  const s = () => useStore.getState();
  return {
    registerCommand,
    runCommand: (id, args) => runCommand(id, args),
    getProject: () => s().project,
    editProject: (fn, label) => s().commit(fn, label),
    addTextClip: (style, at) => s().addTextClip(style as never, at),
    addClip: (trackId, partial) => s().addClip(trackId, partial as never),
    addTrack: (kind) => s().addTrack(kind),
    toast: (msg, kind) => s().toast(msg, kind ?? 'info'),
    subscribe: (fn) => useStore.subscribe((state, prev) => { if (state.project !== prev.project) fn(state.project); }),
    fetch: (url) => fetch(url),
    appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.3.0',
  };
}

declare const __APP_VERSION__: string;

/** Evaluate plugin source and return its `activate` function. */
export function evaluatePlugin(code: string): ActivateFn {
  let activate: unknown;
  try {
    // The plugin defines `function activate(api) {...}` (and optional deactivate).
    const factory = new Function(`"use strict";\n${code}\n;return (typeof activate === "function") ? activate : null;`);
    activate = factory();
  } catch (e) {
    throw new Error(`Plugin script failed to load: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (typeof activate !== 'function') throw new Error('Plugin must define function activate(api) { … }');
  return activate as ActivateFn;
}

export async function fetchPluginCode(url: string): Promise<string> {
  if (!/^https:\/\//i.test(url)) throw new Error('Plugin code must be served over https');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not fetch plugin (${res.status})`);
  const text = await res.text();
  if (text.length > 512 * 1024) throw new Error('Plugin script is too large (max 512 KB)');
  return text;
}

/** Install (or update) a plugin from a manifest + code, then activate it. */
export async function installPlugin(manifest: PluginManifest, code: string, source: string): Promise<InstalledPlugin> {
  const check = validateManifest(manifest);
  if (!check.ok || !check.manifest) throw new Error(`Invalid manifest: ${check.errors.join('; ')}`);
  // Validate the code evaluates before persisting it.
  evaluatePlugin(code);
  const record: InstalledPlugin = { manifest: check.manifest, enabled: true, installedAt: Date.now(), source, code };
  upsertInstalled(record);
  await activateOne(record);
  return record;
}

async function activateOne(record: InstalledPlugin): Promise<void> {
  const existing = active.get(record.manifest.id);
  if (existing) { existing.deactivate(); active.delete(record.manifest.id); }
  if (!record.enabled || !record.code) return;
  const activate = evaluatePlugin(record.code);
  const ap = await activatePlugin(record.manifest, activate, deps());
  active.set(record.manifest.id, ap);
}

/** Activate every enabled installed plugin (called once at startup). */
export async function activateInstalled(): Promise<{ id: string; error?: string }[]> {
  const results: { id: string; error?: string }[] = [];
  for (const record of loadInstalled()) {
    try { await activateOne(record); results.push({ id: record.manifest.id }); }
    catch (e) { results.push({ id: record.manifest.id, error: e instanceof Error ? e.message : String(e) }); }
  }
  return results;
}

export function deactivatePlugin(id: string): void {
  const ap = active.get(id);
  if (ap) { ap.deactivate(); active.delete(id); }
}

export async function enablePlugin(id: string): Promise<void> {
  setEnabled(id, true);
  const record = loadInstalled().find((p) => p.manifest.id === id);
  if (record) await activateOne(record);
}

export function disablePlugin(id: string): void {
  setEnabled(id, false);
  deactivatePlugin(id);
}

export function uninstallPlugin(id: string): void {
  deactivatePlugin(id);
  removeInstalled(id);
}

export function activePlugins(): ActivePlugin[] { return [...active.values()]; }
export function installedPlugins(): InstalledPlugin[] { return loadInstalled(); }

/** Fetch and validate a community registry index. */
export async function fetchRegistry(url = DEFAULT_REGISTRY_URL): Promise<Registry> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load the plugin registry (${res.status})`);
  const json = await res.json();
  const parsed = parseRegistry(json);
  if (!parsed.ok || !parsed.registry) throw new Error(`Invalid registry: ${parsed.errors.join('; ')}`);
  return parsed.registry;
}

/** Install a registry entry by fetching its entry script. */
export async function installFromRegistry(entry: PluginManifest): Promise<InstalledPlugin> {
  if (entry.entry === 'inline') throw new Error('Registry entries must point to a script URL');
  const code = await fetchPluginCode(entry.entry);
  return installPlugin(entry, code, entry.entry);
}

/** Build a read-only preview of the API a manifest would receive (for the consent dialog). */
export function permissionSummary(manifest: PluginManifest): string[] {
  const labels: Record<string, string> = {
    'commands': 'Add commands to the palette',
    'project:read': 'Read your project (timeline, clips, settings)',
    'project:write': 'Modify your project (add clips, change settings)',
    'toast': 'Show notifications',
    'network': 'Fetch data from the internet (https only)',
  };
  return manifest.permissions.map((p) => labels[p] ?? p);
}

// Re-export for the UI.
export { validateManifest, buildPluginApi, DEFAULT_REGISTRY_URL };
export type { PluginManifest, InstalledPlugin, Registry };
