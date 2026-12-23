import { e } from '../fields.ts'
import { palette } from './colour.ts'
import type { Look, Picture } from './store.ts'

const image = ({ id, alt, width, height }: Picture, base: string) =>
  `<img src="${base}${id}" alt="${e(alt)}" width="${width}" height="${height}">`

/** Whether a page shows anything of the company's look. A page without keeps Trowel's own design to the byte. */
export const hasLook = (look?: Look): look is Look => !!look && !!(look.colour || look.logo || look.photos.length)

/** The box of the logo in pixels. Up to 240 wide and 72 high, and never larger than the picture. */
function logoHeight({ width, height }: Picture) {
  return Math.max(1, Math.round(height * Math.min(1, 240 / width, 72 / height)))
}

/** Stands behind the page's own styles, and only on a page with a look, so that every other page keeps its exact bytes.
 * The boxes of the pictures have their size without the pictures, so nothing moves when they arrive. */
export function lookStyles({ colour, logo, photos }: Look): string {
  const p = colour ? palette(colour) : null
  const [photo] = photos
  return (p ? `:root { --fir: ${p.ink}; --mint: ${p.page}; --leaf: ${p.button}; }
body { background: ${p.page}; }
.message::before { background: ${p.ink}; }
.action {
  color: ${p.onColour};
  background: ${p.colour};
  box-shadow: 0 1.25rem 3.5rem ${p.ink}25;${p.outline ? `
  border: 1px solid ${p.outline};` : ''}
}
.action--link { background: repeating-radial-gradient(circle at 100% 0, ${p.onColour}24 0 1px, transparent 1px 18px), ${p.colour}; }
.cta { background: ${p.button}; color: ${p.buttonText}; }
.cta:hover { background: ${p.buttonHover}; }
input[type="email"], input[type="tel"], textarea { color: #141414; background: #FFFFFF; border: 1px solid ${p.onColour}; }
.action :is(a, button, input, textarea):focus-visible { outline-color: ${p.onColour}; }
.message a:focus-visible { outline-color: ${p.ink}; }
` : '') + (logo ? `.message::before { display: none; }
.logo {
  width: fit-content;
  max-width: 100%;
  height: ${logoHeight(logo)}px;
  margin-bottom: clamp(1.25rem, 4vw, 2.5rem);
}
.logo img { display: block; width: auto; max-width: 100%; height: 100%; object-fit: contain; }
${logo.on === 'colour' ? `.logo { box-sizing: content-box; max-width: calc(100% - 2rem); padding: .75rem 1rem; border-radius: .75rem; background: ${p?.colour ?? 'var(--fir)'}; }
` : ''}` : '') + (photo ? `.photos { display: grid; gap: clamp(.75rem, 2vw, 1.5rem); }
.photo { overflow: hidden; border-radius: clamp(.75rem, 2vw, 1.25rem); aspect-ratio: ${photos.length === 1 ? Math.max(1, Math.round(photo.width / photo.height * 100) / 100) : '4 / 3'}; }
.photo img { display: block; width: 100%; height: 100%; object-fit: cover; }
${photos.length === 1 ? `.action { grid-row: 1 / span 2; grid-column: 2; }
.photos { grid-row: 2; grid-column: 1; }
@media (max-width: 48rem) { .action, .photos { grid-row: auto; grid-column: 1; } }
` : `.photos { grid-column: 1 / -1; grid-template-columns: repeat(${photos.length}, minmax(0, 1fr)); }
@media (max-width: 48rem) { .photos { grid-column: 1; grid-template-columns: minmax(0, 1fr); } }
`}` : '')
}

export const publicPictures = '/picture/'
/** The logo stands above the heading. */
export const logoMark = (look: Look, base = publicPictures) => look.logo ? `<div class="logo">${image(look.logo, base)}</div>
      ` : ''
/** Photos stand beside or under the text. On a phone they come after the form, which stays easy to reach. */
export const photoRow = (look: Look, base = publicPictures) => look.photos.length ? `
    <div class="photos">${look.photos.map(photo => `<div class="photo">${image(photo, base)}</div>`).join('')}</div>` : ''
