/**
 * OneDrive as a vault place, for the browser (iPhone Safari / Home Screen app).
 *
 * The desktop app writes the vault file into a folder inside OneDrive; OneDrive copies it to the cloud.
 * Here the phone reads and writes that SAME file directly through Microsoft Graph, so both devices meet
 * on one file and the existing sync engine merges them (revisions, conflicts, backups: all unchanged).
 *
 * The file is encrypted on your devices (AES-GCM, your vault password) before it ever leaves them,
 * so Microsoft only stores scrambled bytes.
 *
 * Sign-in: Microsoft's own library (MSAL) with the standard browser flow (authorization code + PKCE).
 * No secret is involved: the "client ID" identifies the app registration and is public by design.
 * Permission asked: Files.ReadWrite (your own OneDrive files) + offline_access (stay signed in).
 */
import type { PublicClientApplication, AccountInfo } from '@azure/msal-browser';
import type { VaultBackend } from './backends';
import { BACKUP_DIR, VAULT_FILE } from './vault';

const GRAPH = 'https://graph.microsoft.com/v1.0';
export const SCOPES = ['Files.ReadWrite'];
/** Graph's simple upload takes up to 4 MB; bigger files go through an upload session in chunks. */
const SIMPLE_MAX = 4 * 1024 * 1024 - 1024;
const CHUNK = 320 * 1024 * 10; // must be a multiple of 320 KiB

/** Built into the published web app (repo variable MS_CLIENT_ID), or typed once in Settings. */
export function clientId(): string | null {
  const built = (import.meta.env.VITE_MS_CLIENT_ID as string | undefined)?.trim();
  if (built) return built;
  try { return localStorage.getItem('aufwind.ms.clientId'); } catch { return null; }
}
export function setClientId(id: string) { try { localStorage.setItem('aufwind.ms.clientId', id.trim()); } catch { /* ignore */ } }
export const redirectUri = () => `${window.location.origin}${import.meta.env.BASE_URL}`;

let msal: PublicClientApplication | null = null;
async function app(): Promise<PublicClientApplication> {
  if (msal) return msal;
  const id = clientId();
  if (!id) throw new Error('OneDrive is not set up yet: the app needs its Microsoft client ID (see Settings → Data).');
  const { PublicClientApplication } = await import('@azure/msal-browser');
  // "common": personal Microsoft accounts (OneDrive personal) and work/school accounts.
  const a = new PublicClientApplication({
    auth: { clientId: id, authority: 'https://login.microsoftonline.com/common', redirectUri: redirectUri(), navigateToLoginRequestUrl: false },
    cache: { cacheLocation: 'localStorage' }, // survives closing the Home Screen app
  });
  await a.initialize();
  // Coming back from Microsoft's sign-in page: finish it here.
  const back = await a.handleRedirectPromise();
  if (back?.account) a.setActiveAccount(back.account);
  else if (!a.getActiveAccount() && a.getAllAccounts()[0]) a.setActiveAccount(a.getAllAccounts()[0]!);
  msal = a;
  return a;
}

export async function signedInAccount(): Promise<AccountInfo | null> {
  if (!clientId()) return null;
  return (await app()).getActiveAccount();
}

/** Opens Microsoft's sign-in page; the app reloads on return and `bootSync` picks it up. */
export async function signIn(): Promise<void> {
  await (await app()).loginRedirect({ scopes: SCOPES, prompt: 'select_account' });
}

export async function signOut(): Promise<void> {
  const a = await app();
  const acc = a.getActiveAccount();
  // Forget this device's sign-in without leaving the app (no logout page).
  if (acc) await a.clearCache({ account: acc });
}

async function token(): Promise<string> {
  const a = await app();
  const account = a.getActiveAccount();
  if (!account) throw new Error('Not signed in to OneDrive.');
  try {
    return (await a.acquireTokenSilent({ scopes: SCOPES, account })).accessToken;
  } catch (e) {
    const { InteractionRequiredAuthError } = await import('@azure/msal-browser');
    if (e instanceof InteractionRequiredAuthError) { await a.acquireTokenRedirect({ scopes: SCOPES, account }); }
    throw e;
  }
}

let getToken: () => Promise<string> = token;
/** Tests: talk to a fake Graph without signing in. */
export function setTokenProviderForTests(fn: () => Promise<string>) { getToken = fn; }

export class GraphError extends Error { constructor(readonly status: number, message: string) { super(message); } }

async function graph(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(path.startsWith('http') ? path : `${GRAPH}${path}`, { ...init, headers: { Authorization: `Bearer ${await getToken()}`, ...(init.headers ?? {}) } });
  if (!res.ok && res.status !== 404) throw new GraphError(res.status, `OneDrive: ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return res;
}

const seg = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export interface VaultSpot { folderId: string; folderPath: string; modified?: string }

/** Every copy of the vault file in your OneDrive (normally one: the folder the desktop app uses). */
export async function findVaults(): Promise<VaultSpot[]> {
  const res = await graph(`/me/drive/root/search(q='${encodeURIComponent(VAULT_FILE)}')?select=name,parentReference,lastModifiedDateTime,file`);
  if (res.status === 404) return [];
  const j = (await res.json()) as { value: { name: string; file?: object; lastModifiedDateTime?: string; parentReference: { id: string; path?: string } }[] };
  return j.value
    .filter((x) => x.file && x.name === VAULT_FILE && !(x.parentReference.path ?? '').endsWith(`/${BACKUP_DIR}`))
    .map((x) => ({ folderId: x.parentReference.id, folderPath: (x.parentReference.path ?? '').replace(/^\/drive\/root:/, '') || '/', modified: x.lastModifiedDateTime }));
}

/** A folder you name (e.g. "Northstar Economy"), when search hasn't indexed the file yet. */
export async function spotByPath(path: string): Promise<VaultSpot | null> {
  const p = path.trim().replace(/^\/+|\/+$/g, '');
  const res = await graph(p ? `/me/drive/root:/${seg(p)}?select=id,folder` : '/me/drive/root?select=id,folder');
  if (res.status === 404) return null;
  const j = (await res.json()) as { id: string; folder?: object };
  return j.folder ? { folderId: j.id, folderPath: p ? `/${p}` : '/' } : null;
}

export class OneDriveBackend implements VaultBackend {
  kind = 'onedrive' as const;
  constructor(readonly spot: VaultSpot) {}
  get label() { return `OneDrive${this.spot.folderPath}`; }
  private item(name: string) { return `/me/drive/items/${this.spot.folderId}:/${seg(name)}:`; }

  private async read(name: string): Promise<string | null> {
    // Ask for a short-lived download link, then fetch it without our token (it's pre-authorised).
    const meta = await graph(`${this.item(name)}?select=id,@microsoft.graph.downloadUrl`);
    if (meta.status === 404) return null;
    const url = ((await meta.json()) as Record<string, string>)['@microsoft.graph.downloadUrl'];
    if (!url) return null;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new GraphError(res.status, `OneDrive download: ${res.status}`);
    return res.text();
  }

  /** OneDrive swaps the whole file in when an upload completes: readers see the old or the new one, never half. */
  private async write(name: string, text: string): Promise<void> {
    const body = new TextEncoder().encode(text);
    if (body.byteLength <= SIMPLE_MAX) {
      await graph(`${this.item(name)}/content`, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body });
      return;
    }
    const s = await graph(`${this.item(name)}/createUploadSession`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'replace' } }) });
    const { uploadUrl } = (await s.json()) as { uploadUrl: string };
    for (let at = 0; at < body.byteLength; at += CHUNK) {
      const part = body.subarray(at, Math.min(at + CHUNK, body.byteLength));
      // The upload URL carries its own authorisation: no token header here.
      const r = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${at}-${at + part.byteLength - 1}/${body.byteLength}` }, body: part });
      if (!r.ok && r.status !== 202) throw new GraphError(r.status, `OneDrive upload: ${r.status}`);
    }
  }

  private async list(sub: string): Promise<string[]> {
    const path = sub ? `${this.item(sub)}/children` : `/me/drive/items/${this.spot.folderId}/children`;
    const out: string[] = [];
    let next: string | undefined = `${path}?select=name,file&$top=200`;
    while (next) {
      const res = await graph(next);
      if (res.status === 404) return out;
      const j = (await res.json()) as { value: { name: string; file?: object }[]; '@odata.nextLink'?: string };
      out.push(...j.value.filter((x) => x.file).map((x) => x.name));
      next = j['@odata.nextLink'];
    }
    return out;
  }

  readMain() { return this.read(VAULT_FILE); }
  writeMain(text: string) { return this.write(VAULT_FILE, text); }
  listRoot() { return this.list(''); }
  async readRoot(name: string) { return (await this.read(name)) ?? ''; }
  async moveRootToBackups(name: string, newName: string) {
    const t = await this.readRoot(name);
    await this.writeBackup(newName, t);
    await graph(this.item(name), { method: 'DELETE' });
  }
  writeBackup(name: string, text: string) { return this.write(`${BACKUP_DIR}/${name}`, text); }
  async readBackup(name: string) { return (await this.read(`${BACKUP_DIR}/${name}`)) ?? ''; }
  listBackups() { return this.list(BACKUP_DIR); }
  async deleteBackup(name: string) { await graph(this.item(`${BACKUP_DIR}/${name}`), { method: 'DELETE' }); }
}
