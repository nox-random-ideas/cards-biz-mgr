export const QUICK_ACTIONS = [
  { k: 'sale', emoji: '💰', title: 'I sold something', sub: 'Log a sale', cls: 'bg-emerald-500 text-white' },
  { k: 'buy', emoji: '🛍️', title: 'I bought cards', sub: 'Snap them, cost is split for you', cls: 'bg-sky-500 text-white' },
  { k: 'expense', emoji: '💸', title: 'I spent money', sub: 'Supplies, shipping…', cls: 'bg-amber-400 text-slate-900' },
  { k: 'scan', emoji: '📷', title: 'Scan cards', sub: 'AI adds them for you', cls: 'bg-gradient-to-br from-brand-600 to-fuchsia-500 text-white' },
] as const;
