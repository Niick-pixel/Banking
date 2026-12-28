/**
 * Import a bank statement (v0.43): CSV from any bank (map the columns once, save it as a preset) or
 * OFX/QFX. A card statement PDF (v0.63) is read on this device and checked line by line (PdfImport). Rows you already have are recognised — imported before, or typed in by hand — so nothing
 * lands twice. New rows go through your rules, then wait in To review. One batch, one Undo.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileUp, Save, Undo2 } from 'lucide-react';
import { useLedger } from '../../app/data';
import { usePref } from '../../app/prefs';
import { Glass, Pill, Segmented } from '../../design/components';
import { InfoTip } from '../../design/components/InfoTip';
import { PageHeader, Toast } from '../../ui/Sheet';
import { commitStatement, newId, saveCategory, undoImport, UndoBlockedError } from '../../db/repo';
import { guessPreset, isOFX, isOtherSpending, parseCSV, parseOFX, planRows, rowsFromCSV, rowToTx, type ImportPreset, type ParsedStatement, type PlannedRow, type RowStatus } from '../../import/statement';
import { formatMoney } from '../../lib/money';
import { Empty, Stat } from '../reports/kit';
import { dShort } from './kit';
import PdfImport from './PdfImport';
import { cardFor } from '../../domain/household';
import { parseCardStatement } from '../../domain/pdfstatement';

const STATUS: Record<RowStatus, { label: string; tone: 'income' | 'neutral' | 'savings' | 'expense' }> = {
  new: { label: 'New', tone: 'income' }, match: { label: 'Already logged', tone: 'savings' }, same: { label: 'Imported before', tone: 'neutral' }, skip: { label: 'Left out', tone: 'expense' },
};
const DELIMS: { value: ImportPreset['delimiter']; label: string }[] = [{ value: ',', label: 'Comma' }, { value: ';', label: 'Semicolon' }, { value: '\t', label: 'Tab' }, { value: '|', label: 'Bar' }];

export default function ImportStatement() {
  const l = useLedger();
  const [presets, setPresets] = usePref('importPresets');
  const [rules] = usePref('userRules');
  const accounts = l.accounts.filter((a) => !a.archived && a.type !== 'receivable');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [accId, setAccId] = useState('');
  const [preset, setPreset] = useState<ImportPreset | null>(null);
  const [exclude, setExclude] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [err, setErr] = useState('');
  const [pdf, setPdf] = useState<{ name: string; lines: string[] } | null>(null);
  const [locked, setLocked] = useState<{ name: string; data: ArrayBuffer; msg: string } | null>(null);
  const [password, setPassword] = useState('');
  const [reading, setReading] = useState(false);
  const [undoId, setUndoId] = useState('');
  const acc = l.account.get(accId);
  const ofx = !!file && isOFX(file.text);

  async function openPdf(name: string, data: ArrayBuffer, pass?: string) {
    setReading(true);
    try {
      const { pdfLines, PdfPasswordError } = await import('../../import/pdftext');
      try {
        // pdf.js takes over the buffer it reads, so keep a copy for a second try with a password.
        const lines = await pdfLines(data.slice(0), pass);
        setLocked(null); setPassword(''); setPdf({ name, lines });
        // The card number on the statement picks the account, when you've told the app its last 4 digits.
        const st = parseCardStatement(lines);
        const hit = st.cards.map((c) => cardFor(l.accounts, c)).find(Boolean);
        if (hit && !accId) setAccId(hit.account.id);
      } catch (e) {
        if (e instanceof PdfPasswordError) setLocked({ name, data, msg: e.message });
        else setErr(e instanceof Error ? e.message : String(e));
      }
    } finally { setReading(false); }
  }

  async function onFile(f: File) {
    setErr(''); setExclude(new Set()); setPdf(null); setLocked(null);
    const buf = await f.arrayBuffer();
    if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') { setFile(null); await openPdf(f.name, buf); return; }
    // Most banks export UTF-8; older ones Windows-1252. Pick whichever has no replacement characters.
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);
    setFile({ name: f.name, text });
    if (!isOFX(text)) {
      const known = presets.find((p) => p.name && f.name.toLowerCase().includes(p.name.toLowerCase())) ?? null;
      const p = known ?? guessPreset(text);
      setPreset(p);
      if (p.accountId) setAccId(p.accountId);
    } else setPreset(null);
  }

  const parsed: ParsedStatement | null = useMemo(() => !file ? null : ofx ? parseOFX(file.text) : preset ? rowsFromCSV(file.text, preset) : null, [file, ofx, preset]);
  const plan: PlannedRow[] = useMemo(() => (parsed && acc ? planRows(parsed.rows, acc, l.transactions) : []), [parsed, acc, l.transactions]);
  const counts = plan.reduce((m, r) => m.set(r.status, (m.get(r.status) ?? 0) + 1), new Map<RowStatus, number>());
  const chosen = plan.filter((r) => r.status === 'new' && !exclude.has(r.row.ref));
  const grid = useMemo(() => (file && !ofx && preset ? parseCSV(file.text, preset.delimiter).slice(0, preset.skip + 6) : []), [file, ofx, preset]);
  const head = preset && preset.hasHeader ? grid[preset.skip] ?? [] : grid[preset?.skip ?? 0]?.map((_, i) => `Column ${i + 1}`) ?? [];
  const cols = head.map((h, i) => ({ value: i, label: h || `Column ${i + 1}` }));
  const setP = (p: Partial<ImportPreset>) => preset && setPreset({ ...preset, ...p });
  const inflow = chosen.reduce((s, r) => s + Math.max(0, r.row.amount), 0), outflow = chosen.reduce((s, r) => s + Math.min(0, r.row.amount), 0);

  async function commit() {
    if (!acc || !parsed || !file) return;
    setBusy(true); setErr('');
    try {
      const now = Date.now();
      // Rows nothing recognises go to "Other" (made once if you don't have one), never to a random category.
      let categories = l.categories;
      if (!categories.some(isOtherSpending)) {
        const other = { id: newId(), name: 'Other', group: 'Living' as const, discretionary: false, sortOrder: 0, archived: false, createdAt: now, updatedAt: now };
        await saveCategory(other); categories = [...categories, other];
      }
      const txs = chosen.map((r) => rowToTx(r.row, { acc, categories, txs: l.transactions, rules, id: newId(), now }));
      const bal = parsed.balance ? { accountId: acc.id, date: parsed.balance.date, amount: acc.type === 'credit_card' ? -Math.abs(parsed.balance.amount) : parsed.balance.amount } : undefined;
      await commitStatement(file.name, txs, bal);
      setToast(`${txs.length} movement${txs.length === 1 ? '' : 's'} added to ${acc.name}. They wait in To review.`);
      setFile(null); setExclude(new Set());
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function savePreset() {
    if (!preset) return;
    const name = (preset.name || file?.name.replace(/\.[^.]+$/, '') || 'My bank').trim();
    const p = { ...preset, id: preset.id || newId(), name: name.trim(), accountId: accId || undefined };
    await setPresets([...presets.filter((x) => x.id !== p.id && x.name !== p.name), p]);
    setPreset(p); setToast(`Mapping “${p.name}” saved.`);
  }
  const batches = l.batches.filter((b) => b.kind === 'statement').sort((a, b) => b.importedAt - a.importedAt).slice(0, 8);

  return (
    <div className="fit">
      <PageHeader title="Import a statement" sub="CSV or OFX from your bank. What you already have is recognised, new rows go through your rules, and the whole import can be undone.">
        <Link className="btn btn-sm" to="/review-queue">← To review</Link>
      </PageHeader>
      <div className="scroll-box fill" tabIndex={0} aria-label="Import a statement">
        <div className="rq-page dq-page">
          {err && <Glass strong pad={14} role="alert" style={{ color: 'var(--expense)', fontWeight: 600 }}>{err}</Glass>}
          <Glass strong pad={16} className="rep-card">
            <div className="dq-recon-form">
              <div className="field"><span className="field-label">Statement file</span>
                <label className="btn dq-file"><FileUp size={15} /> {reading ? 'Reading the PDF…' : file ? file.name : pdf ? pdf.name : locked ? locked.name : 'Choose a .csv, .ofx, .qfx or .pdf file'}<input type="file" accept=".csv,.txt,.ofx,.qfx,.pdf,text/csv,application/pdf" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ''; }} /></label></div>
              <div className="field"><label className="field-label" htmlFor="is-acc">Into account</label>
                <select id="is-acc" className="input" value={accId} onChange={(e) => setAccId(e.target.value)}><option value="">Choose…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.currency})</option>)}</select></div>
              {!ofx && <div className="field"><label className="field-label" htmlFor="is-preset">Saved mapping</label>
                <select id="is-preset" className="input" value={preset?.id ?? ''} disabled={!file} onChange={(e) => { const p = presets.find((x) => x.id === e.target.value); if (p) { setPreset(p); if (p.accountId) setAccId(p.accountId); } else if (file) setPreset(guessPreset(file.text)); }}>
                  <option value="">Detect from the file</option>{presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
            </div>
            {!file && !pdf && <p className="small faint" style={{ margin: 0 }}>Your bank's “export movements” in CSV, Excel saved as CSV, or OFX/QFX all work, and so does your card statement as a PDF (BAC and the other Costa Rican banks). Nothing leaves this device.</p>}
            {locked && <form className="pdf-pass" onSubmit={(e) => { e.preventDefault(); void openPdf(locked.name, locked.data, password); }}>
              <div className="field"><label className="field-label" htmlFor="is-pass">{locked.msg} Its password</label><input id="is-pass" className="input" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
              <button className="btn" type="submit" disabled={!password || reading}>Open</button>
              <span className="small faint">Banks often use your ID number. It's only used to open the file here.</span>
            </form>}
          </Glass>

          {pdf && (acc ? <PdfImport key={`${pdf.name}|${acc.id}`} l={l} fileName={pdf.name} lines={pdf.lines} acc={acc} onError={setErr} onSaved={(msg, b) => { setToast(msg); setUndoId(b.id); setPdf(null); }} />
            : <Glass strong pad={16} className="rep-card"><Empty>Choose the card this statement belongs to.</Empty></Glass>)}

          {file && !ofx && preset && (
            <Glass strong pad={16} className="rep-card">
              <div className="rep-head dq-head"><h2 className="card-h">Columns <InfoTip text="Detected from the header row. Check the preview below: dates, descriptions and amounts should look right. Save the mapping and it's picked automatically next time." /></h2>
                <button className="btn btn-sm" onClick={() => void savePreset()}><Save size={14} /> Save mapping</button></div>
              <div className="dq-map">
                <div className="field"><label className="field-label" htmlFor="is-name">Mapping name <InfoTip text="Use part of the file name your bank gives (e.g. “movimientos” or “BAC”): next time a file with that in its name is picked, this mapping is used automatically." /></label><input id="is-name" className="input" value={preset.name} placeholder={file?.name.replace(/\.[^.]+$/, '')} onChange={(e) => setP({ name: e.target.value })} /></div>
                <div className="field"><span className="field-label">Separator</span><Segmented label="Separator" value={preset.delimiter} onChange={(v) => setP({ delimiter: v })} options={DELIMS} /></div>
                <div className="field"><label className="field-label" htmlFor="is-skip">Header is on row</label><input id="is-skip" className="input" type="number" min={1} max={30} value={preset.skip + 1} onChange={(e) => setP({ skip: Math.max(0, (Number(e.target.value) || 1) - 1) })} /></div>
                <div className="field"><label className="field-label" htmlFor="is-date">Date</label><select id="is-date" className="input" value={preset.dateCol} onChange={(e) => setP({ dateCol: +e.target.value })}>{cols.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
                <div className="field"><span className="field-label">Date order</span><Segmented label="Date order" value={preset.dateFormat} onChange={(v) => setP({ dateFormat: v })} options={[{ value: 'dmy', label: 'Day/Month' }, { value: 'mdy', label: 'Month/Day' }, { value: 'ymd', label: 'Year first' }]} /></div>
                <div className="field"><label className="field-label" htmlFor="is-desc">Description</label><select id="is-desc" className="input" value={preset.descCol} onChange={(e) => setP({ descCol: +e.target.value })}>{cols.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
                <div className="field"><span className="field-label">Amounts</span><Segmented label="Amounts" value={preset.amountMode} onChange={(v) => setP({ amountMode: v })} options={[{ value: 'single', label: 'One column' }, { value: 'split', label: 'Out / In columns' }]} /></div>
                {preset.amountMode === 'single' ? <>
                  <div className="field"><label className="field-label" htmlFor="is-amt">Amount</label><select id="is-amt" className="input" value={preset.amountCol} onChange={(e) => setP({ amountCol: +e.target.value })}>{cols.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
                  <div className="field"><span className="field-label">Money out is</span><Segmented label="Money out is" value={preset.outNegative ? 'neg' : 'pos'} onChange={(v) => setP({ outNegative: v === 'neg' })} options={[{ value: 'neg', label: 'Negative' }, { value: 'pos', label: 'Positive' }]} /></div>
                </> : <>
                  <div className="field"><label className="field-label" htmlFor="is-out">Money out</label><select id="is-out" className="input" value={preset.outCol} onChange={(e) => setP({ outCol: +e.target.value })}>{cols.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
                  <div className="field"><label className="field-label" htmlFor="is-in">Money in</label><select id="is-in" className="input" value={preset.inCol} onChange={(e) => setP({ inCol: +e.target.value })}>{cols.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
                </>}
                <div className="field"><span className="field-label">Decimals</span><Segmented label="Decimals" value={preset.decimal} onChange={(v) => setP({ decimal: v })} options={[{ value: '.', label: '1,234.50' }, { value: ',', label: '1.234,50' }]} /></div>
              </div>
              {parsed && parsed.errors.length > 0 && <p className="small" style={{ margin: 0, color: 'var(--expense)' }}>{parsed.errors.length} row{parsed.errors.length === 1 ? '' : 's'} couldn't be read (line {parsed.errors.slice(0, 4).map((e) => e.line).join(', ')}{parsed.errors.length > 4 ? '…' : ''}). Check the date order and decimals.</p>}
            </Glass>
          )}

          {file && parsed && (
            <Glass strong pad={16} className="rep-card">
              {!acc ? <Empty>Choose the account this statement belongs to.</Empty> : <>
                <div className="rq-stats">
                  <Stat label="New" value={chosen.length} tone="rgb(var(--win))" note={`${formatMoney(inflow, acc.currency, { decimals: 0 })} in · ${formatMoney(-outflow, acc.currency, { decimals: 0 })} out`} />
                  <Stat label="Already logged" value={counts.get('match') ?? 0} note="Typed in by you, within 3 days" />
                  <Stat label="Imported before" value={counts.get('same') ?? 0} note="Same line, same file" />
                  <Stat label="Left out" value={(counts.get('skip') ?? 0) + exclude.size} note={parsed.balance ? `Statement balance ${formatMoney(parsed.balance.amount, acc.currency, { decimals: 0 })}` : undefined} />
                </div>
                <div className="dq-list">
                  {plan.map((r) => (
                    <div key={r.row.ref} className={`dq-line ${r.status !== 'new' || exclude.has(r.row.ref) ? 'dim' : ''}`}>
                      {r.status === 'new' ? <input type="checkbox" aria-label={`Import ${r.row.description}`} checked={!exclude.has(r.row.ref)} onChange={(e) => { const s = new Set(exclude); if (e.target.checked) s.delete(r.row.ref); else s.add(r.row.ref); setExclude(s); }} /> : <span className="dq-box" />}
                      <span className="dq-date small faint">{dShort(r.row.date)}</span>
                      <span className="dq-main"><b className="dq-desc">{r.row.description || '—'}</b><span className="small faint dq-meta"><Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>{r.why ? ` ${r.why}` : ''}{r.existing && r.status === 'match' ? ` · “${r.existing.description}”` : ''}</span></span>
                      <span className="money dq-amt" style={{ color: r.row.amount > 0 ? 'var(--income)' : undefined }}>{r.row.amount > 0 ? '+' : '−'}{formatMoney(Math.abs(r.row.amount), acc.currency, { decimals: 0 })}</span>
                    </div>
                  ))}
                </div>
                <div className="dq-recon-act">
                  <button className="btn btn-primary" disabled={!chosen.length || busy} onClick={() => void commit()}><FileUp size={15} /> Import {chosen.length} new</button>
                  <span className="small faint">New rows get the category you usually use for them (or your rules'), and wait in <Link to="/review-queue">To review</Link>.</span>
                </div>
              </>}
            </Glass>
          )}

          <Glass strong pad={16} className="rep-card">
            <div className="rep-head"><h2 className="card-h">Past statement imports</h2></div>
            {!batches.length ? <Empty>Each statement you import shows here, with its own Undo.</Empty> : (
              <div className="dq-list">{batches.map((b) => (
                <div key={b.id} className={`dq-line ${b.status === 'undone' ? 'dim' : ''}`}>
                  <span className="dq-date small faint">{dShort(new Date(b.importedAt).toISOString().slice(0, 10))}</span>
                  <span className="dq-main"><b className="dq-desc">{b.fileName}</b><span className="small faint dq-meta">{b.counts.transactions ?? 0} movements{b.status === 'undone' ? ' · undone' : ''}</span></span>
                  {b.status === 'committed' && <span className="dq-ctl"><button className="btn btn-ghost btn-sm" onClick={() => void undoImport(b.id).then(() => setToast('Import undone.')).catch((e) => setErr(e instanceof UndoBlockedError ? e.message : String(e)))}><Undo2 size={14} /> Undo</button></span>}
                </div>
              ))}</div>
            )}
          </Glass>
        </div>
      </div>
      {toast && <Toast message={toast} action={undoId ? 'Undo' : undefined} onAction={() => void undoImport(undoId).then(() => setToast('Import undone.')).catch((e) => setErr(e instanceof UndoBlockedError ? e.message : String(e)))} onDone={() => { setToast(''); setUndoId(''); }} />}
    </div>
  );
}
