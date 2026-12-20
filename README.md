# Novu® London

Scroll-scrubbed fashion landing page: a fennec fox walks in place while the camera orbits around it as you scroll.
React + TypeScript + Vite. The video is decoded once with WebCodecs, cached as frames and drawn to a canvas.

```
npm install
npm run dev
```

Assets live in `public/novu/` (`scene.mp4`, `hero.webp`, `story.webp`, `story-small.webp`).
Phones and reduced-motion users get the still images instead of the video scene.
The partners carousel and footer are not built yet.
