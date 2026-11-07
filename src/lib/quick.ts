export const QUICK_ACTIONS = [
  { k: 'sale', emoji: '💰', title: 'I sold something', sub: 'Log a sale', cls: 'bg-emerald-500 text-white' },
  { k: 'buy', emoji: '🛍️', title: 'I bought cards', sub: 'Add to your shelf', cls: 'bg-sky-500 text-white' },
  { k: 'expense', emoji: '💸', title: 'I spent money', sub: 'Supplies, shipping…', cls: 'bg-amber-400 text-slate-900' },
  { k: 'item', emoji: '🃏', title: 'Add a card', sub: 'Already own it', cls: 'bg-brand-600 text-white' },
] as const;
