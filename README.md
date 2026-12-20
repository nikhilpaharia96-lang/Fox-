# Novu® London

Scroll-scrubbed fashion landing page built with Next.js. A fennec fox walks in place while the camera orbits
around it as you scroll (and plays backwards when you scroll up).

How it works: the clip is split into 240 JPG frames (`public/frames`). They preload in the background and a sticky
canvas draws the frame that matches the scroll position, blending neighbouring frames for smoothness. Lenis gives
smooth scrolling. Phones and reduced-motion users get the still images (`public/novu`) instead.

```
npm install
npm run dev
```

Partner cards read `public/novu/partners.webp` (the 3x2 partner sheet); until that file is added they show plain grey placeholders.
