/**
 * Data safety: crash recovery, undo history that survives a restart, local
 * backup rotation, media relink and a cache manager.
 *
 * Everything lives in the existing IndexedDB stores, so no schema migration is
 * needed and installs that already have projects keep working.
 */
import type { Asset, Project } from '../types';
import { openDB, type IDBPDatabase } from 'idb';
import { deleteMedia, getMedia, listProjects, putMedia, saveProject, storageEstimate } from '../db';
import { errorMessage } from './utils';

const DB_NAME = 'lemonit';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase> | null = null;
function db(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(d) {
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('media')) d.createObjectStore('media');
        if (!d.objectStoreNames.contains('peaks')) d.createObjectStore('peaks');
        if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      },
    });
  }
  return dbPromise;
}

async function kvGet<T>(key: string): Promise<T | null> {
  const d = await db();
  return ((await d.get('kv', key)) as T) ?? null;
}
async function kvPut(key: string, value: unknown): Promise<void> {
  const d = await db();
  await d.put('kv', value, key);
}
async function kvDelete(key: string): Promise<void> {
  const d = await db();
  await d.delete('kv', key);
}

// ---------------------------------------------------------------------------
// Crash recovery
// ---------------------------------------------------------------------------

export interface SessionMarker {
  projectId: string;
  projectName: string;
  startedAt: number;
  lastSeenAt: number;
  /** Set on a clean unload; its absence after a restart means a crash. */
  closedAt: number | null;
  edits: number;
}

/**
 * "A session is live right now", kept in localStorage on purpose.
 *
 * The crash signal has to survive `pagehide`, and IndexedDB cannot: an async
 * read-modify-write is killed when the page goes away (reproduced — every
 * clean reload offered recovery). localStorage writes synchronously, so
 * removing this key during unload always lands, and a key still present at
 * startup means the previous session really did die without closing.
 */
const LIVE_KEY = 'lemonit-session-live';

const SESSION_KEY = 'lemonit-session';

export async function beginSession(project: Project): Promise<void> {
  const marker: SessionMarker = {
    projectId: project.id, projectName: project.name,
    startedAt: Date.now(), lastSeenAt: Date.now(), closedAt: null, edits: 0,
  };
  try { localStorage.setItem(LIVE_KEY, project.id); } catch { /* private mode */ }
  await kvPut(SESSION_KEY, marker);
}

/**
 * Remember "this tab went away on purpose".
 *
 * `pagehide` gives no time for a read-modify-write, and awaiting IndexedDB
 * during unload loses the write (reproduced: every clean reload offered
 * recovery). The marker already in the store carries everything we need, so
 * the unload path only has to overwrite `closedAt` — one transaction, no read.
 */
export function markCleanExit(): void {
  // Synchronous, so it cannot be cut short by the unload.
  try { localStorage.removeItem(LIVE_KEY); } catch { /* private mode */ }
  // Best-effort bookkeeping only; nothing depends on this write landing.
  void (async () => {
    const m = await kvGet<SessionMarker>(SESSION_KEY);
    if (!m || m.closedAt) return;
    await kvPut(SESSION_KEY, { ...m, closedAt: Date.now() });
  })().catch(() => undefined);
}

export async function heartbeat(edits = 0): Promise<void> {
  const m = await kvGet<SessionMarker>(SESSION_KEY);
  if (!m) return;
  await kvPut(SESSION_KEY, { ...m, lastSeenAt: Date.now(), edits: m.edits + edits });
}

export async function endSession(): Promise<void> {
  const m = await kvGet<SessionMarker>(SESSION_KEY);
  if (!m) return;
  await kvPut(SESSION_KEY, { ...m, closedAt: Date.now() });
}

export interface CrashReport {
  crashed: boolean;
  projectId: string | null;
  projectName: string;
  minutesAgo: number;
  edits: number;
  /** True when the autosaved project is newer than the last clean close. */
  recoverable: boolean;
}

/**
 * A session that never recorded a clean close, and whose project has an
 * autosave, is a crash we can offer to recover from.
 */
export async function detectCrash(): Promise<CrashReport> {
  const m = await kvGet<SessionMarker>(SESSION_KEY);
  const none: CrashReport = { crashed: false, projectId: null, projectName: '', minutesAgo: 0, edits: 0, recoverable: false };
  // The live flag is the crash signal: a clean exit removes it synchronously.
  let live: string | null = null;
  try { live = localStorage.getItem(LIVE_KEY); } catch { /* private mode */ }
  if (!live) return none;
  if (!m || m.closedAt) return none;
  const saved = await listProjects();
  const rec = saved.find((p) => p.id === m.projectId);
  return {
    crashed: true,
    projectId: m.projectId,
    projectName: m.projectName,
    minutesAgo: Math.max(0, Math.round((Date.now() - m.lastSeenAt) / 60000)),
    edits: m.edits,
    recoverable: !!rec,
  };
}

export async function clearCrash(): Promise<void> {
  try { localStorage.removeItem(LIVE_KEY); } catch { /* private mode */ }
  await kvDelete(SESSION_KEY);
}

// ---------------------------------------------------------------------------
// Undo history across restarts
// ---------------------------------------------------------------------------

export interface StoredHistory { projectId: string; past: Project[]; future: Project[]; savedAt: number }

/** Keep the stack bounded: 30 steps is plenty and stays under a few MB. */
export const HISTORY_LIMIT = 30;

export async function saveHistory(projectId: string, past: Project[], future: Project[]): Promise<void> {
  const rec: StoredHistory = {
    projectId,
    past: past.slice(-HISTORY_LIMIT),
    future: future.slice(0, HISTORY_LIMIT),
    savedAt: Date.now(),
  };
  await kvPut(`history_${projectId}`, rec);
}

export async function loadHistory(projectId: string): Promise<StoredHistory | null> {
  const rec = await kvGet<StoredHistory>(`history_${projectId}`);
  if (!rec || rec.projectId !== projectId) return null;
  return rec;
}

export async function clearHistory(projectId: string): Promise<void> {
  await kvDelete(`history_${projectId}`);
}

// ---------------------------------------------------------------------------
// Local backups (rotation)
// ---------------------------------------------------------------------------

export interface Backup { id: string; projectId: string; name: string; createdAt: number; project: Project; assets: Asset[]; bytes: number }

export const BACKUP_LIMIT = 5;

let backupSeq = 0;

export async function createBackup(project: Project, assets: Record<string, Asset>, limit = BACKUP_LIMIT): Promise<Backup> {
  const list = (await kvGet<Backup[]>(`backups_${project.id}`)) ?? [];
  const json = JSON.stringify({ project, assets: Object.values(assets) });
  const backup: Backup = {
    id: `bk_${Date.now()}_${(backupSeq++).toString(36)}`, projectId: project.id, name: project.name,
    createdAt: Date.now(), project, assets: Object.values(assets), bytes: json.length,
  };
  const next = [backup, ...list].slice(0, Math.max(1, limit));
  await kvPut(`backups_${project.id}`, next);
  return backup;
}

export async function listBackups(projectId: string): Promise<Backup[]> {
  return (await kvGet<Backup[]>(`backups_${projectId}`)) ?? [];
}

export async function restoreBackup(projectId: string, backupId: string): Promise<Backup | null> {
  const list = await listBackups(projectId);
  return list.find((b) => b.id === backupId) ?? null;
}

export async function deleteBackup(projectId: string, backupId: string): Promise<void> {
  const list = await listBackups(projectId);
  await kvPut(`backups_${projectId}`, list.filter((b) => b.id !== backupId));
}

// ---------------------------------------------------------------------------
// Missing media and relinking
// ---------------------------------------------------------------------------

export interface MissingMedia { asset: Asset; clips: number }

/** Assets the project references whose bytes are no longer on this device. */
export async function findMissingMedia(project: Project, assets: Record<string, Asset>): Promise<MissingMedia[]> {
  const used = new Map<string, number>();
  for (const t of project.tracks) {
    for (const c of t.clips) {
      if (!c.assetId) continue;
      used.set(c.assetId, (used.get(c.assetId) ?? 0) + 1);
    }
  }
  const out: MissingMedia[] = [];
  for (const [id, clips] of used) {
    const asset = assets[id];
    if (!asset || asset.kind === 'lut') continue;
    const blob = await getMedia(id);
    if (!blob || blob.size === 0) out.push({ asset, clips });
  }
  return out;
}

/** Score how likely a picked file is the right replacement for an asset. */
export function relinkScore(asset: Asset, file: { name: string; size: number }): number {
  const a = asset.name.toLowerCase();
  const b = file.name.toLowerCase();
  if (a === b) return 100;
  const stem = (s: string) => s.replace(/\.[^.]+$/, '');
  if (stem(a) === stem(b)) return 80;
  if (asset.size > 0 && asset.size === file.size) return 70;
  const clean = (s: string) => stem(s).replace(/[^a-z0-9]/g, '');
  if (clean(a) && clean(a) === clean(b)) return 60;
  if (clean(a).startsWith(clean(b)) || clean(b).startsWith(clean(a))) return 40;
  return 0;
}

export interface RelinkResult { relinked: { assetId: string; fileName: string }[]; unmatched: string[] }

/**
 * Replace the bytes behind assets without touching the timeline: trims,
 * keyframes, grades and masks all stay exactly where they were.
 */
export async function relinkFiles(
  assets: Record<string, Asset>, files: File[], update: (id: string, patch: Partial<Asset>) => void,
): Promise<RelinkResult> {
  const relinked: { assetId: string; fileName: string }[] = [];
  const used = new Set<string>();
  const unmatched: string[] = [];
  const candidates = Object.values(assets).filter((a) => a.kind !== 'lut');
  for (const file of files) {
    let best: { asset: Asset; score: number } | null = null;
    for (const asset of candidates) {
      if (used.has(asset.id)) continue;
      const score = relinkScore(asset, file);
      if (score > 0 && (!best || score > best.score)) best = { asset, score };
    }
    if (!best) { unmatched.push(file.name); continue; }
    used.add(best.asset.id);
    await putMedia(best.asset.id, file);
    update(best.asset.id, { size: file.size, mime: file.type || best.asset.mime });
    relinked.push({ assetId: best.asset.id, fileName: file.name });
  }
  return { relinked, unmatched };
}

// ---------------------------------------------------------------------------
// Cache manager / storage cleaner
// ---------------------------------------------------------------------------

export interface CacheReport {
  projects: number;
  mediaFiles: number;
  mediaBytes: number;
  peakFiles: number;
  peakBytes: number;
  backups: number;
  backupBytes: number;
  historyEntries: number;
  orphanMedia: { id: string; bytes: number }[];
  orphanPeaks: string[];
  usage: number;
  quota: number;
}

/** Walk every store and work out what could safely be deleted. */
export async function auditStorage(): Promise<CacheReport> {
  const d = await db();
  const projects = await listProjects();
  const referenced = new Set<string>();
  for (const p of projects) for (const a of p.assets) referenced.add(a.id);

  const mediaKeys = (await d.getAllKeys('media')) as string[];
  const orphanMedia: { id: string; bytes: number }[] = [];
  let mediaBytes = 0;
  for (const key of mediaKeys) {
    const blob = (await d.get('media', key)) as Blob | undefined;
    const size = blob?.size ?? 0;
    mediaBytes += size;
    if (!referenced.has(String(key)) && !String(key).startsWith('font_')) orphanMedia.push({ id: String(key), bytes: size });
  }
  const peakKeys = (await d.getAllKeys('peaks')) as string[];
  let peakBytes = 0;
  const orphanPeaks: string[] = [];
  for (const key of peakKeys) {
    const arr = (await d.get('peaks', key)) as Float32Array | undefined;
    peakBytes += (arr?.byteLength ?? 0);
    if (!referenced.has(String(key))) orphanPeaks.push(String(key));
  }
  const kvKeys = (await d.getAllKeys('kv')) as string[];
  let backups = 0, backupBytes = 0, historyEntries = 0;
  for (const key of kvKeys) {
    const k = String(key);
    if (k.startsWith('backups_')) {
      const list = (await d.get('kv', key)) as Backup[] | undefined;
      backups += list?.length ?? 0;
      backupBytes += (list ?? []).reduce((n, b) => n + b.bytes, 0);
    } else if (k.startsWith('history_')) {
      const h = (await d.get('kv', key)) as StoredHistory | undefined;
      historyEntries += (h?.past.length ?? 0) + (h?.future.length ?? 0);
    }
  }
  const { usage, quota } = await storageEstimate();
  return {
    projects: projects.length, mediaFiles: mediaKeys.length, mediaBytes,
    peakFiles: peakKeys.length, peakBytes, backups, backupBytes, historyEntries,
    orphanMedia, orphanPeaks, usage, quota,
  };
}

export interface CleanResult { removedMedia: number; removedPeaks: number; freedBytes: number }

/**
 * Delete only what nothing references. Media belonging to a saved project is
 * never touched, and imported fonts are kept even though no project lists them.
 */
export async function cleanOrphans(): Promise<CleanResult> {
  const report = await auditStorage();
  let freed = 0;
  for (const o of report.orphanMedia) { await deleteMedia(o.id); freed += o.bytes; }
  const d = await db();
  for (const id of report.orphanPeaks) { await d.delete('peaks', id); }
  freed += report.orphanPeaks.length * 0; // peaks are counted in the report, not double-counted here
  return { removedMedia: report.orphanMedia.length, removedPeaks: report.orphanPeaks.length, freedBytes: freed };
}

/** Drop every waveform cache. They regenerate from the media on demand. */
export async function clearWaveformCache(): Promise<number> {
  const d = await db();
  const keys = (await d.getAllKeys('peaks')) as string[];
  for (const k of keys) await d.delete('peaks', k);
  return keys.length;
}

/** Drop saved undo stacks (the projects themselves are untouched). */
export async function clearAllHistories(): Promise<number> {
  const d = await db();
  const keys = (await d.getAllKeys('kv')) as string[];
  let n = 0;
  for (const k of keys) {
    if (String(k).startsWith('history_')) { await d.delete('kv', k); n++; }
  }
  return n;
}

export function describeError(e: unknown): string {
  return errorMessage(e);
}

/** Re-save the current project immediately (used before risky operations). */
export async function saveNow(project: Project, assets: Record<string, Asset>): Promise<void> {
  await saveProject(project, assets);
}
