// Puts demo-video/raw/tour.webm inside a tablet frame with captions → demo-video/card-shop-hq-demo.mp4
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.resolve(__dirname, '..', 'demo-video');
const RAW = path.join(OUT, 'raw');
const { total, chapters } = JSON.parse(fs.readFileSync(path.join(RAW, 'chapters.json'), 'utf8'));

// Layout (1920×1080): tablet in landscape, captions underneath.
const W = 1920; const H = 1080;
const SCREEN = { w: 1152, h: 800 };
const BEZEL = 26;
const DEV = { w: SCREEN.w + BEZEL * 2, h: SCREEN.h + BEZEL * 2 };
const DX = (W - DEV.w) / 2; const DY = 28;
const SX = DX + BEZEL; const SY = DY + BEZEL;

const font = (weight) => {
  try {
    const out = execFileSync('fc-match', ['-f', '%{file}', `Inter:weight=${weight}`]).toString();
    if (out && fs.existsSync(out)) return out;
  } catch { /* no fontconfig */ }
  const fallback = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial Bold.ttf'].find((f) => fs.existsSync(f));
  if (!fallback) throw new Error('No font found for captions. Install fontconfig (fc-match) or DejaVu fonts.');
  return fallback;
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  // Background + soft shadow under the tablet.
  await page.setContent(`<body style="margin:0;width:${W}px;height:${H}px;background:radial-gradient(1200px 700px at 50% 35%,#4c1d95 0%,#1e1b4b 55%,#0b0a1a 100%)">
    <div style="position:absolute;left:${DX}px;top:${DY}px;width:${DEV.w}px;height:${DEV.h}px;border-radius:46px;box-shadow:0 40px 90px rgba(0,0,0,.55)"></div></body>`);
  await page.screenshot({ path: path.join(RAW, 'base.png') });
  // The tablet body, drawn on top of the video, with a rounded screen opening.
  await page.setContent(`<body style="margin:0;width:${W}px;height:${H}px;background:transparent">
    <div style="position:absolute;left:${DX}px;top:${DY}px;width:${DEV.w}px;height:${DEV.h}px;border-radius:46px;overflow:hidden">
      <div style="position:absolute;left:${BEZEL}px;top:${BEZEL}px;width:${SCREEN.w}px;height:${SCREEN.h}px;border-radius:18px;box-shadow:0 0 0 80px #16161d"></div>
      <div style="position:absolute;left:${BEZEL / 2 - 4}px;top:${DEV.h / 2 - 4}px;width:8px;height:8px;border-radius:50%;background:#2c2f3a;box-shadow:inset 0 0 2px #556"></div>
    </div>
    <div style="position:absolute;left:${DX}px;top:${DY}px;width:${DEV.w - 6}px;height:${DEV.h - 6}px;border-radius:46px;border:3px solid #3b3f4c"></div>
  </body>`);
  await page.screenshot({ path: path.join(RAW, 'top.png'), omitBackground: true });
  await browser.close();

  // Captions: one per chapter, fading in, under the tablet.
  const bold = font(800); const regular = font(500);
  const esc = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
  const filters = [`[0][1]overlay=${SX}:${SY}[a]`, '[a][2]overlay=0:0[b]'];
  let last = 'b';
  chapters.forEach((c, i) => {
    const a = c.t; const b = i + 1 < chapters.length ? chapters[i + 1].t : total + 5;
    const alpha = `if(lt(t\\,${a.toFixed(2)}+0.35)\\,(t-${a.toFixed(2)})/0.35\\,1)`;
    const tf = path.join(RAW, `cap-${i}-t.txt`); const sf = path.join(RAW, `cap-${i}-s.txt`);
    fs.writeFileSync(tf, c.title); fs.writeFileSync(sf, c.sub || '');
    const en = `between(t\\,${a.toFixed(2)}\\,${b.toFixed(2)})`;
    filters.push(`[${last}]drawtext=fontfile='${esc(bold)}':textfile='${esc(tf)}':fontsize=44:fontcolor=white:x=(w-text_w)/2:y=${DY + DEV.h + 34}:enable='${en}':alpha='${alpha}'[t${i}]`);
    filters.push(`[t${i}]drawtext=fontfile='${esc(regular)}':textfile='${esc(sf)}':fontsize=28:fontcolor=0xD6CCFF:x=(w-text_w)/2:y=${DY + DEV.h + 92}:enable='${en}':alpha='${alpha}'[s${i}]`);
    last = `s${i}`;
  });
  const note = path.join(RAW, 'note.txt');
  fs.writeFileSync(note, 'Demo shop with sample data · AI card reading simulated for this recording');
  filters.push(`[${last}]drawtext=fontfile='${esc(regular)}':textfile='${esc(note)}':fontsize=18:fontcolor=0x9C93C9:x=w-text_w-28:y=h-34[out]`);

  const mp4 = path.join(OUT, 'card-shop-hq-demo.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error',
    '-loop', '1', '-i', path.join(RAW, 'base.png'),
    '-i', path.join(RAW, 'tour.webm'),
    '-loop', '1', '-i', path.join(RAW, 'top.png'),
    '-filter_complex', `[1]scale=${SCREEN.w}:${SCREEN.h}:flags=lanczos,fps=30[v];` + filters.join(';').replace('[0][1]overlay', '[0][v]overlay'),
    '-map', '[out]', '-t', String(Math.ceil(total)), '-r', '30',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4,
  ], { stdio: 'inherit' });
  // A poster image for the blog post.
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '3', '-i', mp4, '-frames:v', '1', path.join(OUT, 'poster.jpg')]);
  console.log(`Done: ${mp4}`);
})().catch((e) => { console.error('Framing failed:', e); process.exit(1); });
