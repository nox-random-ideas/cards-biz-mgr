import { useEffect, useMemo, useState } from 'react';
import Papa from 'papaparse';
import { api, dataChanged } from '../lib/api';
import { useApp } from '../lib/app';
import { money, parseMoney, todayStr } from '../lib/format';
import { Field, Sheet, useToast } from './ui';

type Kind = 'sales' | 'items';
type FieldDef = { key: string; label: string; required?: boolean; guess: RegExp[] };

const SALE_FIELDS: FieldDef[] = [
  { key: 'date', label: 'Date', required: true, guess: [/^(order )?date$/i, /created/i, /sold.*(at|date)/i, /date/i, /time/i] },
  { key: 'title', label: 'What sold', guess: [/product.*name/i, /listing.*title/i, /^title$/i, /item.*name/i, /^item$/i, /product/i, /name/i, /description/i] },
  { key: 'price', label: 'Sale price', required: true, guess: [/sold.*price/i, /sale.*price/i, /^price$/i, /item.*price/i, /subtotal/i, /amount/i, /price/i] },
  { key: 'shipIn', label: 'Shipping buyer paid', guess: [/shipping.*(price|charged|paid by buyer)/i, /^shipping$/i] },
  { key: 'fees', label: 'Fees', guess: [/commission/i, /^fees?$/i, /total.*fee/i, /seller.*fee/i] },
  { key: 'fees2', label: 'More fees (added)', guess: [/processing/i, /payment.*fee/i] },
  { key: 'shipOut', label: 'Shipping I paid', guess: [/label/i, /shipping.*cost/i, /postage/i] },
  { key: 'buyer', label: 'Buyer', guess: [/buyer/i, /customer/i, /username/i] },
  { key: 'extId', label: 'Order ID (stops duplicates)', guess: [/order.*(id|number|#)/i, /^id$/i, /transaction/i] },
  { key: 'cost', label: 'What it cost me', guess: [/^cost$/i, /my cost/i, /cogs/i] },
];
const ITEM_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Card name', required: true, guess: [/^name$/i, /card.*name/i, /product.*name/i, /title/i, /name/i, /card/i] },
  { key: 'set', label: 'Set', guess: [/set/i, /expansion/i, /series/i] },
  { key: 'number', label: 'Card #', guess: [/number/i, /^no\.?$/i, /^#$/] },
  { key: 'qty', label: 'Quantity', guess: [/qty/i, /quantity/i, /count/i, /stock/i] },
  { key: 'cost', label: 'I paid (each)', guess: [/cost/i, /paid/i, /purchase/i] },
  { key: 'price', label: 'Sell for (each)', guess: [/price/i, /value/i, /market/i, /ask/i] },
  { key: 'condition', label: 'Condition / grade', guess: [/condition/i, /grade/i] },
  { key: 'location', label: 'Where stored', guess: [/location/i, /box/i, /binder/i] },
  { key: 'notes', label: 'Notes', guess: [/note/i, /comment/i] },
];

export function parseDateLoose(v: string): string | null {
  const s = String(v || '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/); // US style M/D/Y
  if (m) {
    const y = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : todayStr(d);
}

function guessMap(headers: string[], fields: FieldDef[]) {
  const used = new Set<string>();
  const map: Record<string, string> = {};
  for (const f of fields) {
    for (const re of f.guess) {
      const h = headers.find((x) => !used.has(x) && re.test(x));
      if (h) { map[f.key] = h; used.add(h); break; }
    }
  }
  return map;
}

export function ImportDialog({ kind, open, onClose }: { kind: Kind; open: boolean; onClose: () => void }) {
  const { settings } = useApp();
  const toast = useToast();
  const fields = kind === 'sales' ? SALE_FIELDS : ITEM_FIELDS;
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [map, setMap] = useState<Record<string, string>>({});
  const [platform, setPlatform] = useState('whatnot');
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setRows([]); setHeaders([]); setMap({}); setFileName(''); setError(''); setBusy(false); } }, [open]);

  function onFile(f: File | undefined) {
    if (!f) return;
    setError(''); setFileName(f.name);
    Papa.parse<Record<string, string>>(f, {
      header: true, skipEmptyLines: 'greedy',
      complete: (res) => {
        const hs = (res.meta.fields || []).filter(Boolean);
        if (!hs.length || !res.data.length) { setError("That file looks empty. Is it a .csv file?"); return; }
        setHeaders(hs); setRows(res.data); setMap(guessMap(hs, fields));
      },
      error: () => setError("Couldn't read that file. Save it as CSV and try again."),
    });
  }

  const converted = useMemo(() => {
    const out: any[] = []; const problems: string[] = [];
    const get = (r: Record<string, string>, k: string) => (map[k] ? String(r[map[k]] ?? '').trim() : '');
    const cents = (r: Record<string, string>, k: string) => Math.abs(parseMoney(get(r, k)) ?? 0);
    rows.forEach((r, i) => {
      if (kind === 'sales') {
        const date = parseDateLoose(get(r, 'date'));
        const price = parseMoney(get(r, 'price'));
        if (!date || price === null) { if (Object.values(r).some((v) => String(v).trim())) problems.push(`Row ${i + 2}`); return; }
        out.push({
          date, platform, title: get(r, 'title'), buyer: get(r, 'buyer'), price_cents: Math.abs(price),
          shipping_charged_cents: cents(r, 'shipIn'), fees_cents: cents(r, 'fees') + cents(r, 'fees2'),
          shipping_cost_cents: cents(r, 'shipOut'), cost_cents: cents(r, 'cost'), external_id: get(r, 'extId'),
        });
      } else {
        const name = get(r, 'name');
        if (!name) { if (Object.values(r).some((v) => String(v).trim())) problems.push(`Row ${i + 2}`); return; }
        const qty = parseInt(get(r, 'qty').replace(/\D/g, ''), 10);
        out.push({
          name: name.slice(0, 200), set_name: get(r, 'set').slice(0, 120), card_number: get(r, 'number').slice(0, 40),
          qty: Number.isFinite(qty) ? qty : 1, cost_cents: cents(r, 'cost'), price_cents: cents(r, 'price'),
          condition: (get(r, 'condition') || 'NM').slice(0, 40), location: get(r, 'location').slice(0, 120), notes: get(r, 'notes').slice(0, 2000),
          kind: /psa|cgc|bgs|sgc/i.test(get(r, 'condition')) ? 'graded' : 'single',
        });
      }
    });
    return { out, problems };
  }, [rows, map, kind, platform]);

  const missing = fields.filter((f) => f.required && !map[f.key]);

  async function doImport() {
    setError('');
    if (missing.length) return setError(`Pick a column for: ${missing.map((m) => m.label).join(', ')}`);
    if (!converted.out.length) return setError('No usable rows found. Check the columns below.');
    setBusy(true);
    try {
      const r = await api.post<{ imported: number; skipped?: number }>(`/api/${kind}/import`, { rows: converted.out });
      dataChanged(); onClose();
      toast({ tone: 'good', text: `Imported ${r.imported}${r.skipped ? ` (skipped ${r.skipped} already there)` : ''} ✅` });
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  const total = kind === 'sales' ? converted.out.reduce((a, r) => a + r.price_cents, 0) : converted.out.reduce((a, r) => a + r.qty, 0);

  return (
    <Sheet open={open} onClose={onClose} title={kind === 'sales' ? 'Import sales' : 'Import cards'}
      footer={rows.length ? <button className="btn-primary mb-1 w-full text-lg" onClick={doImport} disabled={busy}>{busy ? 'Importing…' : `Import ${converted.out.length} rows`}</button> : undefined}>
      {!rows.length && (
        <>
          <p className="mb-4">
            {kind === 'sales'
              ? <>Got a sales report from <b>Whatnot</b> (or eBay)? Download it as a <b>CSV</b> file and drop it here. We'll match the columns for you.</>
              : <>Have your cards in a spreadsheet (Excel, Google Sheets, Collectr…)? Save it as <b>CSV</b> and drop it here.</>}
          </p>
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-3xl border-2 border-dashed border-brand-300 bg-brand-50 p-8 text-center dark:border-brand-700 dark:bg-brand-950/30">
            <span className="text-4xl" aria-hidden>📄</span>
            <span className="font-bold">Choose a CSV file</span>
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
        </>
      )}
      {rows.length > 0 && (
        <>
          <p className="muted mb-3 text-sm">📄 {fileName} · {rows.length} rows</p>
          {kind === 'sales' && (
            <Field label="These sales were on">
              <div className="flex flex-wrap gap-2">
                {settings.platforms.map((p) => <button key={p.id} type="button" aria-pressed={platform === p.id} className={`chip ${platform === p.id ? 'chip-on' : 'chip-off'}`} onClick={() => setPlatform(p.id)}>{p.name}</button>)}
              </div>
            </Field>
          )}
          <div className="label">Match the columns</div>
          <div className="mb-4 space-y-2">
            {fields.map((f) => (
              <div key={f.key} className="flex items-center gap-2">
                <span className="w-40 shrink-0 text-sm font-semibold">{f.label}{f.required && <span className="text-rose-600"> *</span>}</span>
                <select aria-label={f.label} className="input h-11 flex-1 text-sm" value={map[f.key] || ''} onChange={(e) => setMap((m) => ({ ...m, [f.key]: e.target.value }))}>
                  <option value="">— skip —</option>
                  {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </div>
            ))}
          </div>
          <div className="rounded-2xl bg-emerald-50 p-3 text-sm dark:bg-emerald-950/40">
            <b>{converted.out.length}</b> rows ready{kind === 'sales' ? ` · ${money(total)} in sales` : ` · ${total} cards`}.
            {converted.problems.length > 0 && <span className="text-amber-700 dark:text-amber-300"> {converted.problems.length} rows will be skipped (missing {kind === 'sales' ? 'date or price' : 'name'}).</span>}
          </div>
          {converted.out[0] && (
            <div className="mt-3 overflow-x-auto rounded-2xl ring-1 ring-slate-200 dark:ring-slate-700">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800"><tr>{(kind === 'sales' ? ['Date', 'What', 'Price', 'Fees'] : ['Name', 'Set', 'Qty', 'Price']).map((h) => <th key={h} className="px-3 py-2">{h}</th>)}</tr></thead>
                <tbody>
                  {converted.out.slice(0, 5).map((r, i) => (
                    <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                      {kind === 'sales'
                        ? <><td className="px-3 py-2">{r.date}</td><td className="max-w-[10rem] truncate px-3 py-2">{r.title}</td><td className="px-3 py-2">{money(r.price_cents)}</td><td className="px-3 py-2">{money(r.fees_cents)}</td></>
                        : <><td className="max-w-[10rem] truncate px-3 py-2">{r.name}</td><td className="px-3 py-2">{r.set_name}</td><td className="px-3 py-2">{r.qty}</td><td className="px-3 py-2">{money(r.price_cents)}</td></>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {kind === 'sales' && <p className="muted mt-3 text-xs">Imported sales don't change your card counts. If you also track those cards here, update their quantity after importing.</p>}
        </>
      )}
      {error && <p role="alert" className="mt-3 rounded-2xl bg-rose-50 p-3 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    </Sheet>
  );
}
