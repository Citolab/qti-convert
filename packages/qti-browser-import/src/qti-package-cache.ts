export const QTI_PKG_URL_PREFIX = '/__qti_pkg__';

export function getPackageCacheName(packageId: string): string {
  return `qti-pkg-${packageId}`;
}

export function normalizeZipPath(path: string): string {
  const trimmed = path.trim().replace(/\\/g, '/');
  return trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
}

export function makePackageUrl(packageId: string, zipPath: string): string {
  const normalized = normalizeZipPath(zipPath);
  const encoded = normalized
    .split('/')
    .map(segment => encodeURIComponent(segment))
    .join('/');
  return `${QTI_PKG_URL_PREFIX}/${encodeURIComponent(packageId)}/${encoded}`;
}

function getMimeTypeFromFileName(filename: string): string {
  const extension = filename.split('.').pop()?.toLowerCase() || '';
  const mimeTypes: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    webp: 'image/webp',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    opus: 'audio/opus',
    pdf: 'application/pdf',
    json: 'application/json',
    xml: 'application/xml',
    css: 'text/css',
    js: 'application/javascript',
    mjs: 'application/javascript',
    html: 'text/html',
    txt: 'text/plain'
  };
  return mimeTypes[extension] || 'application/octet-stream';
}

export async function putTextFileInPackageCache(
  packageId: string,
  zipPath: string,
  content: string,
  contentType = 'application/xml'
): Promise<void> {
  const url = makePackageUrl(packageId, zipPath);
  const cache = await caches.open(getPackageCacheName(packageId));
  await cache.put(
    url,
    new Response(content, {
      headers: {
        'Content-Type': contentType
      }
    })
  );
}

export async function putBlobFileInPackageCache(packageId: string, zipPath: string, blob: Blob): Promise<void> {
  const url = makePackageUrl(packageId, zipPath);
  const cache = await caches.open(getPackageCacheName(packageId));
  const contentType = getMimeTypeFromFileName(zipPath);
  const typedBlob = blob.type ? blob : new Blob([blob], { type: contentType });
  await cache.put(
    url,
    new Response(typedBlob, {
      headers: {
        'Content-Type': typedBlob.type || contentType
      }
    })
  );
}

/**
 * Package caches are shared by every tab of the origin, so one page must not delete a package
 * another page is still importing or playing. Each page holds a shared Web Lock per package it
 * uses; a cache whose lock nobody holds is unused and may be deleted. The browser releases a
 * page's locks when it closes, so a closed tab's packages become unused on their own.
 */
const PACKAGE_LOCK_PREFIX = 'qti-pkg-in-use:';
const PACKAGE_CACHE_PREFIX = getPackageCacheName('');
const packageLockReleasers = new Map<string, () => void>();

function getLockManager(): LockManager | null {
  return typeof navigator !== 'undefined' && navigator.locks ? navigator.locks : null;
}

/**
 * Marks a package as in use by this page, until `releasePackageCache`, `deletePackageCache` or
 * the page closes. Other pages' cleanup then leaves its cache alone. `importQtiPackage` retains
 * the package it creates; call this again after a reload for a package the page keeps using.
 * Does nothing where Web Locks are unavailable (cleanup then never deletes another package).
 */
export async function retainPackageCache(packageId: string): Promise<void> {
  const locks = getLockManager();
  if (!locks || packageLockReleasers.has(packageId)) return;

  await new Promise<void>(acquired => {
    locks
      .request(`${PACKAGE_LOCK_PREFIX}${packageId}`, { mode: 'shared' }, () => {
        acquired();
        return new Promise<void>(release => packageLockReleasers.set(packageId, release));
      })
      .catch(() => acquired());
  });
}

/** Stops marking a package as in use by this page. Its cache stays until a cleanup finds it unused. */
export function releasePackageCache(packageId: string): void {
  packageLockReleasers.get(packageId)?.();
  packageLockReleasers.delete(packageId);
}

/**
 * Deletes the package caches no open page has retained, except those in `keep`, and returns
 * their package ids. Deletes nothing where Web Locks are unavailable, since it cannot tell
 * which packages other tabs are using.
 */
export async function deleteUnusedPackageCaches(keep: string[] = []): Promise<string[]> {
  const locks = getLockManager();
  if (!locks) return [];

  // List the caches before reading the locks. A page retains a package before it creates the
  // cache, so any cache in this list whose page is still alive shows up in the lock query.
  const packageIds = (await caches.keys())
    .filter(name => name.startsWith(PACKAGE_CACHE_PREFIX))
    .map(name => name.slice(PACKAGE_CACHE_PREFIX.length));

  const snapshot = await locks.query();
  const inUse = new Set(
    [...(snapshot.held ?? []), ...(snapshot.pending ?? [])]
      .map(lock => lock.name ?? '')
      .filter(name => name.startsWith(PACKAGE_LOCK_PREFIX))
      .map(name => name.slice(PACKAGE_LOCK_PREFIX.length))
  );

  const unused = packageIds.filter(id => !inUse.has(id) && !keep.includes(id));
  await Promise.all(unused.map(id => caches.delete(getPackageCacheName(id))));
  return unused;
}

/** Deletes a package's cache, even if another page still uses it, and releases this page's hold on it. */
export async function deletePackageCache(packageId: string): Promise<boolean> {
  releasePackageCache(packageId);
  return await caches.delete(getPackageCacheName(packageId));
}

export async function ensurePackageServiceWorkerReady(scriptUrl = '/sw.js', scope = '/'): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register(scriptUrl, { scope });
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>(resolve => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        navigator.serviceWorker.addEventListener('controllerchange', done, { once: true });
        setTimeout(done, 3000);
      });
    }
  } catch {
    // best effort
  }
}
