/**
 * Wealth → Warranties: receipts and warranties. What you bought, where, when, for how much (linked to its
 * movement if you like), how long the warranty lasts, and a photo of the receipt. The list lives in the
 * `warranties` preference (it syncs like other settings); the photos live in the `attachments` table on this
 * device only: that table is never synced and never in a backup file. Date math in domain/warranties.ts.
 */
import { useEffect, useMemo, useState } from 'react';
import { Camera, ImageOff, Lock, Pencil, Trash2 } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { db } from '../../db/db';
import { newId } from '../../db/repo';
import { Glass } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { GlassBtn } from '../../design/liquid';
import { PageHeader, Sheet, Toast } from '../../ui/Sheet';
import { endText, MONTH_CHOICES, sortWarranties, warrantyEnd, type Warranty, type WarrantyStatus } from '../../domain/warranties';
import { formatMoney, parseAmountInput, type Currency } from '../../lib/money';
import { addDays, formatDateCR, todayISO } from '../../lib/dates';
import type { Transaction } from '../../domain/schemas';
import './wealth-extra.css';

const crc = (n: number) => formatMoney(Math.round(n), 'CRC', { decimals: 0 });

/** Receipt photos on this device, as object URLs, for the ids given. */
function usePhotos(ids: string[]): Map<string, string> {
  const key = ids.join(',');
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let live = true;
    const made: string[] = [];
    void db.attachments.bulkGet(ids).then((rows) => {
      if (!live) return;
      const m = new Map<string, string>();
      rows.forEach((r) => { if (r) { const u = URL.createObjectURL(r.blob); made.push(u); m.set(r.id, u); } });
      setUrls(m);
    });
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return urls;
}

/** Shrinks a photo to at most 1600 px on its long side (JPEG), so receipts don't fill the device. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 900_000) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? file), 'image/jpeg', 0.85));
  } catch { return file; }
}

/** Removes receipt photos that no warranty points to any more. */
async function sweepPhotos(items: Warranty[]) {
  const used = new Set(items.map((w) => w.photoId).filter(Boolean));
  const keys = (await db.attachments.toCollection().primaryKeys()) as string[];
  const orphans = keys.filter((k) => k.startsWith('wr-') && !used.has(k));
  if (orphans.length) await db.attachments.bulkDelete(orphans);
}

export default function Warranties() {
  const l = useLedger();
  const today = todayISO();
  const [pref, setPref] = usePref('warranties');
  const [edit, setEdit] = useState<Warranty | 'new' | null>(null);
  const [view, setView] = useState<Warranty | null>(null);
  const [toast, setToast] = useState<{ msg: string; undo?: () => void; sweep?: boolean } | null>(null);
  const rows = useMemo(() => sortWarranties(pref.items, today), [pref.items, today]);
  const photos = usePhotos(pref.items.map((w) => w.photoId).filter((x): x is string => !!x));
  const covered = rows.filter((r) => r.status.state === 'active' || r.status.state === 'soon');
  const soon = rows.filter((r) => r.status.state === 'soon');
  const expired = rows.filter((r) => r.status.state === 'expired');
  const coveredValue = covered.reduce((s, r) => s + l.toCRC(r.price, r.currency), 0);
  const elsewhere = rows.filter((r) => r.photoId && !photos.has(r.photoId)).length;
  const txById = useMemo(() => new Map(l.transactions.map((t) => [t.id, t])), [l.transactions]);

  async function save(w: Warranty) {
    const before = pref;
    await setPref({ items: [...pref.items.filter((x) => x.id !== w.id), w] });
    setEdit(null);
    setToast({ msg: `Saved ${w.item}`, undo: () => void setPref(before), sweep: true });
  }
  async function remove(w: Warranty) {
    const before = pref;
    await setPref({ items: pref.items.filter((x) => x.id !== w.id) });
    setEdit(null);
    setToast({ msg: `Removed ${w.item}`, undo: () => void setPref(before), sweep: true });
  }
  // Photos of removed or replaced receipts go once the undo has had its chance.
  const toastDone = () => { const sw = toast?.sweep; setToast(null); if (sw) void sweepPhotos(pref.items); };

  return (
    <div className="page-stack">
      <PageHeader title="Warranties" sub="Receipts and warranties in one place, so you know what's still covered before something breaks.">
        <GlassBtn className="btn btn-primary" onClick={() => setEdit('new')}>+ Warranty</GlassBtn>
      </PageHeader>
      <div className="scroll-box fill wx-scroll" tabIndex={0} aria-label="Warranties">
        <div className="wx-page">
          <div className="kpi-row">
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Covered now</span></div>
              <div className="kpi-val">{covered.length}</div>
              <div className="kpi-sub">{covered.length ? <>Worth {crc(coveredValue)} when bought</> : 'Nothing under warranty yet'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Ending in 30 days</span></div>
              <div className="kpi-val">{soon.length}</div>
              <div className="kpi-sub">{soon[0] ? <>{soon[0].item}: {endText(soon[0].status)}</> : 'None. The bell tells you 30 days before.'}</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Expired</span></div>
              <div className="kpi-val">{expired.length}</div>
              <div className="kpi-sub">Kept for the receipt</div>
            </section>
            <section className="home-card lg-card kpi">
              <div className="kpi-top"><span className="kpi-label">Receipt photos</span><InfoTip text="Photos are kept in this device's own storage. They are never synced to your data folder and never put in a backup file, so they don't leave this device." /></div>
              <div className="kpi-val">{photos.size}</div>
              <div className="kpi-sub">{elsewhere ? `${elsewhere} on another device` : 'On this device only'}</div>
            </section>
          </div>

          <div className="home-row">
            <Glass strong pad={16} className="rep-card span-8" aria-label="Everything you bought">
              <div className="wx-head"><h2 className="card-h" style={{ margin: 0 }}>Everything with a receipt</h2><span className="small faint">Still covered first, ending soonest first</span></div>
              {!rows.length ? <p className="small muted" style={{ margin: 0 }}>Nothing yet. Add the laptop, the fridge or the phone: when you bought it, how long the warranty lasts, and a photo of the receipt.</p> : (
                <div className="wr-rows" role="table" aria-label="Warranties">
                  <div className="wr-row wr-headrow" role="row"><span role="columnheader">Receipt</span><span role="columnheader">Item</span><span role="columnheader">Bought</span><span role="columnheader" className="r">Price</span><span role="columnheader">Warranty ends</span><span role="columnheader" /></div>
                  {rows.map((r) => <Row key={r.id} w={r} s={r.status} photo={r.photoId ? photos.get(r.photoId) : undefined} linked={!!(r.txId && txById.has(r.txId))} onView={() => setView(r)} onEdit={() => setEdit(r)} onRemove={() => void remove(r)} />)}
                </div>
              )}
            </Glass>
            <Glass strong pad={16} className="rep-card span-4" aria-label="Ending soon">
              <h2 className="card-h" style={{ margin: 0 }}>Ending soon</h2>
              {!soon.length ? <p className="small muted" style={{ margin: 0 }}>No warranty ends in the next 30 days.</p> : (
                <ul className="wr-soon">{soon.map((w) => <li key={w.id}><span><b>{w.item}</b>: warranty {endText(w.status)}<br /><span className="small faint">Last day {formatDateCR(w.status.end)}{w.shop ? ` · ${w.shop}` : ''}</span></span><GlassBtn className="btn btn-sm btn-ghost" onClick={() => setView(w)}>Receipt</GlassBtn></li>)}</ul>
              )}
              <p className="small muted" style={{ margin: 0 }}>Anything not working right? Take it back before the last day, with the receipt.</p>
              <div className="wr-lock small muted"><Lock size={15} aria-hidden /><span><b>Photos never leave this device.</b> The list itself (item, shop, dates, price) syncs with your other settings; the receipt photos stay in this device's storage and are not in backup files. On another device you'll see the item without its photo.</span></div>
            </Glass>
          </div>
        </div>
      </div>
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit === 'new' ? 'New warranty' : edit ? `Edit ${edit.item}` : ''}>
        {edit && <WarrantyForm w={edit === 'new' ? null : edit} today={today} txs={l.transactions} photo={edit !== 'new' && edit.photoId ? photos.get(edit.photoId) : undefined}
          onSave={(w) => void save(w)} onRemove={edit !== 'new' ? () => void remove(edit) : undefined} />}
      </Sheet>
      <Sheet open={!!view} onClose={() => setView(null)} title={view ? `Receipt: ${view.item}` : ''}>
        {view && <div className="wr-big">
          {view.photoId && photos.get(view.photoId) ? <img src={photos.get(view.photoId)} alt={`Receipt for ${view.item}`} /> : <p className="small muted">{view.photoId ? 'The photo of this receipt is on another device (photos never leave the device they were taken on).' : 'No photo of this receipt.'}</p>}
          <p className="small muted">{view.shop ? `${view.shop} · ` : ''}{formatDateCR(view.date)} · {formatMoney(view.price, view.currency, { decimals: 0 })}{view.months ? ` · ${view.months}-month warranty, last day ${formatDateCR(warrantyEnd(view))}` : ''}</p>
          {view.notes && <p className="small">{view.notes}</p>}
        </div>}
      </Sheet>
      {toast && <Toast message={toast.msg} action={toast.undo ? 'Undo' : undefined} onAction={() => { toast.undo?.(); setToast({ msg: 'Undone' }); }} onDone={toastDone} />}
    </div>
  );
}

function Row({ w, s, photo, linked, onView, onEdit, onRemove }: { w: Warranty; s: WarrantyStatus; photo?: string; linked: boolean; onView: () => void; onEdit: () => void; onRemove: () => void }) {
  return (
    <div className={`wr-row ${s.state}`} role="row">
      <span role="cell"><button type="button" className="wr-thumb" onClick={onView} aria-label={`Receipt for ${w.item}`}>{photo ? <img src={photo} alt="" /> : w.photoId ? <ImageOff size={18} aria-hidden /> : <Camera size={18} aria-hidden />}</button></span>
      <span role="cell" className="wr-name"><b>{w.item}</b><span className="small faint">{w.shop || 'Shop not set'}{linked ? ' · linked to its movement' : ''}</span></span>
      <span role="cell" className="small">{formatDateCR(w.date)}{w.months > 0 && <><br /><span className="faint">{w.months}-month warranty</span></>}</span>
      <span role="cell" className="r money">{formatMoney(w.price, w.currency, { decimals: 0 })}</span>
      <span role="cell" className="wr-when">
        <span className={`small ${s.state === 'soon' ? 'soon' : ''}`}>{s.state === 'none' ? 'No warranty' : endText(s)}</span>
        {s.state !== 'none' && <span className="wx-track" aria-hidden><i className={s.state === 'soon' ? 'soon' : ''} style={{ width: `${s.elapsed * 100}%` }} /></span>}
      </span>
      <span role="cell" className="wr-act">
        <button className="icon-btn" aria-label={`Edit ${w.item}`} title="Edit" onClick={onEdit}><Pencil size={15} /></button>
        <button className="icon-btn" aria-label={`Remove ${w.item}`} title="Remove" onClick={onRemove}><Trash2 size={15} /></button>
      </span>
    </div>
  );
}

const txAmount = (t: Transaction) => ('amount' in t ? t.amount : 0);

function WarrantyForm({ w, today, txs, photo, onSave, onRemove }: { w: Warranty | null; today: string; txs: Transaction[]; photo?: string; onSave: (w: Warranty) => void; onRemove?: () => void }) {
  const [item, setItem] = useState(w?.item ?? '');
  const [shop, setShop] = useState(w?.shop ?? '');
  const [date, setDate] = useState(w?.date ?? today);
  const [currency, setCurrency] = useState<Currency>(w?.currency ?? 'CRC');
  const [raw, setRaw] = useState(w?.price ? String(Math.round(w.price / 100)) : '');
  const [months, setMonths] = useState(String(w?.months ?? 12));
  const [txId, setTxId] = useState(w?.txId ?? '');
  const [notes, setNotes] = useState(w?.notes ?? '');
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const [dropPhoto, setDropPhoto] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  // Purchases within 10 days of the date, nearest first: the movement it was paid with.
  const near = useMemo(() => txs.filter((t) => t.kind === 'expense' && t.date >= addDays(date, -10) && t.date <= addDays(date, 10))
    .sort((a, b) => Math.abs(Date.parse(a.date) - Date.parse(date)) - Math.abs(Date.parse(b.date) - Date.parse(date)) || txAmount(b) - txAmount(a)).slice(0, 40), [txs, date]);
  const linked = txs.find((t) => t.id === txId);
  const options = linked && !near.includes(linked) ? [linked, ...near] : near;
  function pick(id: string) {
    setTxId(id);
    const t = txs.find((x) => x.id === id);
    if (!t) return;
    setRaw(String(Math.round((t.fx ? t.fx.amount : txAmount(t)) / 100)));
    setCurrency(t.fx ? 'USD' : t.currency);
    setDate(t.date);
    if (!shop.trim() && t.description) setShop(t.description);
  }
  async function onFile(f: File | undefined) {
    if (!f) return;
    const blob = await shrink(f);
    setFile({ blob, url: URL.createObjectURL(blob) });
    setDropPhoto(false);
  }
  async function submit() {
    const price = raw.trim() ? parseAmountInput(raw, currency) : 0;
    const m = Number(months);
    if (!item.trim()) return setErr('What did you buy?');
    if (price === null) return setErr('Check the price: numbers only');
    if (!date || date > today) return setErr('The purchase date is missing or in the future');
    if (!Number.isInteger(m) || m < 0 || m > 240) return setErr('The warranty is 0 to 240 months');
    setBusy(true);
    let photoId = dropPhoto ? undefined : w?.photoId;
    if (file) {
      photoId = `wr-${newId()}`;
      await db.attachments.put({ id: photoId, blob: file.blob, mime: file.blob.type || 'image/jpeg', createdAt: Date.now() });
    }
    onSave({ id: w?.id ?? newId(), item: item.trim(), shop: shop.trim(), date, price: price ?? 0, currency, months: m, txId: txId || undefined, photoId, notes: notes.trim(), createdAt: w?.createdAt ?? Date.now() });
  }
  const shown = file?.url ?? (dropPhoto ? undefined : photo);
  return (
    <form className="wx-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <div className="field"><label htmlFor="wr-item">What did you buy</label><input id="wr-item" data-autofocus className="input" placeholder="Laptop, fridge, phone…" value={item} onChange={(e) => setItem(e.target.value)} /></div>
      <div className="field"><label htmlFor="wr-tx">Paid with <span className="faint wx-opt">(optional)</span> <InfoTip text="Link the movement it was paid with: the price, date and shop are filled in from it. Purchases within 10 days of the date are listed." /></label>
        <select id="wr-tx" className="input" value={txId} onChange={(e) => pick(e.target.value)}>
          <option value="">Not linked</option>
          {options.map((t) => <option key={t.id} value={t.id}>{formatDateCR(t.date)} · {t.description || 'No description'} · {formatMoney(txAmount(t), t.currency, { decimals: 0 })}</option>)}
        </select></div>
      <div className="grid2">
        <div className="field"><label htmlFor="wr-shop">Shop</label><input id="wr-shop" className="input" placeholder="Monge, Gollo, Amazon…" value={shop} onChange={(e) => setShop(e.target.value)} /></div>
        <div className="field"><label htmlFor="wr-date">Bought on</label><input id="wr-date" type="date" className="input" max={today} value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="field"><label htmlFor="wr-price">Price</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input id="wr-price" className="input" inputMode="decimal" style={{ flex: 1, minWidth: 0 }} value={raw} onChange={(e) => setRaw(e.target.value)} />
            <select className="input" aria-label="Currency" style={{ width: 64 }} value={currency} onChange={(e) => setCurrency(e.target.value as Currency)}><option value="CRC">₡</option><option value="USD">$</option></select>
          </div></div>
        <div className="field"><label htmlFor="wr-m">Warranty, months</label><input id="wr-m" className="input" inputMode="numeric" list="wr-ms" value={months} onChange={(e) => setMonths(e.target.value)} /><datalist id="wr-ms">{MONTH_CHOICES.map((m) => <option key={m} value={m} />)}</datalist></div>
      </div>
      <div className="field wr-photo"><span className="small" style={{ fontWeight: 600 }}>Receipt photo <span className="faint wx-opt">(stays on this device)</span></span>
        {shown && <img src={shown} alt="Receipt" />}
        {!shown && w?.photoId && !dropPhoto && <span className="small muted">The photo is on another device.</span>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label className="btn btn-sm" style={{ cursor: 'pointer' }}><Camera size={15} aria-hidden /> {shown ? 'Replace photo' : 'Add photo'}
            <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => void onFile(e.target.files?.[0])} /></label>
          {shown && <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setFile(null); setDropPhoto(true); }}>Remove photo</button>}
        </div>
      </div>
      <div className="field"><label htmlFor="wr-notes">Notes <span className="faint wx-opt">(optional)</span></label><input id="wr-notes" className="input" placeholder="Serial number, who to call…" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
      {err && <p className="small" role="alert" style={{ color: 'var(--expense)', margin: 0 }}>{err}</p>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        {onRemove && <GlassBtn type="button" className="btn btn-ghost" style={{ marginRight: 'auto' }} onClick={onRemove}>Remove</GlassBtn>}
        <GlassBtn type="submit" className="btn btn-primary" disabled={busy}>{w ? 'Save' : 'Add'}</GlassBtn>
      </div>
    </form>
  );
}
