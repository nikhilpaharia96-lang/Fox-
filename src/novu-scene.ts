/**
 * Scroll-scrubbed scene for the Novu page.
 *
 * Kling/Veo style clips have a single keyframe, so seeking a <video> backwards is very slow.
 * Instead every frame is decoded once (WebCodecs, software), turned into a JPEG by a small pool
 * of workers and cached. A canvas then draws the frame that matches the scroll position, blending
 * two neighbouring frames for sub-frame smoothness.
 */

type Edge = [number, number, number];
interface StoredFrame {
  blob: Blob;
  l: Edge;
  r: Edge;
}

export interface SceneOptions {
  canvas: HTMLCanvasElement;
  stage: HTMLElement;
  videoUrl: string;
  /** Extra per-frame work (UI that follows scroll). Receives the playhead and total frame count. */
  onTick: (info: { now: number; dt: number }) => void;
  /** True while Lenis (smooth scroll) drives scrolling: the playhead then follows the target more tightly. */
  isSmooth: () => boolean;
  /** Called once the first frame is on the canvas. */
  onReady: () => void;
}

const WORKER_SRC = `
let cv = null, ctx = null, chain = Promise.resolve();
const avg = (d) => { let r = 0, g = 0, b = 0; const n = d.length / 4;
  for (let k = 0; k < d.length; k += 4) { r += d[k]; g += d[k + 1]; b += d[k + 2]; }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]; };
async function handle(m) {
  const { i, frame } = m;
  const w = frame.displayWidth, h = frame.displayHeight;
  if (!cv) { cv = new OffscreenCanvas(w, h); ctx = cv.getContext('2d', { willReadFrequently: true }); }
  ctx.drawImage(frame, 0, 0, w, h);
  frame.close();
  const l = avg(ctx.getImageData(0, 0, 4, h).data);
  const r = avg(ctx.getImageData(w - 4, 0, 4, h).data);
  const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
  postMessage({ i, blob, l, r });
}
onmessage = (e) => { chain = chain.then(() => handle(e.data)).catch(() => {}); };
`;

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function startScene(opts: SceneOptions): () => void {
  const { canvas, stage, videoUrl } = opts;
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => undefined;

  let disposed = false;
  let total = 240; // replaced by the real sample count once the file header is read
  const FPS_FALLBACK = 24;
  let fps = FPS_FALLBACK;

  const frames: (StoredFrame | undefined)[] = [];
  const bitmaps = new Map<number, ImageBitmap>();
  const inflight = new Set<number>();
  let readySent = false;

  let cur = 0;
  let last = performance.now();
  let lastKey = "";
  let raf = 0;
  let W = 0;
  let H = 0;
  const cleanups: (() => void)[] = [];

  /* ---------- sizing ---------- */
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
  cleanups.push(() => window.removeEventListener("resize", resize));

  /* ---------- frame storage ---------- */
  const store = (i: number, blob: Blob, l: Edge, r: Edge) => {
    if (disposed || i < 0 || frames[i]) return;
    frames[i] = { blob, l, r };
    if (i === 0 && !readySent) {
      readySent = true;
      void ensureBitmap(0, true).then(() => {
        if (disposed) return;
        resize();
        draw(true);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (!disposed) opts.onReady();
          }),
        );
      });
    }
  };

  const ensureBitmap = (i: number, force = false): Promise<void> => {
    if (bitmaps.has(i) || inflight.has(i)) return Promise.resolve();
    const f = frames[i];
    if (!f) return Promise.resolve();
    if (!force && inflight.size >= 8) return Promise.resolve();
    inflight.add(i);
    return createImageBitmap(f.blob)
      .then((bm) => {
        inflight.delete(i);
        if (disposed) {
          bm.close();
          return;
        }
        bitmaps.set(i, bm);
        lastKey = "";
        evict();
      })
      .catch(() => {
        inflight.delete(i);
      });
  };

  const evict = () => {
    while (bitmaps.size > 56) {
      let far = -1;
      let farD = -1;
      for (const k of bitmaps.keys()) {
        const d = Math.abs(k - cur);
        if (d > farD) {
          farD = d;
          far = k;
        }
      }
      if (far < 0) break;
      bitmaps.get(far)?.close();
      bitmaps.delete(far);
    }
  };

  /* ---------- decode pipeline (WebCodecs + worker pool) ---------- */
  const supported =
    typeof VideoDecoder !== "undefined" &&
    typeof EncodedVideoChunk !== "undefined" &&
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof ReadableStream !== "undefined";

  const abort = new AbortController();
  cleanups.push(() => abort.abort());

  const runPipeline = async () => {
    const mod: any = await import("mp4box");
    const MP4Box: any = mod.default ?? mod;
    if (disposed) return;

    const N = clamp(Math.round((navigator.hardwareConcurrency || 2) - 1), 1, 4);
    const blobUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
    const workers: Worker[] = [];
    const pending = new Array<number>(N).fill(0);
    cleanups.push(() => {
      workers.forEach((w) => w.terminate());
      URL.revokeObjectURL(blobUrl);
    });

    const chunks: EncodedVideoChunk[] = [];
    let received = 0;
    let streamEnded = false;
    let flushed = false;
    let decoder: VideoDecoder | null = null;
    let baseUs: number | null = null; // timestamp of the first displayed frame, so frame indices start at 0

    const pump = () => {
      if (disposed || !decoder || decoder.state === "closed") return;
      while (chunks.length && decoder.decodeQueueSize < 4 && Math.max(...pending) < 3) {
        decoder.decode(chunks.shift()!);
      }
      if (streamEnded && received >= total && chunks.length === 0 && !flushed) {
        flushed = true;
        decoder.flush().catch(() => undefined);
      }
    };

    for (let w = 0; w < N; w++) {
      const worker = new Worker(blobUrl);
      worker.onerror = (e) => console.warn("[novu] worker error", e.message);
      worker.onmessage = (e: MessageEvent) => {
        pending[w]--;
        store(e.data.i, e.data.blob, e.data.l, e.data.r);
        pump();
      };
      workers.push(worker);
    }

    const file = MP4Box.createFile();
    file.onError = (e: unknown) => {
      throw e;
    };
    file.onReady = (info: any) => {
      const track = info.videoTracks[0];
      total = track.nb_samples;
      fps = total / (track.duration / track.timescale) || FPS_FALLBACK;

      const trak = file.getTrackById(track.id);
      let description: Uint8Array | undefined;
      for (const entry of trak.mdia.minf.stbl.stsd.entries) {
        const box = entry.avcC || entry.hvcC;
        if (box) {
          const stream = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN);
          box.write(stream);
          description = new Uint8Array(stream.buffer, 8);
          break;
        }
      }

      decoder = new VideoDecoder({
        output: (frame) => {
          const i = Math.round(((frame.timestamp - (baseUs ?? 0)) / 1e6) * fps);
          const wi = ((i % N) + N) % N;
          pending[wi]++;
          workers[wi].postMessage({ i, frame }, [frame as unknown as Transferable]);
          pump();
        },
        error: (err) => console.warn("[novu] VideoDecoder error", err),
      });
      decoder.addEventListener("dequeue", pump);
      decoder.configure({
        codec: track.codec,
        codedWidth: track.video.width,
        codedHeight: track.video.height,
        description,
        hardwareAcceleration: "prefer-software",
      });

      file.setExtractionOptions(track.id, null, { nbSamples: 12 });
      file.start();
    };
    file.onSamples = (_id: number, _user: unknown, samples: any[]) => {
      if (baseUs === null) baseUs = Math.min(...samples.map((s) => Math.round((s.cts * 1e6) / s.timescale)));
      for (const s of samples) {
        chunks.push(
          new EncodedVideoChunk({
            type: s.is_sync ? "key" : "delta",
            timestamp: Math.round((s.cts * 1e6) / s.timescale),
            duration: Math.round((s.duration * 1e6) / s.timescale),
            data: s.data,
          }),
        );
        received++;
      }
      pump();
    };

    const res = await fetch(videoUrl, { mode: "cors", signal: abort.signal });
    if (!res.ok || !res.body) throw new Error("video fetch failed");
    const reader = res.body.getReader();
    let offset = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done || disposed) break;
      const buf = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer & { fileStart: number };
      buf.fileStart = offset;
      offset += buf.byteLength;
      file.appendBuffer(buf);
    }
    streamEnded = true;
    file.flush();
    pump();
  };

  /* ---------- fallback: play once, muted & slowed, capture presented frames ---------- */
  const runFallback = () => {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.crossOrigin = "anonymous";
    v.src = videoUrl;
    v.playbackRate = 0.5;
    Object.assign(v.style, {
      position: "fixed",
      left: "0",
      top: "0",
      width: "2px",
      height: "2px",
      opacity: "0.01",
      pointerEvents: "none",
    });
    document.body.appendChild(v);
    cleanups.push(() => v.remove());

    const cv = document.createElement("canvas");
    const c2 = cv.getContext("2d", { willReadFrequently: true });
    const avg = (d: Uint8ClampedArray): Edge => {
      let r = 0, g = 0, b = 0;
      const n = d.length / 4;
      for (let k = 0; k < d.length; k += 4) {
        r += d[k];
        g += d[k + 1];
        b += d[k + 2];
      }
      return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
    };
    const onFrame = (_now: number, meta: { mediaTime: number }) => {
      if (disposed || !c2) return;
      if (!cv.width) {
        cv.width = v.videoWidth;
        cv.height = v.videoHeight;
      }
      c2.drawImage(v, 0, 0);
      const l = avg(c2.getImageData(0, 0, 4, cv.height).data);
      const r = avg(c2.getImageData(cv.width - 4, 0, 4, cv.height).data);
      const i = Math.round(meta.mediaTime * FPS_FALLBACK);
      cv.toBlob((b) => b && store(i, b, l, r), "image/jpeg", 0.88);
      (v as any).requestVideoFrameCallback(onFrame);
    };
    v.addEventListener("loadedmetadata", () => {
      total = Math.round(v.duration * FPS_FALLBACK);
    });
    (v as any).requestVideoFrameCallback(onFrame);
    void v.play().catch(() => undefined);
  };

  if (supported) {
    runPipeline().catch((err) => {
      console.warn("[novu] decode pipeline failed, using fallback capture", err);
      if (!disposed && !frames[0]) runFallback();
    });
  } else {
    runFallback();
  }

  /* ---------- drawing ---------- */
  const nearest = (i: number): number | null => {
    if (bitmaps.has(i)) return i;
    for (let d = 1; d <= 12; d++) {
      if (bitmaps.has(i - d)) return i - d;
      if (bitmaps.has(i + d)) return i + d;
    }
    return null;
  };

  const rectFor = (t: number) => {
    const boxH = Math.max((W * 900) / 1440, H);
    // Rect 0: hero composition. The clip opens on a full-body view, so zoom into the upper body.
    const s0 = Math.max(W / 1280, boxH / 720) * 1.5;
    const r0 = { w: 1280 * s0, h: 720 * s0, x: 0, y: 0.14 * boxH };
    r0.x = (W - r0.w) / 2;
    // Rect 1: full height, centred, so the walking figure keeps its feet in view.
    const r1 = { w: (H * 16) / 9, h: H, x: 0, y: 0 };
    r1.x = (W - r1.w) / 2;
    const e = easeInOutCubic(t);
    return {
      x: r0.x + (r1.x - r0.x) * e,
      y: r0.y + (r1.y - r0.y) * e,
      w: r0.w + (r1.w - r0.w) * e,
      h: r0.h + (r1.h - r0.h) * e,
    };
  };

  const rgb = (c: Edge, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

  const draw = (force = false) => {
    const i0 = Math.floor(cur);
    const a = cur - i0;
    const idx = nearest(i0);
    if (idx === null) return;
    const t = clamp(cur / Math.max(1, total - 1) - 0.35, 0, 1) / 0.55;
    const tt = clamp(t);
    const key = `${idx}|${a.toFixed(2)}|${tt.toFixed(3)}|${W}x${H}`;
    if (!force && key === lastKey) return;
    lastKey = key;

    const f = frames[idx];
    const bm = bitmaps.get(idx);
    if (!f || !bm) return;
    const rc = rectFor(tt);

    // Fill the area around the frame with its own edge colours so wide screens stay seamless.
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, rgb(f.l));
    g.addColorStop(0.35, rgb(f.l));
    g.addColorStop(0.65, rgb(f.r));
    g.addColorStop(1, rgb(f.r));
    ctx.globalAlpha = 1;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    ctx.drawImage(bm, rc.x, rc.y, rc.w, rc.h);
    const next = bitmaps.get(idx + 1);
    if (next && a > 0.01 && idx === i0) {
      ctx.globalAlpha = a;
      ctx.drawImage(next, rc.x, rc.y, rc.w, rc.h);
      ctx.globalAlpha = 1;
    }

    // Feather the frame's edges into the fill colour where it does not reach the canvas edge.
    const feather = rc.w * 0.06;
    if (rc.x > 0.5) {
      const lg = ctx.createLinearGradient(rc.x, 0, rc.x + feather, 0);
      lg.addColorStop(0, rgb(f.l, 1));
      lg.addColorStop(1, rgb(f.l, 0));
      ctx.fillStyle = lg;
      ctx.fillRect(rc.x, 0, feather, H);
    }
    if (rc.x + rc.w < W - 0.5) {
      const rg = ctx.createLinearGradient(rc.x + rc.w - feather, 0, rc.x + rc.w, 0);
      rg.addColorStop(0, rgb(f.r, 0));
      rg.addColorStop(1, rgb(f.r, 1));
      ctx.fillStyle = rg;
      ctx.fillRect(rc.x + rc.w - feather, 0, feather, H);
    }
    if (rc.y > 0.5) {
      const mid: Edge = [(f.l[0] + f.r[0]) >> 1, (f.l[1] + f.r[1]) >> 1, (f.l[2] + f.r[2]) >> 1];
      const tg = ctx.createLinearGradient(0, rc.y, 0, rc.y + rc.h * 0.06);
      tg.addColorStop(0, rgb(mid, 0.9));
      tg.addColorStop(1, rgb(mid, 0));
      ctx.fillStyle = tg;
      ctx.fillRect(rc.x, rc.y, rc.w, rc.h * 0.06);
    }
  };

  /* ---------- per-frame loop ---------- */
  const scheduleBitmaps = (target: number) => {
    const dir = target >= cur ? 1 : -1;
    const base = Math.floor(cur);
    const span = Math.ceil(Math.abs(target - cur)) + 14;
    for (let s = 0; s <= span && inflight.size < 8; s++) {
      const i = base + dir * s;
      if (i >= 0 && i < total) void ensureBitmap(i);
    }
    for (let s = 1; s <= 4 && inflight.size < 8; s++) {
      const i = base - dir * s;
      if (i >= 0 && i < total) void ensureBitmap(i);
    }
  };

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = now - last;
    last = now;
    opts.onTick({ now, dt });

    const sr = stage.getBoundingClientRect();
    const range = sr.height - window.innerHeight;
    const P = range > 0 ? clamp(-sr.top / range) : 0;
    const target = Math.min(1, P / 0.85) * (total - 1);
    const k = opts.isSmooth() ? 0.6 : 0.25;
    cur += (target - cur) * (1 - Math.pow(1 - k, dt / 16.7));
    if (Math.abs(target - cur) < 0.02) cur = target;

    scheduleBitmaps(target);
    if (readySent) draw();
  };
  raf = requestAnimationFrame(loop);

  return () => {
    disposed = true;
    cancelAnimationFrame(raf);
    cleanups.forEach((fn) => fn());
    bitmaps.forEach((b) => b.close());
    bitmaps.clear();
  };
}
