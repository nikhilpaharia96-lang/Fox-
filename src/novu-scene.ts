/**
 * Scroll-scrubbed scene (frame sequence).
 *
 * The clip is pre-split into JPG frames (public/frames). They preload in the background, and a
 * canvas draws the frame that matches the scroll position, blending two neighbouring frames for
 * sub-frame smoothness. Same idea as a video scrubber, but scrolling backwards is instant.
 */

type Edge = [number, number, number];

export const FRAME_COUNT = 240;
export const framePath = (n: number) => `/frames/frame_${String(n).padStart(4, "0")}.jpg`;

export interface SceneOptions {
  canvas: HTMLCanvasElement;
  stage: HTMLElement;
  onTick: (info: { now: number; dt: number }) => void;
  isSmooth: () => boolean;
  onReady: () => void;
}

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const rgb = (c: Edge, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export function startScene(opts: SceneOptions): () => void {
  const { canvas, stage } = opts;
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => undefined;

  let disposed = false;
  const imgs: HTMLImageElement[] = [];
  const ok: boolean[] = [];
  const edges: (Edge[] | undefined)[] = []; // [left, right] colour per frame
  let readySent = false;
  let cur = 0;
  let last = performance.now();
  let lastKey = "";
  let raf = 0;
  let W = 1;
  let H = 1;

  const probe = document.createElement("canvas");
  probe.width = 16;
  probe.height = 9;
  const pctx = probe.getContext("2d", { willReadFrequently: true });

  const sampleEdges = (img: HTMLImageElement): Edge[] => {
    if (!pctx) return [[233, 230, 225], [233, 230, 225], [233, 230, 225]];
    pctx.drawImage(img, 0, 0, 16, 9);
    const col = (x: number): Edge => {
      const d = pctx.getImageData(x, 0, 1, 9).data;
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < d.length; k += 4) {
        r += d[k];
        g += d[k + 1];
        b += d[k + 2];
      }
      return [Math.round(r / 9), Math.round(g / 9), Math.round(b / 9)];
    };
    const d = pctx.getImageData(0, 0, 16, 1).data;
    let r = 0, g = 0, b = 0;
    for (let k = 0; k < d.length; k += 4) {
      r += d[k];
      g += d[k + 1];
      b += d[k + 2];
    }
    return [col(0), col(15), [Math.round(r / 16), Math.round(g / 16), Math.round(b / 16)]];
  };

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width * dpr));
    H = Math.max(1, Math.round(r.height * dpr));
    canvas.width = W;
    canvas.height = H;
    lastKey = "";
  };
  resize();
  window.addEventListener("resize", resize);

  // Load frame 1 first (so the scene can appear), then the rest in order of the scroll.
  const load = (i: number) =>
    new Promise<void>((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        if (disposed) return resolve();
        ok[i] = true;
        edges[i] = sampleEdges(img);
        lastKey = "";
        if (i === 0 && !readySent) {
          readySent = true;
          resize();
          draw(true);
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              if (!disposed) opts.onReady();
            }),
          );
        }
        resolve();
      };
      img.onerror = () => resolve();
      img.src = framePath(i + 1);
      imgs[i] = img;
    });

  void (async () => {
    await load(0);
    const CONCURRENCY = 6;
    let next = 1;
    const worker = async () => {
      while (!disposed && next < FRAME_COUNT) await load(next++);
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  })();

  const nearest = (i: number): number | null => {
    if (ok[i]) return i;
    for (let d = 1; d <= 12; d++) {
      if (ok[i - d]) return i - d;
      if (ok[i + d]) return i + d;
    }
    return null;
  };

  const rectFor = (t: number) => {
    const portrait = W < H;
    const boxH = Math.max((W * 900) / 1440, H);
    // Rect 0: hero composition. The fox starts full-body on the left of the clip, so zoom in on its
    // head and shoulders and place them right of the copy blocks (centred on portrait screens).
    // In this clip the fox drifts from 31% to 50% of the frame width over the first ~90 frames, so the
    // anchor follows it; that keeps the fox at one screen position while the camera orbits.
    const FOX_X = 400 + 240 * clamp(cur / 90);
    const FOX_Y = 144;
    const s0 = (boxH / 720) * (portrait ? 1.5 : 1.6);
    const r0 = {
      w: 1280 * s0,
      h: 720 * s0,
      x: W * (portrait ? 0.5 : 0.46) - FOX_X * s0,
      y: (portrait ? 0.46 : 0.5) * boxH - FOX_Y * s0,
    };
    // Rect 1: full height. On wide screens centre it; on portrait the frame is much wider than the
    // screen, so pan across it while scrolling so the fox always stays in view.
    const r1h = portrait ? H * 0.64 : H;
    const r1 = { w: (r1h * 16) / 9, h: r1h, x: 0, y: portrait ? H * 0.36 : 0 };
    r1.x = (W - r1.w) / 2;
    const e = easeInOutCubic(t);
    const rect = {
      x: r0.x + (r1.x - r0.x) * e,
      y: r0.y + (r1.y - r0.y) * e,
      w: r0.w + (r1.w - r0.w) * e,
      h: r0.h + (r1.h - r0.h) * e,
    };
    return rect;
  };

  function draw(force = false) {
    const i0 = Math.floor(cur);
    const a = cur - i0;
    const idx = nearest(i0);
    if (idx === null) return;
    const tt = clamp((cur / (FRAME_COUNT - 1) - 0.35) / 0.55);
    const key = `${idx}|${a.toFixed(2)}|${tt.toFixed(3)}|${W}x${H}`;
    if (!force && key === lastKey) return;
    lastKey = key;

    const img = imgs[idx];
    const e = edges[idx];
    if (!img || !e) return;
    const [L, Rr, T] = e;
    const rc = rectFor(tt);

    // Fill around the frame with its own edge colours so wide screens stay seamless.
    const g = ctx!.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, rgb(L));
    g.addColorStop(0.35, rgb(L));
    g.addColorStop(0.65, rgb(Rr));
    g.addColorStop(1, rgb(Rr));
    ctx!.globalAlpha = 1;
    ctx!.fillStyle = g;
    ctx!.fillRect(0, 0, W, H);

    ctx!.drawImage(img, rc.x, rc.y, rc.w, rc.h);
    if (a > 0.01 && idx === i0 && ok[idx + 1]) {
      ctx!.globalAlpha = a;
      ctx!.drawImage(imgs[idx + 1], rc.x, rc.y, rc.w, rc.h);
      ctx!.globalAlpha = 1;
    }

    // Feather the frame's edges into the fill colour where it does not reach the canvas edge.
    const feather = rc.w * 0.06;
    if (rc.x > 0.5) {
      const lg = ctx!.createLinearGradient(rc.x, 0, rc.x + feather, 0);
      lg.addColorStop(0, rgb(L, 1));
      lg.addColorStop(1, rgb(L, 0));
      ctx!.fillStyle = lg;
      ctx!.fillRect(rc.x, 0, feather, H);
    }
    if (rc.x + rc.w < W - 0.5) {
      const rg = ctx!.createLinearGradient(rc.x + rc.w - feather, 0, rc.x + rc.w, 0);
      rg.addColorStop(0, rgb(Rr, 0));
      rg.addColorStop(1, rgb(Rr, 1));
      ctx!.fillStyle = rg;
      ctx!.fillRect(rc.x + rc.w - feather, 0, feather, H);
    }
    if (rc.y > 0.5) {
      // Above the frame: its own top-row colour, feathered down into the picture.
      ctx!.fillStyle = rgb(T);
      ctx!.fillRect(0, 0, W, rc.y + 1);
      const tg = ctx!.createLinearGradient(0, rc.y, 0, rc.y + rc.h * 0.08);
      tg.addColorStop(0, rgb(T, 1));
      tg.addColorStop(1, rgb(T, 0));
      ctx!.fillStyle = tg;
      ctx!.fillRect(0, rc.y, W, rc.h * 0.08);
    }
  }

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = now - last;
    last = now;
    opts.onTick({ now, dt });

    const sr = stage.getBoundingClientRect();
    const range = sr.height - window.innerHeight;
    const P = range > 0 ? clamp(-sr.top / range) : 0;
    const target = Math.min(1, P / 0.85) * (FRAME_COUNT - 1);
    const k = opts.isSmooth() ? 0.6 : 0.25;
    cur += (target - cur) * (1 - Math.pow(1 - k, dt / 16.7));
    if (Math.abs(target - cur) < 0.02) cur = target;
    if (readySent) draw();
  };
  raf = requestAnimationFrame(loop);

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    window.removeEventListener("resize", resize);
  };
}
