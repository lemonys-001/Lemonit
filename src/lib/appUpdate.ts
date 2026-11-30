/**
 * In-app update checker for the native Android (Capacitor) build. The web PWA
 * updates itself via its service worker; the APK bundles its assets, so it
 * checks GitHub Releases for a newer version and offers the new APK download.
 * No backend — it talks only to the public GitHub API, and only when online.
 */

export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';
const REPO = 'lemonys-001/Lemonit';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

/** True when running inside the Capacitor native shell (APK), not the web PWA. */
export function isNativeApp(): boolean {
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

/** Compare two dotted version strings. Returns >0 if a>b, <0 if a<b, 0 if equal. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface UpdateInfo {
  version: string;
  url: string;       // direct APK download (or release page fallback)
  pageUrl: string;   // release page
  notes: string;
}

/**
 * Check GitHub for a newer release. Returns update info when a newer version
 * exists, otherwise null. Throws on network/HTTP errors so the caller can show
 * an appropriate message.
 */
export async function checkForUpdate(signal?: AbortSignal): Promise<UpdateInfo | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal,
  });
  if (!res.ok) throw new Error(`Update check failed (HTTP ${res.status})`);
  const data = await res.json() as {
    tag_name?: string; html_url?: string; body?: string;
    assets?: { name: string; browser_download_url: string }[];
  };
  const latest = (data.tag_name ?? '').replace(/^v/, '');
  if (!latest || compareVersions(latest, APP_VERSION) <= 0) return null;
  const apk = (data.assets ?? []).find((a) => /\.apk$/i.test(a.name));
  const pageUrl = data.html_url ?? `https://github.com/${REPO}/releases/latest`;
  return {
    version: latest,
    url: apk?.browser_download_url ?? pageUrl,
    pageUrl,
    notes: data.body ?? '',
  };
}
