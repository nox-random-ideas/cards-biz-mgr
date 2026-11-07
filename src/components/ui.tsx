import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Minus, Plus, X } from 'lucide-react';
import { PERIODS, type PeriodKey } from '../lib/format';

// ---------------- Sheet (bottom sheet on phones, dialog on desktop) ----------------
export function Sheet({ open, onClose, title, children, footer }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Focus the main field for speed, but never steal focus from a field the user already picked.
    const raf = requestAnimationFrame(() => {
      if (panel.current && !panel.current.contains(document.activeElement)) {
        panel.current.querySelector<HTMLElement>('[data-autofocus]')?.focus();
      }
    });
    return () => { cancelAnimationFrame(raf); document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
      <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]" onClick={onClose} aria-hidden />
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="anim-up relative flex max-h-[94dvh] w-full max-w-lg flex-col rounded-t-[2rem] bg-white shadow-2xl dark:bg-slate-900 sm:rounded-[2rem]">
        <div className="flex items-center justify-between gap-2 px-5 pb-2 pt-4">
          <h2 id={titleId} className="text-xl font-extrabold tracking-tight">{title}</h2>
          <button type="button" onClick={onClose} className="btn-ghost h-11 w-11 rounded-full p-0" aria-label="Close">
            <X className="h-6 w-6" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-4">{children}</div>
        {footer && <div className="pb-safe border-t border-slate-100 px-5 pt-3 dark:border-slate-800">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------------- Toasts ----------------
type Toast = { id: number; text: string; tone: 'good' | 'bad' | 'info'; action?: { label: string; run: () => void } };
const ToastCtx = createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts([{ ...t, id }]); // one message at a time keeps the screen calm
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), t.action ? 6500 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      {createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-40 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-8" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`anim-pop pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl px-4 py-3 text-base font-semibold shadow-xl ${
              t.tone === 'good' ? 'bg-emerald-600 text-white' : t.tone === 'bad' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white dark:bg-slate-700'}`}>
              <span>{t.text}</span>
              {t.action && (
                <button className="rounded-xl bg-white/20 px-3 py-1.5 text-sm font-bold hover:bg-white/30"
                  onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>
              )}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </ToastCtx.Provider>
  );
}

// ---------------- Form bits ----------------
export function Field({ label, hint, children, htmlFor }: { label: string; hint?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="mb-4">
      <label className="label" htmlFor={htmlFor}>{label}</label>
      {children}
      {hint && <p className="muted mt-1 text-sm">{hint}</p>}
    </div>
  );
}

export function MoneyInput({ value, onChange, id, big, autoFocus, placeholder = '0.00', ariaLabel }: {
  value: string; onChange: (v: string) => void; id?: string; big?: boolean; autoFocus?: boolean; placeholder?: string; ariaLabel?: string;
}) {
  return (
    <div className="relative">
      <span className={`pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 font-bold text-slate-400 ${big ? 'text-2xl' : 'text-base'}`}>$</span>
      <input id={id} aria-label={ariaLabel} inputMode="decimal" autoComplete="off" placeholder={placeholder}
        {...(autoFocus ? { 'data-autofocus': true } : {})}
        className={`input pl-9 ${big ? 'h-16 text-3xl font-extrabold' : ''}`}
        value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function Stepper({ value, onChange, min = 0, max = 99999, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label?: string }) {
  return (
    <div className="inline-flex items-center gap-1 rounded-2xl bg-slate-100 p-1 dark:bg-slate-800" role="group" aria-label={label}>
      <button type="button" className="btn-ghost h-10 w-10 rounded-xl p-0" aria-label="Less" onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min}>
        <Minus className="h-5 w-5" />
      </button>
      <input aria-label={label} inputMode="numeric" className="h-10 w-14 rounded-xl bg-white text-center text-lg font-bold dark:bg-slate-900"
        value={String(value)} onChange={(e) => { const n = parseInt(e.target.value.replace(/\D/g, '') || '0', 10); onChange(Math.min(max, Math.max(min, n))); }} />
      <button type="button" className="btn-ghost h-10 w-10 rounded-xl p-0" aria-label="More" onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max}>
        <Plus className="h-5 w-5" />
      </button>
    </div>
  );
}

export function Chips<T extends string>({ options, value, onChange, label }: {
  options: { id: T; label: string; emoji?: string }[]; value: T; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id}
          className={`chip ${value === o.id ? 'chip-on' : 'chip-off'}`} onClick={() => onChange(o.id)}>
          {o.emoji && <span aria-hidden>{o.emoji}</span>}{o.label}
        </button>
      ))}
    </div>
  );
}

export function PeriodPicker({ value, onChange }: { value: PeriodKey; onChange: (p: PeriodKey) => void }) {
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {PERIODS.map((p) => (
        <button key={p.key} type="button" aria-pressed={value === p.key} onClick={() => onChange(p.key)}
          className={`chip shrink-0 ${value === p.key ? 'chip-on' : 'chip-off'}`}>{p.label}</button>
      ))}
    </div>
  );
}

export function More({ label = 'More details', children, defaultOpen = false }: { label?: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="mb-4">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
        className="text-sm font-bold text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">
        {open ? '▾' : '▸'} {label}
      </button>
      {open && <div className="anim-pop mt-3">{children}</div>}
    </div>
  );
}

export function Empty({ emoji, title, text, action }: { emoji: string; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <div className="mb-3 text-5xl" aria-hidden>{emoji}</div>
      <p className="text-lg font-bold">{title}</p>
      {text && <p className="muted mt-1 max-w-xs">{text}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorBox({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="card my-4 flex items-center justify-between gap-3 bg-rose-50 text-rose-800 dark:bg-rose-950 dark:text-rose-200">
      <span className="font-semibold">😕 {text}</span>
      {onRetry && <button className="btn-soft h-10" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Loading() {
  return (
    <div className="space-y-3 py-2" aria-busy="true" aria-label="Loading">
      {[0, 1, 2].map((i) => <div key={i} className="h-20 animate-pulse rounded-3xl bg-white/70 dark:bg-slate-800/60" />)}
    </div>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl font-black tracking-tight">{title}</h1>
        {subtitle && <p className="muted mt-0.5">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}

export function Stat({ label, value, tone, sub }: { label: string; value: string; tone?: 'pos' | 'neg' | 'none'; sub?: string }) {
  return (
    <div className="card">
      <div className="muted text-sm font-semibold">{label}</div>
      <div className={`mt-1 text-2xl font-black tracking-tight ${tone === 'pos' ? 'pos' : tone === 'neg' ? 'neg' : ''}`}>{value}</div>
      {sub && <div className="muted mt-0.5 text-xs">{sub}</div>}
    </div>
  );
}

/** Two-tap delete: first tap arms, second tap deletes. No scary popups. */
export function DeleteButton({ onDelete, label = 'Delete' }: { onDelete: () => void; label?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3000); return () => clearTimeout(t); }, [armed]);
  return (
    <button type="button" className={armed ? 'btn bg-rose-600 text-white' : 'btn-danger'} onClick={() => (armed ? onDelete() : setArmed(true))}>
      {armed ? 'Tap again to delete' : label}
    </button>
  );
}
