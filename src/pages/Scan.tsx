import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Camera, ImagePlus, Loader2, Search, Trash2 } from 'lucide-react';
import { api, dataChanged, useData } from '../lib/api';
import { money, parseMoney, todayStr } from '../lib/format';
import { uploadPhoto } from '../lib/photo';
import { CONDITIONS, type AiStatus, type CatalogCard, type IdentifyResult, type Lot } from '../lib/types';
import { MoneyInput, PageHeader, Stepper, useToast } from '../components/ui';
import { CardThumb, CatalogSearch } from '../components/cards';

type Row = {
  key: string; photo: string | null; aiName: string; matches: CatalogCard[]; pick: CatalogCard | null;
  name: string; set_name: string; card_number: string; qty: number; condition: string; kind: string; include: boolean; searching: boolean; confidence?: string; note?: string;
};
let n = 0;
const rowFrom = (photo: string | null, c: IdentifyResult['cards'][number] | null, pick?: CatalogCard): Row => {
  const best = pick ?? c?.matches[0] ?? null;
  const graded = c?.ai.is_graded && c.ai.grading_company;
  return {
    key: `r${++n}`, photo, aiName: c?.ai.name ?? '', matches: c?.matches ?? (pick ? [pick] : []), pick: best,
    name: best?.name ?? c?.ai.name ?? '', set_name: best?.setName ?? c?.ai.set_name ?? '',
    card_number: best ? (best.setTotal ? `${best.number}/${best.setTotal}` : best.number) : c?.ai.card_number ?? '',
    qty: 1, condition: graded ? `${c!.ai.grading_company} ${c!.ai.grade}`.trim() : CONDITIONS.includes(c?.ai.condition_guess ?? '') ? c!.ai.condition_guess : 'NM',
    kind: graded ? 'graded' : c?.ai.category === 'sealed' ? 'sealed' : 'single', include: true, searching: false,
    confidence: c?.ai.confidence, note: c?.ai.notes,
  };
};

export default function Scan() {
  const toast = useToast();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const status = useData<AiStatus>('/api/ai/status');
  const lots = useData<Lot[]>('/api/lots');
  const [lotId, setLotId] = useState<number | null>(params.get('lot') ? Number(params.get('lot')) : null);
  const [rows, setRows] = useState<Row[]>([]);
  const [working, setWorking] = useState(0);
  const [spent, setSpent] = useState(0);
  const [saving, setSaving] = useState(false);
  const [newLot, setNewLot] = useState<{ name: string; cost: string } | null>(null);
  const [manual, setManual] = useState(false);
  const cam = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const aiReady = status.data?.configured;

  useEffect(() => { if (status.data && !status.data.configured) setManual(true); }, [status.data]);

  async function handleFiles(files: FileList | null) {
    if (!files?.length) return;
    for (const file of Array.from(files).slice(0, 10)) {
      setWorking((w) => w + 1);
      try {
        const photo = await uploadPhoto(file);
        if (!aiReady) { setRows((r) => [...r, rowFrom(photo, null)]); continue; }
        const res = await api.post<IdentifyResult>('/api/ai/identify', { photo });
        setSpent((s) => s + res.costCents);
        if (!res.cards.length) toast({ tone: 'info', text: "Couldn't spot a card in one photo. Try closer and brighter." });
        setRows((r) => [...r, ...res.cards.map((c) => rowFrom(photo, c))]);
      } catch (e: any) {
        toast({ tone: 'bad', text: e.message });
      } finally { setWorking((w) => w - 1); }
    }
  }

  const update = (key: string, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const choose = (key: string, c: CatalogCard) => update(key, {
    pick: c, name: c.name, set_name: c.setName, card_number: c.setTotal ? `${c.number}/${c.setTotal}` : c.number, searching: false,
    matches: (rows.find((r) => r.key === key)?.matches || []).some((m) => m.id === c.id) ? rows.find((r) => r.key === key)!.matches : [c, ...(rows.find((r) => r.key === key)?.matches || [])].slice(0, 5),
  });

  const chosen = rows.filter((r) => r.include && r.name.trim());
  const units = chosen.reduce((a, r) => a + r.qty, 0);
  const value = chosen.reduce((a, r) => a + r.qty * (r.pick?.marketCents ?? 0), 0);
  const lot = useMemo(() => (lots.data || []).find((l) => l.id === lotId) || null, [lots.data, lotId]);

  async function createLot() {
    if (!newLot) return;
    const cost = parseMoney(newLot.cost);
    if (!newLot.name.trim()) { toast({ tone: 'bad', text: 'Give the lot a name.' }); return; }
    if (cost === null) { toast({ tone: 'bad', text: 'How much did you pay for the whole lot?' }); return; }
    try {
      const l = await api.post<Lot>('/api/lots', { name: newLot.name.trim(), date: todayStr(), total_cost_cents: cost, method: 'value' });
      dataChanged(); setLotId(l.id); setNewLot(null);
      toast({ tone: 'good', text: `Lot "${l.name}" ready. Scan its cards!` });
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); }
  }

  async function addAll() {
    if (!chosen.length) return;
    setSaving(true);
    try {
      const items = chosen.map((r) => ({
        name: r.name.trim(), set_name: r.set_name, card_number: r.card_number, qty: r.qty, condition: r.condition || 'NM', kind: r.kind,
        catalog_id: r.pick?.id ?? '', rarity: r.pick?.rarity ?? '', image_url: r.pick?.image ?? '', market_cents: r.pick?.marketCents ?? null,
        price_cents: r.pick?.marketCents ?? 0, photos: r.photo ? [r.photo] : [], notes: r.note ?? '',
      }));
      const res = await api.post<{ added: number }>('/api/items/bulk', { items, lot_id: lotId });
      dataChanged();
      toast({ tone: 'good', text: `Added ${res.added} card${res.added === 1 ? '' : 's'} to your shelf 🎉` });
      setRows((rs) => rs.filter((r) => !chosen.includes(r)));
      if (lotId) nav(`/lots/${lotId}`);
    } catch (e: any) { toast({ tone: 'bad', text: e.message }); } finally { setSaving(false); }
  }

  return (
    <div className="pb-24">
      <PageHeader title="Scan cards 📷" subtitle="Snap one card or a whole binder page. AI fills in the rest." />

      {status.data && !aiReady && (
        <div className="card mb-4 bg-amber-50 text-amber-950 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-100">
          <b>AI scanning isn't turned on yet.</b> A parent can add an Anthropic API key in <Link className="underline" to="/settings">Settings → AI</Link>. Until then, photos are saved and you can search for each card.
        </div>
      )}

      {/* Lot */}
      <div className="card mb-4">
        <div className="label">Are these from a bulk lot you bought?</div>
        <div className="flex flex-wrap gap-2">
          <select className="input h-11 flex-1" aria-label="Lot" value={lotId ?? ''} onChange={(e) => setLotId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">No, just cards</option>
            {(lots.data || []).map((l) => <option key={l.id} value={l.id}>{l.name} ({money(l.total_cost_cents)})</option>)}
          </select>
          <button className="btn-soft h-11" onClick={() => setNewLot(newLot ? null : { name: '', cost: '' })}>+ New lot</button>
        </div>
        {newLot && (
          <div className="anim-pop mt-3 grid gap-2 sm:grid-cols-[1fr_10rem_auto]">
            <input className="input h-11" placeholder="Lot name, e.g. Garage sale binder" value={newLot.name} onChange={(e) => setNewLot({ ...newLot, name: e.target.value })} aria-label="Lot name" />
            <MoneyInput value={newLot.cost} onChange={(v) => setNewLot({ ...newLot, cost: v })} placeholder="I paid" ariaLabel="Lot price" />
            <button className="btn-primary h-11" onClick={createLot}>Create</button>
          </div>
        )}
        {lot && <p className="muted mt-2 text-sm">The {money(lot.total_cost_cents)} you paid gets split across these cards by how much each is worth. Pricey cards carry more of the cost.</p>}
      </div>

      {/* Capture */}
      <div className="mb-4 grid grid-cols-2 gap-3">
        <button className="flex h-28 flex-col items-center justify-center gap-1 rounded-3xl bg-gradient-to-br from-brand-600 to-fuchsia-500 text-lg font-black text-white shadow-lg active:scale-95" onClick={() => cam.current?.click()}>
          <Camera className="h-8 w-8" /> Take photo
        </button>
        <button className="flex h-28 flex-col items-center justify-center gap-1 rounded-3xl bg-white text-lg font-black shadow ring-1 ring-slate-200 active:scale-95 dark:bg-slate-900 dark:ring-slate-700" onClick={() => pick.current?.click()}>
          <ImagePlus className="h-8 w-8 text-brand-600" /> Choose photos
        </button>
      </div>
      <input ref={cam} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }} />
      <input ref={pick} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }} />
      <p className="muted mb-4 text-center text-sm">
        💡 Tips: good light, cards flat, fronts facing up. Up to ~20 cards per photo.
        {aiReady && <> · AI used this session: <b>{spent < 1 && spent > 0 ? '<1¢' : `${spent.toFixed(1)}¢`}</b></>}
      </p>
      <div className="mb-4 text-center">
        <button className="btn-ghost h-10 text-sm" onClick={() => setManual((m) => !m)}><Search className="h-4 w-4" /> {manual ? 'Hide search' : 'No photo? Search & add instead'}</button>
      </div>
      {manual && (
        <div className="card mb-4"><CatalogSearch autoFocus={false} pickLabel="Add" onPick={(c) => { setRows((r) => [...r, rowFrom(null, null, c)]); toast({ tone: 'good', text: `${c.name} added to the list below` }); }} /></div>
      )}

      {working > 0 && (
        <div className="card mb-3 flex items-center gap-3"><Loader2 className="h-6 w-6 animate-spin text-brand-600" /><span className="font-semibold">{aiReady ? 'Reading your cards…' : 'Saving photo…'} ({working} left)</span></div>
      )}

      {rows.length > 0 && (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.key} className={`card p-3 ${r.include ? '' : 'opacity-50'}`}>
              <div className="flex gap-3">
                <div className="flex flex-col gap-1">
                  <CardThumb src={r.pick?.imageSmall} className="h-28 w-20" />
                  {r.photo && <img src={r.photo} alt="Your photo" className="h-10 w-20 rounded-md object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <input className="input h-10 font-bold" value={r.name} onChange={(e) => update(r.key, { name: e.target.value })} aria-label="Card name" placeholder="Card name" />
                  <div className="muted mt-1 truncate text-xs">{[r.set_name, r.card_number, r.pick?.rarity].filter(Boolean).join(' · ') || 'Not matched to the card database'}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-black text-emerald-600 dark:text-emerald-400">{r.pick?.marketCents != null ? money(r.pick.marketCents) : 'no price'}</span>
                    {r.confidence === 'low' && <span className="rounded-full bg-amber-100 px-2 text-xs font-bold text-amber-800">AI not sure, double-check</span>}
                    {r.note && <span className="muted text-xs">📝 {r.note}</span>}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Stepper value={r.qty} min={1} onChange={(q) => update(r.key, { qty: q })} label="How many" />
                    <select aria-label="Condition" className="h-11 rounded-xl bg-slate-100 px-2 text-sm font-semibold dark:bg-slate-800" value={CONDITIONS.includes(r.condition) ? r.condition : r.condition}
                      onChange={(e) => update(r.key, { condition: e.target.value })}>
                      {(CONDITIONS.includes(r.condition) ? CONDITIONS : [r.condition, ...CONDITIONS]).map((c) => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <input type="checkbox" className="h-6 w-6 accent-brand-600" checked={r.include} onChange={(e) => update(r.key, { include: e.target.checked })} aria-label={`Include ${r.name}`} />
                  <button className="btn-ghost h-9 w-9 p-0" aria-label={`Remove ${r.name}`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
              {r.matches.length > 1 && (
                <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                  {r.matches.map((m) => (
                    <button key={m.id} onClick={() => choose(r.key, m)} aria-pressed={r.pick?.id === m.id}
                      className={`flex w-20 shrink-0 flex-col items-center rounded-xl p-1 text-center ring-2 ${r.pick?.id === m.id ? 'ring-brand-500' : 'ring-transparent'}`}>
                      <CardThumb src={m.imageSmall} className="h-20 w-14" />
                      <span className="line-clamp-1 text-[10px] font-semibold">{m.setName}</span>
                      <span className="text-[10px] font-bold text-emerald-600">{m.marketCents != null ? money(m.marketCents) : '—'}</span>
                    </button>
                  ))}
                </div>
              )}
              <button className="mt-1 text-xs font-bold text-brand-700 underline dark:text-brand-300" onClick={() => update(r.key, { searching: !r.searching })}>{r.searching ? 'Close search' : 'Wrong card? Search for it'}</button>
              {r.searching && <div className="mt-2"><CatalogSearch initial={r.aiName || r.name} pickLabel="Use" onPick={(c) => choose(r.key, c)} /></div>}
            </li>
          ))}
        </ul>
      )}

      {chosen.length > 0 && (
        <div className="fixed inset-x-0 bottom-[4.6rem] z-30 px-4 md:bottom-4 md:left-60">
          <div className="mx-auto flex max-w-2xl items-center gap-3 rounded-3xl bg-slate-900 p-3 pl-5 text-white shadow-2xl">
            <div className="min-w-0 flex-1 text-sm"><b>{units} card{units === 1 ? '' : 's'}</b> · worth ~{money(value)}{lot ? ` · into "${lot.name}"` : ''}</div>
            <button className="btn-green h-12" onClick={addAll} disabled={saving}>{saving ? 'Adding…' : 'Add to shelf'}</button>
          </div>
        </div>
      )}
    </div>
  );
}
