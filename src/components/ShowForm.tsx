import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, dataChanged } from '../lib/api';
import { useApp } from '../lib/app';
import { todayStr } from '../lib/format';
import type { Show } from '../lib/types';
import { DeleteButton, Field, Sheet, useToast } from './ui';

export function ShowForm({ open, onClose, edit }: { open: boolean; onClose: () => void; edit?: Show }) {
  const toast = useToast();
  const nav = useNavigate();
  const { settings } = useApp();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayStr());
  const [time, setTime] = useState('19:00');
  const [platform, setPlatform] = useState('whatnot');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError(''); setSaving(false);
    setTitle(edit?.title ?? ''); setDate(edit?.date ?? todayStr()); setTime(edit?.time ?? '19:00'); setPlatform(edit?.platform ?? 'whatnot');
  }, [open, edit]);

  async function save() {
    setError('');
    if (!title.trim()) return setError('Give your show a name.');
    setSaving(true);
    try {
      if (edit) {
        await api.put(`/api/shows/${edit.id}`, { ...edit, title, date, time, platform });
        dataChanged(); onClose(); toast({ tone: 'good', text: 'Show updated ✅' });
      } else {
        const s = await api.post<Show>('/api/shows', { title, date, time, platform });
        dataChanged(); onClose(); toast({ tone: 'good', text: 'Show planned 📅' });
        nav(`/shows/${s.id}`);
      }
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }
  async function remove() {
    if (!edit) return;
    try { await api.del(`/api/shows/${edit.id}`); dataChanged(); onClose(); toast({ tone: 'info', text: 'Show deleted. Its sales are still saved.' }); nav('/grow'); } catch (e: any) { setError(e.message); }
  }

  return (
    <Sheet open={open} onClose={onClose} title={edit ? 'Edit show' : 'Plan a show 📅'}
      footer={<div className="flex gap-2 pb-1">{edit && <DeleteButton onDelete={remove} />}<button className="btn-primary flex-1 text-lg" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save show'}</button></div>}>
      <Field label="Show name" htmlFor="show-title"><input id="show-title" data-autofocus className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Friday Night Rips ⚡" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Day" htmlFor="show-date"><input id="show-date" type="date" className="input" value={date} onChange={(e) => setDate(e.target.value || todayStr())} /></Field>
        <Field label="Time" htmlFor="show-time"><input id="show-time" type="time" className="input" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
      </div>
      <Field label="Where?">
        <div className="flex flex-wrap gap-2">
          {settings.platforms.map((p) => (
            <button key={p.id} type="button" aria-pressed={platform === p.id} className={`chip ${platform === p.id ? 'chip-on' : 'chip-off'}`} onClick={() => setPlatform(p.id)}>{p.name}</button>
          ))}
        </div>
      </Field>
      {!edit && <p className="muted text-sm">You'll get a ready-made checklist so nothing gets forgotten.</p>}
      {error && <p role="alert" className="my-2 rounded-2xl bg-rose-50 p-3 font-semibold text-rose-700 dark:bg-rose-950 dark:text-rose-300">{error}</p>}
    </Sheet>
  );
}
