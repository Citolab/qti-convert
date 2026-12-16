import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  deletePackageCache,
  deleteUnusedPackageCaches,
  getPackageCacheName,
  releasePackageCache,
  retainPackageCache
} from './qti-package-cache';

/** CacheStorage stand-in: just the cache names, which is all the cleanup looks at. */
function stubCaches(names: string[]): Set<string> {
  const store = new Set(names);
  vi.stubGlobal('caches', {
    keys: async () => [...store],
    delete: async (name: string) => store.delete(name)
  });
  return store;
}

/**
 * Web Locks stand-in shared by "pages": `held` are locks other tabs hold; locks this module
 * requests are added while their callback's promise is pending, as the browser does.
 */
function stubLocks(held: string[] = []): Set<string> {
  const names = new Set(held);
  vi.stubGlobal('navigator', {
    locks: {
      request: async (name: string, _options: unknown, callback: () => Promise<void>) => {
        names.add(name);
        try {
          await callback();
        } finally {
          names.delete(name);
        }
      },
      query: async () => ({ held: [...names].map(name => ({ name, mode: 'shared' })), pending: [] })
    }
  });
  return names;
}

const cache = (id: string) => getPackageCacheName(id);
const lock = (id: string) => `qti-pkg-in-use:${id}`;

describe('package cache cleanup', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    for (const id of ['mine', 'previous']) releasePackageCache(id);
    vi.unstubAllGlobals();
  });

  test("keeps a package another tab is using and deletes the ones nobody uses", async () => {
    // The reported bug: an import in a second tab deleted every package cache, so the first
    // tab's import failed with "Runtime asset missing ... (404)".
    const store = stubCaches([cache('other-tab'), cache('abandoned'), cache('mine'), 'unrelated-cache']);
    stubLocks([lock('other-tab')]);
    await retainPackageCache('mine');

    const deleted = await deleteUnusedPackageCaches();

    expect(deleted).toEqual(['abandoned']);
    expect([...store].sort()).toEqual([cache('mine'), cache('other-tab'), 'unrelated-cache'].sort());
  });

  test('keeps the ids passed in, even without a lock', async () => {
    const store = stubCaches([cache('new'), cache('old')]);
    stubLocks();

    expect(await deleteUnusedPackageCaches(['new'])).toEqual(['old']);
    expect([...store]).toEqual([cache('new')]);
  });

  test('a released package becomes deletable', async () => {
    const store = stubCaches([cache('previous')]);
    stubLocks();
    await retainPackageCache('previous');
    expect(await deleteUnusedPackageCaches()).toEqual([]);

    releasePackageCache('previous');
    await Promise.resolve();

    expect(await deleteUnusedPackageCaches()).toEqual(['previous']);
    expect(store.size).toBe(0);
  });

  test('deletePackageCache releases the hold this page had on it', async () => {
    stubCaches([cache('mine')]);
    const locks = stubLocks();
    await retainPackageCache('mine');
    expect(locks.has(lock('mine'))).toBe(true);

    await deletePackageCache('mine');
    await Promise.resolve();

    expect(locks.has(lock('mine'))).toBe(false);
  });

  test('deletes nothing when Web Locks are unavailable, since it cannot tell what is in use', async () => {
    const store = stubCaches([cache('a'), cache('b')]);
    vi.stubGlobal('navigator', {});

    await retainPackageCache('a');
    expect(await deleteUnusedPackageCaches()).toEqual([]);
    expect(store.size).toBe(2);
  });
});
