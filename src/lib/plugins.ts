/**
 * Community plugin system — free, open, GitHub-based. No paid store.
 *
 * A plugin is a small JavaScript file with an `activate(api)` function plus a
 * JSON manifest. Plugins are installed explicitly by the user (never silently),
 * declare the permissions they need, and register namespaced commands through
 * the same registry the command palette and scripting API use.
 *
 * The pure logic here (manifest validation, registry parsing, permission-gated
 * API construction, activation) is dependency-injected so it can be unit-tested
 * without a DOM. The browser loader lives in pluginLoader.ts.
 *
 * Trust model: plugins run in the page with the access their permissions grant.
 * They are local-only by default; the `network` permission is required before a
 * plugin may fetch anything. Only install plugins you trust — exactly like a
 * browser extension.
 */
import type { Command } from './commands';
import type { Project } from '../types';

export const PLUGIN_API_VERSION = 1;

export const PERMISSIONS = ['commands', 'project:read', 'project:write', 'toast', 'network'] as const;
export type Permission = typeof PERMISSIONS[number];

export interface PluginManifest {
  id: string;                 // reverse-DNS or slug, e.g. "com.example.lowerthird"
  name: string;
  version: string;            // semver
  description: string;
  author: string;
  license: string;            // must be a free/open license
  homepage?: string;
  /** Permissions the plugin requests; the API only exposes what is granted. */
  permissions: Permission[];
  /** Entry script URL (https) or "inline" when code is stored with the manifest. */
  entry: string;
  minAppVersion?: string;
}

export interface ManifestCheck { ok: boolean; errors: string[]; manifest: PluginManifest | null }

const ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
// Licenses we accept for community plugins (free/open; no proprietary).
const FREE_LICENSE = /^(MIT|ISC|BSD-2-Clause|BSD-3-Clause|0BSD|Apache-2\.0|GPL-2\.0-or-later|GPL-3\.0-or-later|GPL-3\.0|LGPL-3\.0-or-later|MPL-2\.0|Unlicense|CC0-1\.0|WTFPL)$/i;

export function validateManifest(input: unknown): ManifestCheck {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return { ok: false, errors: ['manifest must be an object'], manifest: null };
  const m = input as Record<string, unknown>;
  const str = (k: string) => (typeof m[k] === 'string' ? (m[k] as string).trim() : '');

  const id = str('id');
  if (!ID_RE.test(id)) errors.push('id must be 2–64 chars of letters, digits, . _ -');
  const name = str('name');
  if (!name || name.length > 80) errors.push('name is required (≤ 80 chars)');
  const version = str('version');
  if (!SEMVER_RE.test(version)) errors.push('version must be semver, e.g. 1.0.0');
  const description = str('description');
  if (!description) errors.push('description is required');
  const author = str('author');
  if (!author) errors.push('author is required');
  const license = str('license');
  if (!FREE_LICENSE.test(license)) errors.push('license must be a recognised free/open license (MIT, Apache-2.0, GPL-3.0-or-later, CC0-1.0, …)');
  const entry = str('entry');
  if (!entry) errors.push('entry is required (a script URL or "inline")');
  else if (entry !== 'inline' && !/^https:\/\//i.test(entry)) errors.push('entry URL must be https');

  let permissions: Permission[] = [];
  if (Array.isArray(m.permissions)) {
    for (const p of m.permissions) {
      if (typeof p === 'string' && (PERMISSIONS as readonly string[]).includes(p)) permissions.push(p as Permission);
      else errors.push(`unknown permission: ${String(p)}`);
    }
  } else {
    errors.push('permissions must be an array');
  }
  permissions = [...new Set(permissions)];

  if (errors.length) return { ok: false, errors, manifest: null };
  const manifest: PluginManifest = {
    id, name, version, description, author, license,
    homepage: str('homepage') || undefined,
    permissions, entry,
    minAppVersion: str('minAppVersion') || undefined,
  };
  return { ok: true, errors: [], manifest };
}

// ---------------------------------------------------------------------------
// Community registry (a JSON index in a GitHub repo)
// ---------------------------------------------------------------------------

export interface RegistryEntry extends PluginManifest {
  /** Optional manifest URL; defaults to entry's sibling manifest.json. */
  manifestUrl?: string;
}

export interface Registry {
  name: string;
  /** Plugins offered by this registry. */
  plugins: RegistryEntry[];
}

export function parseRegistry(input: unknown): { ok: boolean; errors: string[]; registry: Registry | null } {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return { ok: false, errors: ['registry must be an object'], registry: null };
  const r = input as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name : 'Community plugins';
  if (!Array.isArray(r.plugins)) return { ok: false, errors: ['registry.plugins must be an array'], registry: null };
  const plugins: RegistryEntry[] = [];
  r.plugins.forEach((p, i) => {
    const check = validateManifest(p);
    if (!check.ok || !check.manifest) { errors.push(`plugin[${i}]: ${check.errors.join('; ')}`); return; }
    const extra = p as Record<string, unknown>;
    plugins.push({ ...check.manifest, manifestUrl: typeof extra.manifestUrl === 'string' ? extra.manifestUrl : undefined });
  });
  if (errors.length) return { ok: false, errors, registry: null };
  return { ok: true, errors: [], registry: { name, plugins } };
}

// ---------------------------------------------------------------------------
// Permission-gated plugin API
// ---------------------------------------------------------------------------

export interface PluginDeps {
  registerCommand: (c: Command) => () => void;
  runCommand: (id: string, args?: Record<string, unknown>) => Promise<boolean>;
  getProject: () => Project;
  editProject: (fn: (p: Project) => void, label?: string) => void;
  addTextClip: (style: Record<string, unknown>, at?: number) => string;
  addClip: (trackId: string, partial: Record<string, unknown>) => string;
  addTrack: (kind: 'video' | 'overlay' | 'text' | 'audio') => string;
  toast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  subscribe: (fn: (p: Project) => void) => () => void;
  fetch?: (url: string) => Promise<Response>;
  appVersion: string;
}

export interface PluginApi {
  version: number;
  pluginId: string;
  permissions: Permission[];
  /** Register a command; the id is namespaced to plugin.<id>.<name>. */
  registerCommand: (cmd: Omit<Command, 'id'> & { id: string }) => () => void;
  runCommand: (id: string, args?: Record<string, unknown>) => Promise<boolean>;
  getProject: () => Project;
  editProject: (fn: (p: Project) => void, label?: string) => void;
  addTextClip: (style: Record<string, unknown>, at?: number) => string;
  addClip: (trackId: string, partial: Record<string, unknown>) => string;
  addTrack: (kind: 'video' | 'overlay' | 'text' | 'audio') => string;
  toast: (msg: string, kind?: 'info' | 'success' | 'error') => void;
  onProjectChange: (fn: (p: Project) => void) => () => void;
  fetch: (url: string) => Promise<Response>;
}

export class PermissionError extends Error {
  constructor(permission: string) { super(`This plugin did not request the "${permission}" permission`); this.name = 'PermissionError'; }
}

/** Build the API object a plugin receives, gated by its declared permissions. */
export function buildPluginApi(manifest: PluginManifest, deps: PluginDeps): PluginApi {
  const has = (p: Permission) => manifest.permissions.includes(p);
  // Gate lazily: the permission is checked when the method is CALLED, not when
  // the API object is built (a read-only plugin must still construct fine).
  const guard = <A extends unknown[], R>(p: Permission, fn: (...a: A) => R) =>
    (...a: A): R => { if (!has(p)) throw new PermissionError(p); return fn(...a); };
  const ns = (id: string) => (id.startsWith(`plugin.${manifest.id}.`) ? id : `plugin.${manifest.id}.${id.replace(/^plugin\./, '')}`);

  return {
    version: PLUGIN_API_VERSION,
    pluginId: manifest.id,
    permissions: [...manifest.permissions],
    registerCommand: guard('commands', (cmd) => deps.registerCommand({ ...cmd, id: ns(cmd.id), category: cmd.category || `Plugin: ${manifest.name}` })),
    runCommand: guard('commands', (id, args) => deps.runCommand(id, args)),
    getProject: guard('project:read', () => deps.getProject()),
    editProject: guard('project:write', (fn, label) => deps.editProject(fn, label ?? `Plugin: ${manifest.name}`)),
    addTextClip: guard('project:write', (style, at) => deps.addTextClip(style, at)),
    addClip: guard('project:write', (trackId, partial) => deps.addClip(trackId, partial)),
    addTrack: guard('project:write', (kind) => deps.addTrack(kind)),
    toast: guard('toast', (msg, kind) => deps.toast(msg, kind)),
    onProjectChange: guard('project:read', (fn) => deps.subscribe(fn)),
    fetch: guard('network', (url) => {
      if (!/^https:\/\//i.test(url)) throw new Error('Plugins may only fetch https URLs');
      if (!deps.fetch) throw new Error('fetch is unavailable');
      return deps.fetch(url);
    }),
  };
}

// ---------------------------------------------------------------------------
// Activation
// ---------------------------------------------------------------------------

export type ActivateFn = (api: PluginApi) => void | (() => void) | Promise<void | (() => void)>;

export interface ActivePlugin {
  manifest: PluginManifest;
  /** Command ids the plugin registered (namespaced). */
  commands: string[];
  deactivate: () => void;
}

/**
 * Activate a plugin with an injected `activate` function. Tracks every command
 * it registers so disabling/removing the plugin cleanly unregisters them.
 */
export async function activatePlugin(manifest: PluginManifest, activate: ActivateFn, deps: PluginDeps): Promise<ActivePlugin> {
  const api = buildPluginApi(manifest, deps);
  const unregisters: (() => void)[] = [];
  const commands: string[] = [];
  // Wrap registerCommand to record ids for cleanup.
  const trackingDeps: PluginDeps = {
    ...deps,
    registerCommand: (c) => { commands.push(c.id); const un = deps.registerCommand(c); unregisters.push(un); return un; },
  };
  const trackingApi = buildPluginApi(manifest, trackingDeps);
  let pluginCleanup: void | (() => void);
  try {
    pluginCleanup = await activate(trackingApi);
  } catch (e) {
    for (const un of unregisters) un();
    throw e;
  }
  return {
    manifest,
    commands,
    deactivate: () => {
      try { if (typeof pluginCleanup === 'function') pluginCleanup(); } catch { /* ignore */ }
      for (const un of unregisters) un();
    },
  };
}

// ---------------------------------------------------------------------------
// Installed-plugin persistence (metadata; code cached separately)
// ---------------------------------------------------------------------------

export interface InstalledPlugin {
  manifest: PluginManifest;
  enabled: boolean;
  installedAt: number;
  source: string;       // URL or "inline"
  code?: string;        // cached script for offline use
}

const STORE_KEY = 'lemonit-plugins';

export function loadInstalled(): InstalledPlugin[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '[]') as InstalledPlugin[];
    return Array.isArray(raw) ? raw.filter((p) => p && p.manifest && validateManifest(p.manifest).ok) : [];
  } catch { return []; }
}

export function saveInstalled(list: InstalledPlugin[]): void {
  localStorage.setItem(STORE_KEY, JSON.stringify(list));
}

export function upsertInstalled(p: InstalledPlugin): InstalledPlugin[] {
  const list = loadInstalled().filter((x) => x.manifest.id !== p.manifest.id);
  const next = [...list, p];
  saveInstalled(next);
  return next;
}

export function removeInstalled(id: string): InstalledPlugin[] {
  const next = loadInstalled().filter((x) => x.manifest.id !== id);
  saveInstalled(next);
  return next;
}

export function setEnabled(id: string, enabled: boolean): InstalledPlugin[] {
  const next = loadInstalled().map((x) => (x.manifest.id === id ? { ...x, enabled } : x));
  saveInstalled(next);
  return next;
}

/** The default community registry shipped with the app (opt-in to browse). */
export const DEFAULT_REGISTRY_URL = 'https://lemonys-001.github.io/Lemonit/community/plugins.json';
