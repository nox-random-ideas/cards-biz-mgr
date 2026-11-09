import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'cardshop' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your internet and try again.", 0);
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth') && url !== '/api/me') {
      window.dispatchEvent(new Event('cardshop:signed-out'));
    }
    if (['NEEDS_PROFILE', 'NEEDS_CONSENT', 'NO_SHOP', 'WAITING_GUARDIAN', 'UNDER_13'].includes(data?.code)) {
      window.dispatchEvent(new Event('cardshop:refresh-me'));
    }
    throw new ApiError(data?.error || `Something went wrong (${res.status})`, res.status);
  }
  return data as T;
}

export const api = {
  get: <T,>(url: string) => request<T>('GET', url),
  post: <T,>(url: string, body?: unknown) => request<T>('POST', url, body ?? {}),
  put: <T,>(url: string, body: unknown) => request<T>('PUT', url, body),
  del: <T,>(url: string, body?: unknown) => request<T>('DELETE', url, body),
};

// Every successful save bumps this so all screens refresh their data.
let version = 0;
const listeners = new Set<() => void>();
export function dataChanged() {
  version++;
  listeners.forEach((l) => l());
}

export function useData<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(version);
  const reqId = useRef(0);

  useEffect(() => {
    const l = () => setTick(version);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  const load = useCallback(() => {
    if (!url) return;
    const my = ++reqId.current;
    setLoading(true);
    api.get<T>(url)
      .then((d) => { if (my === reqId.current) { setData(d); setError(null); } })
      .catch((e) => { if (my === reqId.current) setError(e.message); })
      .finally(() => { if (my === reqId.current) setLoading(false); });
  }, [url]);

  useEffect(() => { load(); }, [load, tick]);
  return { data, error, loading, reload: load };
}
