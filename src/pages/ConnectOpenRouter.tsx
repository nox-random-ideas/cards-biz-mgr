import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { finishOpenRouter, PROVIDERS, saveOwnAi, useOwnAi } from '../lib/ownAi';
import { useToast } from '../components/ui';

/** OpenRouter sends people back here after they approve; we swap the code for their key (in this browser only). */
export default function ConnectOpenRouter() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const own = useOwnAi();
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (!own.ready || started.current) return;
    started.current = true;
    const code = params.get('code');
    if (!code) { setError("OpenRouter didn't finish connecting. Try again from Settings."); return; }
    finishOpenRouter(code)
      .then((key) => saveOwnAi({ provider: 'openrouter', key, model: PROVIDERS.openrouter.defaultModel, on: true }))
      .then(() => { toast({ tone: 'good', text: 'OpenRouter connected 🔑 Your scans now use it.' }); nav('/settings#ai', { replace: true }); })
      .catch((e) => setError(e.message));
  }, [own.ready, params, nav, toast]);

  return (
    <div className="card mx-auto max-w-md text-center">
      {error ? (
        <>
          <p className="font-semibold">{error}</p>
          <Link className="btn-primary mt-3 h-11" to="/settings#ai">Back to Settings</Link>
        </>
      ) : <p className="flex items-center justify-center gap-2 font-semibold"><Loader2 className="h-5 w-5 animate-spin" /> Connecting OpenRouter…</p>}
    </div>
  );
}
