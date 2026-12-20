"use client";

import { useEffect, useRef, useState } from "react";
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/outfit";
import "./app/novu.css";
import { startScene } from "./novu-scene";

const HERO_IMG = "/novu/hero.webp";
const STORY_IMG = "/novu/story.webp";
const STORY_SMALL = "/novu/story-small.webp";

const SHEET_URLS =
  'url("/novu/partners.webp"), url("https://images.higgs.ai/?default=1&output=webp&url=https%3A%2F%2Fd8j0ntlcm91z4.cloudfront.net%2Fuser_38xzZboKViGWJOttwIXH07lWA1P%2Fhf_20261107_005542_4250aa05-1091-4015-b242-d58db718f6b7.png&w=2000&q=85")';

const PARTNERS = [
  { name: "Snow Leopard", look: "grey quilted puffer", col: 0, row: 0, tone: "#cfcdca" },
  { name: "Hare", look: "black leather jacket", col: 1, row: 0, tone: "#55524f" },
  { name: "Raccoon", look: "satin bomber", col: 2, row: 0, tone: "#9b9792" },
  { name: "Owl", look: "tailored black coat", col: 0, row: 1, tone: "#9b9792" },
  { name: "Axolotl", look: "white satin hoodie", col: 1, row: 1, tone: "#cfcdca" },
  { name: "Red Panda", look: "chunky knit cardigan", col: 2, row: 1, tone: "#9b9792" },
];

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));

/** Every character is its own inline-block so it can animate. */
function Chars({ text }: { text: string }) {
  return (
    <>
      {text.split("").map((c, i) => (
        <span className="n-ch" style={{ ["--i" as string]: i }} key={i}>
          {c}
        </span>
      ))}
    </>
  );
}

const PlayIcon = () => (
  <svg viewBox="0 0 10 10" aria-hidden="true">
    <path d="M2.5 1.2 L9 5 L2.5 8.8 z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg viewBox="0 0 10 10" aria-hidden="true">
    <path d="M3 1.8 V8.2 M7 1.8 V8.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" fill="none" />
  </svg>
);
const RoadmapIcon = () => (
  <svg viewBox="0 0 12 12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <circle cx="2.6" cy="2.6" r="1.4" />
    <circle cx="9.4" cy="9.4" r="1.4" />
    <path d="M4 2.6 H7 C9.5 2.6 9.5 6 6 6 C2.5 6 2.5 9.4 5 9.4 H8" />
  </svg>
);

export default function Novu() {
  const rootRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(0.2);
  const drag = useRef({ down: false, x: 0, left: 0, moved: false });

  const slide = (dir: number) => {
    const t = trackRef.current;
    if (!t) return;
    const card = t.querySelector<HTMLElement>(".n-card");
    t.scrollBy({ left: dir * ((card?.offsetWidth ?? 300) + 20), behavior: "smooth" });
  };
  const onTrackScroll = () => {
    const t = trackRef.current;
    if (!t) return;
    const max = t.scrollWidth - t.clientWidth;
    setProgress(max > 0 ? 0.15 + 0.85 * (t.scrollLeft / max) : 1);
  };
  const dragStart = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const t = trackRef.current!;
    drag.current = { down: true, x: e.clientX, left: t.scrollLeft, moved: false };
    t.classList.add("dragging");
  };
  const dragMove = (e: React.PointerEvent) => {
    if (!drag.current.down) return;
    trackRef.current!.scrollLeft = drag.current.left - (e.clientX - drag.current.x);
  };
  const dragEnd = () => {
    drag.current.down = false;
    trackRef.current?.classList.remove("dragging");
  };
  menuRef.current = menuOpen;

  // Everyone gets the scroll-scrubbed scene (phones included); only reduced-motion users get the stills.
  const [sceneMode] = useState(
    () => typeof window !== "undefined" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    const root = rootRef.current!;
    const html = document.documentElement;
    const body = document.body;
    const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
    const mobile = window.matchMedia("(max-width: 820px)").matches;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const prevTitle = document.title;
    document.title = "Novu® London — High-Fashion Novus";
    html.classList.add("novu-on");
    if (sceneMode) body.classList.add("video-bg");

    /* ----- --vw: scrollbar-free width, so the design frame centres exactly ----- */
    const setVw = () => root.style.setProperty("--vw", String(html.clientWidth));
    setVw();

    /* ----- wordmark fitting: letter-spacing so the ink spans the mockup exactly ----- */
    const fit = () => {
      if (mobile || window.innerWidth <= 820) return;
      const u = html.clientWidth / 1440;
      const parts: [string, number][] = [
        [".n-wm-novu", 464],
        [".n-wm-london", 737],
      ];
      for (const [sel, target] of parts) {
        const el = $<HTMLElement>(sel);
        const letters = el.querySelectorAll(".n-ch").length;
        if (letters < 2) continue;
        el.style.letterSpacing = "0px";
        const natural = el.getBoundingClientRect().width;
        el.style.letterSpacing = `${(target * u - natural) / (letters - 1)}px`;
      }
    };
    const onResize = () => {
      setVw();
      fit();
    };
    window.addEventListener("resize", onResize);
    void document.fonts?.ready.then(fit);
    fit();

    /* ----- Lenis smooth scrolling ----- */
    let lenis: any = null;
    let disposed = false;
    if (!reduced) {
      void import("lenis").then((m) => {
        if (disposed) return;
        const Lenis: any = (m as any).default ?? m;
        lenis = new Lenis();
      });
    }

    /* ----- elements driven by scroll ----- */
    const hero = $<HTMLElement>(".n-hero");
    const story = $<HTMLElement>(".n-story");
    const partners = $<HTMLElement>("#partners");
    const wordmark = $<HTMLElement>(".n-wordmark");
    const panel1 = $<HTMLElement>(".n-panel-1");
    const panel2 = $<HTMLElement>(".n-panel-2");
    const dashes = $<HTMLElement>(".n-dashes");
    const fill1 = $<HTMLElement>(".n-dash-1 i");
    const fill2 = $<HTMLElement>(".n-dash-2 i");

    let scrolled = false;
    let atEnd = false;
    const tick = () => {
      const vh = window.innerHeight;
      const y = window.scrollY;

      const s = y > vh * 0.35;
      if (s !== scrolled) {
        scrolled = s;
        body.classList.toggle("scrolled", s);
      }
      const e = partners.getBoundingClientRect().top < vh * 0.55;
      if (e !== atEnd) {
        atEnd = e;
        body.classList.toggle("at-end", e);
      }

      // wordmark parallax: up by 40% of its own height over the first screen
      wordmark.style.transform = `translate3d(0, ${(-0.4 * Math.min(1, y / vh) * 100).toFixed(2)}%, 0)`;

      // story progress across the sticky run
      const sr = story.getBoundingClientRect();
      const range = sr.height - vh;
      const p = range > 0 ? clamp(-sr.top / range) : 0;

      const o1 = clamp((p - 0.2) / 0.06) * (1 - clamp((p - 0.46) / 0.06));
      const o2 = clamp((p - 0.56) / 0.06) * (1 - clamp((p - 0.92) / 0.06));
      panel1.style.setProperty("--o", o1.toFixed(3));
      panel2.style.setProperty("--o", o2.toFixed(3));
      dashes.style.setProperty("--o", Math.max(o1, o2).toFixed(3));
      fill1.style.transform = `scaleX(${clamp((p - 0.2) / 0.3).toFixed(3)})`;
      fill2.style.transform = `scaleX(${clamp((p - 0.56) / 0.38).toFixed(3)})`;
    };

    let stopScene: (() => void) | null = null;
    let fallbackRaf = 0;
    if (sceneMode) {
      stopScene = startScene({
        canvas: $<HTMLCanvasElement>(".n-scene canvas"),
        stage: $<HTMLElement>(".n-stage"),
        isSmooth: () => !!lenis,
        onTick: ({ now }) => {
          lenis?.raf(now);
          tick();
        },
        onReady: () => body.classList.add("scene-on"),
      });
    } else {
      const loop = (now: number) => {
        fallbackRaf = requestAnimationFrame(loop);
        lenis?.raf(now);
        tick();
      };
      fallbackRaf = requestAnimationFrame(loop);
    }

    /* ----- Novubar: jump to the next stop ----- */
    let stop = 0;
    const goTo = (top: number) => {
      if (lenis) lenis.scrollTo(top, { duration: 1.6 });
      else window.scrollTo({ top, behavior: "smooth" });
    };
    const nextStop = () => {
      const vh = window.innerHeight;
      const storyTop = story.getBoundingClientRect().top + window.scrollY;
      const partnersTop = partners.getBoundingClientRect().top + window.scrollY;
      const stops = [0, storyTop + vh * 0.02, storyTop + vh * 1.35, partnersTop];
      goTo(stops[stop % stops.length]);
      stop = (stop + 1) % stops.length;
      const key = $<HTMLElement>(".n-key");
      key.classList.add("hit");
      window.setTimeout(() => key.classList.remove("hit"), 140);
    };
    $<HTMLElement>(".n-key").addEventListener("click", nextStop);

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && menuRef.current) setMenuOpen(false);
      if (ev.code === "Space" || ev.key === " ") {
        const t = ev.target as HTMLElement | null;
        if (t && t.closest("input, textarea, select, button, a, [contenteditable]")) return;
        ev.preventDefault();
        nextStop();
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      disposed = true;
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
      cancelAnimationFrame(fallbackRaf);
      stopScene?.();
      lenis?.destroy();
      body.classList.remove("video-bg", "scene-on", "scrolled", "at-end");
      html.classList.remove("novu-on");
      document.title = prevTitle;
    };
  }, [sceneMode]);

  // Menu links: close the menu, then scroll to the section.
  const jump = (id: string) => (ev: React.MouseEvent) => {
    ev.preventDefault();
    setMenuOpen(false);
    const el = id === "top" ? null : document.getElementById(id);
    const top = el ? el.getBoundingClientRect().top + window.scrollY : 0;
    window.scrollTo({ top, behavior: "smooth" });
  };

  return (
    <div
      ref={rootRef}
      id="top"
      className={`novu-page${menuOpen ? " novu-menu-open" : ""}`}
      style={{ ["--sheet" as string]: SHEET_URLS }}
    >
      <div className="novu-grain" aria-hidden="true" />
      <div className="novu-vignette" aria-hidden="true" />

      {/* top nav */}
      <header className="n-nav">
        <button type="button" className="n-pill n-trailer">
          <span className="n-label">Play Trailer</span>
          <span className="n-pill-dot">
            <PlayIcon />
          </span>
        </button>
        <span className="n-label n-center">High-Fashion Novus</span>
        <a href="#partners" className="n-pill n-market" onClick={jump("partners")}>
          <span className="n-label">View Marketplace</span>
          <span className="n-pill-dot">
            <PauseIcon />
          </span>
        </a>
        <button
          type="button"
          className="n-menu-btn"
          aria-label="Open menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
        >
          <i />
          <i />
          <i />
        </button>
        <a href="#top" className="n-mini-logo" onClick={jump("top")}>
          Novu<sup>®</sup>
        </a>
      </header>

      <nav className="n-overlay" aria-hidden={!menuOpen}>
        <a href="#top" onClick={jump("top")}>
          <span>01</span>The Drop
        </a>
        <a href="#walk" onClick={jump("walk")}>
          <span>02</span>The Walk
        </a>
        <a href="#partners" onClick={jump("partners")}>
          <span>03</span>Partners
        </a>
      </nav>

      {/* bottom bar */}
      <div className="n-bar">
        <a href="#walk" className="n-pill n-roadmap" onClick={jump("walk")}>
          <span className="n-label">Our Roadmap</span>
          <span className="n-pill-dot">
            <RoadmapIcon />
          </span>
        </a>
        <button type="button" className="n-fox" aria-label="Random Novu">
          <svg viewBox="0 0 28 28" aria-hidden="true">
            <path d="M3 3 L10 8 H18 L25 3 L24 14 C24 21 19 25 14 25 C9 25 4 21 4 14 Z" fill="#0b0b0b" />
            <rect x="8.6" y="12.6" width="10.8" height="3.4" rx="1.4" fill="#ff5a1f" />
            <circle cx="14" cy="21" r="1.2" fill="#e9e6e1" />
          </svg>
        </button>
        <div className="n-switch">
          <small>PRESS</small>
          <button type="button" className="n-key">
            NOVUBAR
          </button>
          <small>TO SWITCH</small>
        </div>
        <a href="#partners" className="n-index" onClick={jump("partners")}>
          FASHION INDEX
          <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 8 L8 2 M3.5 2 H8 V6.5" />
          </svg>
        </a>
        <div className="n-dots" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      </div>

      {/* hero + story share one continuous background */}
      <div className="n-stage">
        <div className="n-scene" aria-hidden="true">
          <canvas />
        </div>

        <section className="n-hero">
          <div className="n-frame">
            <img
              className="n-hero-img"
              alt="A fennec fox character in orange shield sunglasses, a silver chain and a white varsity jacket"
              src={sceneMode ? undefined : HERO_IMG}
            />
            <h1 className="n-wordmark" aria-label="Novu London">
              <span className="n-wm-part n-wm-novu" aria-hidden="true">
                <Chars text="Novu" />
              </span>
              <span className="n-wm-part n-wm-reg" aria-hidden="true">
                <svg viewBox="0 0 70 70">
                  <circle cx="35" cy="35" r="31" fill="none" stroke="currentColor" strokeWidth="7" />
                  <path
                    fill="currentColor"
                    fillRule="evenodd"
                    d="M25 19 h12 c7 0 11 4 11 9.5 c0 4.2 -2.6 7.3 -6.6 8.7 L50 51 h-8 l-6.4 -12.2 H32.5 V51 H25 z M32.5 25.5 v7.8 h4.6 c2.8 0 4.4 -1.4 4.4 -3.9 s-1.6 -3.9 -4.4 -3.9 z"
                  />
                </svg>
              </span>
              <span className="n-wm-part n-wm-london" aria-hidden="true">
                <Chars text="LONDON" />
              </span>
            </h1>

            <div className="n-copy n-copy-1">
              <span className="ln" style={{ ["--l" as string]: 0 }}>
                <span>
                  <b>BUILT IN 3D,</b> READY
                </span>
              </span>
              <span className="ln" style={{ ["--l" as string]: 1 }}>
                <span>TO REDESIGN DIGITAL</span>
              </span>
              <span className="ln" style={{ ["--l" as string]: 2 }}>
                <span>COUTURE</span>
              </span>
            </div>
            <div className="n-copy n-copy-2">
              <span className="ln" style={{ ["--l" as string]: 0 }}>
                <span>MEET ALL</span>
              </span>
              <span className="ln" style={{ ["--l" as string]: 1 }}>
                <span>
                  <b>7777 STYLED</b>
                </span>
              </span>
              <span className="ln" style={{ ["--l" as string]: 2 }}>
                <span>BIG-EARED NOVUS</span>
              </span>
            </div>

            <div className="n-tag">
              NVU0023.
              <svg viewBox="0 0 46 8" aria-hidden="true" fill="none" stroke="#0b0b0b" strokeWidth="1.3">
                <line x1="0" y1="4" x2="44" y2="4" />
                <path d="M40 1 L44 4 L40 7" />
              </svg>
            </div>
          </div>
        </section>

        <section className="n-story" id="walk">
          <div className="n-stick">
            <img className="n-story-bg" alt="" src={sceneMode ? undefined : STORY_SMALL} />
            <img
              className="n-story-img"
              alt="A fennec fox in a white varsity jacket walking across a bone-white studio"
              src={sceneMode ? undefined : STORY_IMG}
            />
            <article className="n-panel n-panel-1">
              <div className="lab">01 /</div>
              <h2>
                <span className="ln">
                  <span>STREETWEAR, BUT</span>
                </span>
                <span className="ln">
                  <span>MADE YOURS</span>
                </span>
              </h2>
              <p>
                Swap your <em>NOVU&apos;s</em> style with limited digital drops, climb the Fashion Index and shape a look that lives in
                every world.
              </p>
            </article>
            <article className="n-panel n-panel-2">
              <div className="lab">02 /</div>
              <h2>
                <span className="ln">
                  <span>RUN THE</span>
                </span>
                <span className="ln">
                  <span>NOVUWALK</span>
                </span>
              </h2>
              <p>
                Hit the catwalk and flaunt your whole wardrobe. Become a <em>NOVUFLUENCER</em> and collect the real-world perks.
              </p>
            </article>
            <div className="n-dashes">
              <div className="n-dash n-dash-1">
                <i />
              </div>
              <div className="n-dash n-dash-2">
                <i />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* partners carousel + footer */}
      <section className="n-partners" id="partners">
        <div className="n-p-head">
          <div>
            <div className="n-p-lab">03 /</div>
            <h3>
              <span className="ln">
                <span>PARTNERS</span>
              </span>
              <span className="ln">
                <span>WHO WEAR NOVU</span>
              </span>
            </h3>
          </div>
          <div className="n-p-ctrl">
            <button type="button" aria-label="Previous partner" onClick={() => slide(-1)}>
              <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M6.5 1.5 L3 5 L6.5 8.5" />
              </svg>
            </button>
            <button type="button" aria-label="Next partner" onClick={() => slide(1)}>
              <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M3.5 1.5 L7 5 L3.5 8.5" />
              </svg>
            </button>
          </div>
        </div>

        <div
          className="n-track"
          ref={trackRef}
          onPointerDown={dragStart}
          onPointerMove={dragMove}
          onPointerUp={dragEnd}
          onPointerLeave={dragEnd}
          onScroll={onTrackScroll}
        >
          {PARTNERS.map((p, i) => (
            <article className="n-card" key={p.name}>
              <div
                className="n-card-img"
                style={{
                  backgroundPosition: `${p.col * 50}% ${p.row * 100}%`,
                  backgroundColor: p.tone,
                }}
                role="img"
                aria-label={`${p.name} in ${p.look}`}
              >
                <span className="n-card-no">{String(i + 1).padStart(2, "0")}</span>
              </div>
              <div className="n-card-meta">
                <b>{p.name}</b>
                <span>{p.look}</span>
              </div>
            </article>
          ))}
        </div>
        <div className="n-p-progress" aria-hidden="true">
          <i style={{ transform: `scaleX(${progress})` }} />
        </div>

        <footer className="n-footer">
          <div className="n-foot-big" aria-hidden="true">
            Novu<sup>®</sup>
          </div>
          <div className="n-foot-row">
            <p>Fully 3D fashion characters, ready to redesign digital couture.</p>
            <nav>
              <a href="#top" onClick={jump("top")}>
                The Drop
              </a>
              <a href="#walk" onClick={jump("walk")}>
                The Walk
              </a>
              <a href="#partners" onClick={jump("partners")}>
                Partners
              </a>
            </nav>
            <a href="#top" className="n-up" onClick={jump("top")}>
              BACK TO TOP ↑
            </a>
          </div>
          <div className="n-foot-fine">© 2026 Novu® London. All rights reserved.</div>
        </footer>
      </section>
    </div>
  );
}
