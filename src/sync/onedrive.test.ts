import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OneDriveBackend, findVaults, setTokenProviderForTests } from './onedrive';
import { VAULT_FILE } from './vault';

/** A tiny fake of the Graph endpoints the backend uses: files by path under one folder. */
function fakeGraph() {
  const files = new Map<string, string>(); // 'name' or 'backups/name'
  const FOLDER = 'F1';
  const pathOf = (url: URL) => decodeURIComponent(url.pathname.split(`/items/${FOLDER}:/`)[1]?.split(':')[0] ?? '');
  const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    if (url.host === 'download.test') return new Response(files.get(decodeURIComponent(url.pathname.slice(1))) ?? '', { status: 200 });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer T');
    if (url.pathname.includes('/search(')) return Response.json({ value: [{ name: VAULT_FILE, file: {}, lastModifiedDateTime: '2026-12-13T10:00:00Z', parentReference: { id: FOLDER, path: '/drive/root:/Northstar Economy' } }] });
    if (url.pathname.endsWith(`/items/${FOLDER}/children`)) return Response.json({ value: [...files.keys()].filter((k) => !k.includes('/')).map((name) => ({ name, file: {} })) });
    const p = pathOf(url);
    if (url.pathname.endsWith(':/children')) return Response.json({ value: [...files.keys()].filter((k) => k.startsWith(`${p}/`)).map((k) => ({ name: k.slice(p.length + 1), file: {} })) });
    if (url.pathname.endsWith(':/content') && method === 'PUT') { files.set(p, new TextDecoder().decode(init.body as Uint8Array)); return Response.json({}, { status: 201 }); }
    if (method === 'DELETE') { files.delete(p); return new Response(null, { status: 204 }); }
    if (method === 'GET') return files.has(p) ? Response.json({ id: p, '@microsoft.graph.downloadUrl': `https://download.test/${encodeURIComponent(p)}` }) : new Response('', { status: 404 });
    return new Response('unexpected', { status: 500 });
  });
  return { files, fetchMock, spot: { folderId: FOLDER, folderPath: '/Northstar Economy' } };
}

describe('OneDrive vault place', () => {
  let g: ReturnType<typeof fakeGraph>;
  beforeEach(() => { g = fakeGraph(); vi.stubGlobal('fetch', g.fetchMock); setTokenProviderForTests(async () => 'T'); });
  afterEach(() => vi.unstubAllGlobals());

  it('finds the vault the PC keeps in OneDrive', async () => {
    expect(await findVaults()).toEqual([{ folderId: 'F1', folderPath: '/Northstar Economy', modified: '2026-12-13T10:00:00Z' }]);
  });
  it('reads nothing before the first write, then reads back what it wrote', async () => {
    const b = new OneDriveBackend(g.spot);
    expect(await b.readMain()).toBeNull();
    await b.writeMain('{"v":1}');
    expect(await b.readMain()).toBe('{"v":1}');
    expect(b.label).toBe('OneDrive/Northstar Economy');
  });
  it('keeps backups in the backups folder and moves conflict copies there', async () => {
    const b = new OneDriveBackend(g.spot);
    await b.writeMain('main');
    g.files.set('aufwind-data-PC.aufwind', 'copy');
    expect((await b.listRoot()).sort()).toEqual(['aufwind-data-PC.aufwind', VAULT_FILE].sort());
    await b.moveRootToBackups('aufwind-data-PC.aufwind', 'merged-copy.aufwind');
    expect(await b.listRoot()).toEqual([VAULT_FILE]);
    expect(await b.listBackups()).toEqual(['merged-copy.aufwind']);
    expect(await b.readBackup('merged-copy.aufwind')).toBe('copy');
    await b.deleteBackup('merged-copy.aufwind');
    expect(await b.listBackups()).toEqual([]);
  });
});
