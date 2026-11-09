import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera as CameraIcon, X } from 'lucide-react';

export const cameraSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/**
 * Live camera inside the page: aim, tap the shutter, keep going.
 * Each shot is handed to onCapture right away (processing happens in the background).
 */
export function LiveCamera({ onCapture, busyCount = 0 }: { onCapture: (file: File) => void; busyCount?: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [on, setOn] = useState(false);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState(false);
  const [shots, setShots] = useState(0);
  const starting = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setOn(false);
  }, []);
  useEffect(() => stop, [stop]);

  async function start() {
    if (starting.current || stream.current) return;
    starting.current = true;
    setError('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
      // Left the page while the permission prompt was open: turn the camera straight off.
      if (!mounted.current || stream.current) { s.getTracks().forEach((t) => t.stop()); return; }
      stream.current = s;
      setOn(true);
      requestAnimationFrame(() => { if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}); } });
    } catch (e: any) {
      if (mounted.current) setError(e?.name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in your browser settings, or use "Choose photos".' : "Couldn't open the camera. Use \"Choose photos\" instead.");
    } finally { starting.current = false; }
  }

  function shoot() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')?.drawImage(v, 0, 0);
    c.toBlob((blob) => {
      if (!blob) return;
      onCapture(new File([blob], `scan-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      setShots((n) => n + 1);
      setFlash(true); setTimeout(() => setFlash(false), 120);
      navigator.vibrate?.(30);
    }, 'image/jpeg', 0.9);
  }

  if (!on) {
    return (
      <div>
        <button type="button" onClick={start} className="flex h-28 w-full flex-col items-center justify-center gap-1 rounded-3xl bg-gradient-to-br from-brand-600 to-fuchsia-500 text-lg font-black text-white shadow-lg active:scale-95">
          <CameraIcon className="h-8 w-8" /> Open camera
        </button>
        {error && <p role="alert" className="mt-2 rounded-2xl bg-amber-50 p-3 text-sm font-semibold text-amber-900">{error}</p>}
      </div>
    );
  }
  return (
    <div className="relative overflow-hidden rounded-3xl bg-black">
      <video ref={video} playsInline muted autoPlay className="aspect-[3/4] w-full object-cover sm:aspect-video" aria-label="Camera preview" />
      {/* card-shaped guide */}
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><div className="aspect-[5/7] h-[78%] rounded-2xl border-4 border-white/60" /></div>
      {flash && <div className="absolute inset-0 bg-white/70" />}
      <div className="absolute left-3 top-3 rounded-full bg-black/60 px-3 py-1 text-sm font-bold text-white">
        {shots} taken{busyCount > 0 ? ` · reading ${busyCount}…` : ''}
      </div>
      <button type="button" onClick={stop} aria-label="Close camera" className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white"><X className="h-5 w-5" /></button>
      <div className="absolute inset-x-0 bottom-4 flex flex-col items-center gap-1">
        <button type="button" onClick={shoot} aria-label="Take photo" className="h-20 w-20 rounded-full border-[6px] border-white bg-white/30 active:scale-90" />
        <span className="text-xs font-semibold text-white/90">One card or a whole page. Tap for each.</span>
      </div>
    </div>
  );
}
