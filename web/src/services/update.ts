export type UpdateManifest = {
  schemaVersion?: number;
  version: string;
  channel?: 'stable' | 'beta' | 'nightly' | string;
  title?: string;
  notes?: string[] | string;
  downloadUrl?: string;
  releaseUrl?: string;
  publishedAt?: string;
  sha256?: string;
  mandatory?: boolean;
};

export type UpdateInfo = UpdateManifest & {
  currentVersion: string;
  version: string;
  downloadUrl: string;
};

const DEFAULT_MANIFEST_URL = 'https://raw.githubusercontent.com/qiyu2040-glitch/qiyu-studio/main/release.json';
const GITHUB_RELEASES_URL = 'https://api.github.com/repos/qiyu2040-glitch/qiyu-studio/releases/latest';

function normalizeVersion(value: unknown): string {
  const text = String(value || '').trim().replace(/^v/i, '');
  const match = text.match(/^(\d+(?:\.\d+){0,3})(?:[-+].*)?$/);
  return match?.[1] || '';
}

export function compareVersions(left: string, right: string): number {
  const a = normalizeVersion(left).split('.').map((part) => Number(part) || 0);
  const b = normalizeVersion(right).split('.').map((part) => Number(part) || 0);
  const length = Math.max(a.length, b.length, 3);
  for (let i = 0; i < length; i += 1) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0) ? 1 : -1;
  }
  return 0;
}

function asNotes(value: unknown): string[] {
  const clean = (item: unknown) => String(item)
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*[-*]+\s*/, '')
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
    .replace(/\*+/g, '')
    .trim();
  if (Array.isArray(value)) return value.map(clean).filter(Boolean).slice(0, 8);
  if (typeof value === 'string' && value.trim()) return value.split(/\r?\n/).map(clean).filter(Boolean).slice(0, 8);
  return [];
}

function normalizeManifest(input: any): UpdateManifest | null {
  if (!input || typeof input !== 'object') return null;
  const version = normalizeVersion(input.version || input.tag_name || input.name);
  if (!version) return null;
  const assets = Array.isArray(input.assets) ? input.assets : [];
  const preferredAsset = assets.find((asset: any) => /qiyu.*win.*\.(zip|7z)$/i.test(String(asset?.name || '')))
    || assets.find((asset: any) => /\.(zip|7z)$/i.test(String(asset?.name || '')));
  const releaseUrl = String(input.releaseUrl || input.html_url || '').trim();
  const downloadUrl = String(input.downloadUrl || input.browser_download_url || preferredAsset?.browser_download_url || releaseUrl).trim();
  if (!downloadUrl) return null;
  return {
    schemaVersion: Number(input.schemaVersion || 1),
    version,
    channel: input.channel || 'stable',
    title: String(input.title || '').trim() || undefined,
    notes: asNotes(input.notes ?? input.body),
    downloadUrl,
    releaseUrl: releaseUrl || downloadUrl,
    publishedAt: String(input.publishedAt || input.published_at || '').trim() || undefined,
    sha256: String(input.sha256 || '').trim() || undefined,
    mandatory: Boolean(input.mandatory),
  };
}

async function fetchJson(url: string, timeoutMs = 4500): Promise<any> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    window.clearTimeout(timer);
  }
}

async function readCurrentVersion(): Promise<string> {
  try {
    const health = await fetchJson('/api/health', 3000);
    const version = normalizeVersion(health?.releaseVersion);
    if (version) return version;
  } catch { /* An update check must never block the workbench. */ }
  return normalizeVersion(__QIYU_VERSION__) || '0.0.0';
}

async function readManifest(): Promise<UpdateManifest | null> {
  const configured = String(import.meta.env.VITE_QIYU_UPDATE_MANIFEST_URL || '').trim();
  const manifestUrl = configured || DEFAULT_MANIFEST_URL;
  const candidates: UpdateManifest[] = [];
  try {
    const url = manifestUrl + (manifestUrl.includes('?') ? '&' : '?') + 't=' + Date.now();
    const manifest = normalizeManifest(await fetchJson(url));
    if (manifest) candidates.push(manifest);
  } catch { /* Fall back to the GitHub release API below. */ }
  try {
    const manifest = normalizeManifest(await fetchJson(GITHUB_RELEASES_URL));
    if (manifest) candidates.push(manifest);
  } catch {
    /* A cached or static release manifest is enough when the API is unavailable. */
  }
  return candidates.reduce<UpdateManifest | null>((latest, candidate) => {
    if (!latest || compareVersions(candidate.version, latest.version) > 0) return candidate;
    return latest;
  }, null);
}

export async function checkForUpdate(): Promise<UpdateInfo | null> {
  const [currentVersion, manifest] = await Promise.all([readCurrentVersion(), readManifest()]);
  if (!manifest || compareVersions(manifest.version, currentVersion) <= 0 || !manifest.downloadUrl) return null;
  return { ...manifest, currentVersion, version: manifest.version, downloadUrl: manifest.downloadUrl };
}

export function updateDismissed(version: string): boolean {
  try {
    return localStorage.getItem(`qiyu.update.dismissed.${normalizeVersion(version)}`) === '1';
  } catch {
    return false;
  }
}

export function dismissUpdate(version: string): void {
  try {
    localStorage.setItem(`qiyu.update.dismissed.${normalizeVersion(version)}`, '1');
  } catch { /* Local storage is optional. */ }
}
