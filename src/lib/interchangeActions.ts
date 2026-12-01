/**
 * Import and export timelines in other editors' formats.
 *
 * Export writes a file; import builds a project against the current media bin
 * and reports what did not transfer. Nothing is uploaded anywhere.
 */
import { useStore } from '../state/store';
import { downloadBlob, errorMessage } from './utils';
import {
  buildProjectFromTimeline, detectInterchange, parseInterchange,
  toEDL, toFCP7XML, toFCPXML, type InterchangeKind,
} from './interchange';
import { importFiles } from '../engine/media';
import { putMedia } from '../db';
import { getMediaURL } from '../engine/media';

export type ExportInterchange = 'xmeml' | 'edl' | 'fcpxml';

const LABELS: Record<ExportInterchange, string> = {
  xmeml: 'FCP 7 XML (Premiere, Resolve, FCP 7)',
  edl: 'CMX 3600 EDL',
  fcpxml: 'Final Cut Pro XML (FCPXML 1.10)',
};

export const INTERCHANGE_EXPORTS: { id: ExportInterchange; label: string; ext: string; note: string }[] = [
  { id: 'xmeml', label: LABELS.xmeml, ext: 'xml', note: 'Cuts, in/out points, speed, audio levels and markers. Filters are not transferred.' },
  { id: 'fcpxml', label: LABELS.fcpxml, ext: 'fcpxml', note: 'Cuts, lanes, speed and volume. Final Cut effects are not transferred.' },
  { id: 'edl', label: LABELS.edl, ext: 'edl', note: 'Video cuts with reel names and timecode. The most portable, least expressive option.' },
];

export function exportInterchange(kind: ExportInterchange): string {
  const { project, assets } = useStore.getState();
  const base = project.name.replace(/[^\w\- ]+/g, '').trim() || 'timeline';
  let body: string;
  let mime = 'application/xml';
  let ext = 'xml';
  if (kind === 'edl') { body = toEDL(project, assets); mime = 'text/plain'; ext = 'edl'; }
  else if (kind === 'fcpxml') { body = toFCPXML(project, assets); ext = 'fcpxml'; }
  else body = toFCP7XML(project, assets);
  const filename = `${base}.${ext}`;
  downloadBlob(new Blob([body], { type: mime }), filename);
  useStore.getState().toast(`Exported ${filename}`, 'success');
  return filename;
}

export interface TimelineImportReport {
  kind: InterchangeKind;
  clips: number;
  unmatched: string[];
  warnings: string[];
}

/**
 * Import a foreign timeline. Media already in the bin is matched by name; the
 * user is told exactly which files are still missing so they can import them
 * and use Relink.
 */
export async function importTimelineFile(file: File): Promise<TimelineImportReport> {
  const body = await file.text();
  const kind = detectInterchange(file.name, body);
  if (!kind) {
    throw new Error('Unrecognised timeline file. Supported: FCPXML, FCP 7 XML, CMX 3600 EDL, CapCut draft JSON, VN timeline JSON, .lemonit');
  }
  if (kind === 'lemonit') {
    const { importProjectFile } = await import('../engine/projectIO');
    await importProjectFile(file);
    return { kind, clips: useStore.getState().project.tracks.reduce((n, t) => n + t.clips.length, 0), unmatched: [], warnings: [] };
  }
  const fps = useStore.getState().project.settings.fps;
  const parsed = parseInterchange(file.name, body, fps);
  const { assets } = useStore.getState();
  const built = buildProjectFromTimeline(parsed, assets);
  const assetList = Object.values(assets);
  useStore.getState().loadProjectData(built.project, assetList);
  // Re-hydrate the blob URLs for the assets we kept.
  for (const a of assetList) { if (a.kind !== 'lut') void getMediaURL(a.id); }
  const clips = built.project.tracks.reduce((n, t) => n + t.clips.length, 0);
  const report: TimelineImportReport = { kind, clips, unmatched: built.unmatched, warnings: built.warnings };
  useStore.getState().toast(
    `Imported ${clips} clip${clips === 1 ? '' : 's'} from ${parsed.source}` +
    (built.unmatched.length ? ` · ${built.unmatched.length} file${built.unmatched.length === 1 ? '' : 's'} need relinking` : ''),
    built.unmatched.length ? 'info' : 'success',
    9000,
  );
  return report;
}

/**
 * Import a timeline together with its media in one go: the user picks the
 * project file and the media files, we load the media first so name matching
 * succeeds.
 */
export async function importTimelineWithMedia(timeline: File, media: File[]): Promise<TimelineImportReport> {
  if (media.length) {
    const { errors } = await importFiles(media);
    if (errors.length) useStore.getState().toast(`${errors.length} media file${errors.length === 1 ? '' : 's'} could not be imported`, 'error');
  }
  return importTimelineFile(timeline);
}

/** Save a CapCut/VN-style JSON snapshot of our own timeline for debugging. */
export function exportDraftJson(): string {
  const { project, assets } = useStore.getState();
  const base = project.name.replace(/[^\w\- ]+/g, '').trim() || 'timeline';
  const body = JSON.stringify({ version: 1, project, assetNames: Object.values(assets).map((a) => a.name) }, null, 2);
  downloadBlob(new Blob([body], { type: 'application/json' }), `${base}-draft.json`);
  return `${base}-draft.json`;
}

/** Store a generated file (a log-expansion LUT, for example) as a media asset. */
export async function storeGeneratedAsset(name: string, blob: Blob): Promise<string> {
  const { uid } = await import('./utils');
  const id = uid('asset');
  await putMedia(id, blob);
  void name;
  return id;
}

export function describeImportError(e: unknown): string {
  return errorMessage(e);
}
