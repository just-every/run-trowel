// Anchor the two sides independently so the studio keeps its proportions.
// The tool loop moves below the frame when there is less room beside it.
export const artwork = `
#preview, main > div { position: relative; isolation: isolate; background-color: var(--paper) }
#preview::before, #preview::after, main > div::after, .sources::before {
  content: "";
  position: absolute;
  z-index: -1;
  pointer-events: none;
  background: var(--image) center / contain no-repeat;
  filter: brightness(1.055);
  mix-blend-mode: multiply;
  mask-image: linear-gradient(transparent, black var(--fade, 12%), black 93%, transparent),
              linear-gradient(to right, transparent, black var(--inset, 18%));
  mask-composite: intersect;
}
#preview::before {
  --image: url(/studio/wheel.webp);
  width: 506px;
  aspect-ratio: 1080 / 1427;
  bottom: 0;
  left: 0;
  mask-image: linear-gradient(transparent, black 10%, black 93%, transparent),
              linear-gradient(to left, transparent, black 7%);
}
#preview::after {
  --image: url(/studio/shelves.webp);
  --fade: 10%;
  width: 425px;
  aspect-ratio: 960 / 1545;
  right: 0;
  bottom: 0;
}
.sources::before {
  --image: url(/studio/window.webp);
  width: 34%;
  aspect-ratio: 5 / 6;
  right: 0;
  top: 0;
}
.sources::after {
  --image: url(/studio/study.webp);
  width: min(23%, 300px);
  aspect-ratio: 349 / 177;
  right: 6%;
  bottom: 8%;
  mask-image: radial-gradient(ellipse closest-side, black 76%, transparent);
}
.checks::after {
  --image: url(/studio/desk.webp);
  --fade: 30%;
  width: min(32%, 380px);
  aspect-ratio: 750 / 1047;
  left: 0;
  bottom: 0;
  transform: scaleX(-1);
}
.drafts::after {
  --image: url(/studio/tools.webp);
  --fade: 24%;
  --inset: 15%;
  width: min(32%, 410px);
  aspect-ratio: 690 / 560;
  right: 0;
  bottom: 0;
}
.start::after {
  --image: url(/studio/bowl.webp);
  width: 34%;
  aspect-ratio: 900 / 265;
  right: 0;
  bottom: 16%;
  mask-image: linear-gradient(transparent, black 16%, black 75%, transparent),
              radial-gradient(ellipse at 53% 46%, black 32%, transparent 70%);
}
@media (max-width: 1279px) {
  #preview::before { bottom: 102px }
  #preview::after { width: 450px }
}
@media (min-width: 768px) and (max-width: 960px) {
  #preview::before { left: -100px; bottom: 66px }
  #preview::after { right: -58px }
  #preview { overflow: clip }
}
@media (max-width: 1100px) {
  .sources::before, .drafts::after, .checks::after, .start::after { width: 29% }
  .sources::before { top: 14% }
  .sources::after { bottom: 12% }
  .checks::after { bottom: 12% }
  .drafts::after { bottom: 15% }
}
@media (max-width: 767px) {
  #preview::before, .sources::before, .checks::after, .start::after { display: none }
  #preview::after {
    --image: url(/studio/phone.webp);
    width: 100%;
    height: 682px;
    aspect-ratio: auto;
    background-size: cover;
    background-position: center bottom;
    mask-image: linear-gradient(transparent 4%, black 14%, black 93%, transparent);
  }
  .sources, .drafts { padding-bottom: 155px }
  .sources::after, .drafts::after { width: 170px; bottom: 0; right: 0 }
  .sources::after { width: 210px; right: var(--edge); bottom: 14px }
}
`
