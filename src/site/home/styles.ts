import { artwork } from './artwork'

// Only the run site's root document includes this stylesheet.
export const styles = `
* { box-sizing: border-box }
:root {
  --paper: #fbf4e8;
  --ink: #24211f;
  --fir: #114937;
  --edge: max(5vw, (100vw - 1296px) / 2);
  --sans: Outfit, Arial, sans-serif;
}
body, h1, h2, p, figure { margin: 0 }
body { font: 21px/1.47 Georgia, serif; background: var(--paper); color: var(--ink) }
header, footer, nav, .brand { display: flex; align-items: center }
header, footer { justify-content: space-between; font: 500 18px var(--sans) }
header { min-height: 88px; padding-inline: var(--edge) }
footer { min-height: 104px; margin-inline: var(--edge); border-top: 1px solid #9e9384 }
a { color: inherit; text-decoration: none; text-underline-offset: .25em }
a:hover { text-decoration: underline }
a:focus-visible { outline: 2px solid var(--ink); outline-offset: 4px }
nav { gap: 32px }
nav a { display: flex; align-items: center; min-height: 44px }
.brand { font: 760 24px/1 'Avenir Next', system-ui, sans-serif; letter-spacing: -1.1px; gap: 9px; color: var(--fir) }
.run { background: var(--fir); color: white; padding: 13px 23px; border-radius: 14px; font-weight: 600 }
.narrow { display: none }

#preview { padding: 54px 0 210px }
h1, .intro { margin-inline: var(--edge) }
h1, h2, .intro, .learn, .badge, .report { font-family: var(--sans) }
h1 { font-size: clamp(46px, 5vw, 72px); letter-spacing: -.028em; line-height: 76px; font-weight: 700 }
.intro { font-size: 24px; line-height: 32px; margin-top: 14px; letter-spacing: -.012em }
.preview {
  background: #fff9ee;
  border: 1.5px solid #423a31;
  border-radius: 24px;
  width: min(760px, 88%);
  min-height: 318px;
  margin: 128px auto 0;
  padding: 30px 40px;
}
.badge { display: block; width: fit-content; font-size: 15px; font-weight: 550; line-height: 22px; padding: 4px 10px; border-radius: 7px; background: #ede3d3 }
.question { font-size: 40px; line-height: 1.14; font-weight: bold; letter-spacing: -.032em; margin: 24px 0 16px }
.preview p { font-size: 24px; line-height: 1.36; text-wrap: balance }
mark, .duration { white-space: nowrap }
mark { background: #d7eb94; color: inherit; font-weight: bold; border-radius: .19em; padding: 0 .15em }
.learn { display: block; line-height: 1.4; font-size: 18px; margin-top: 24px; text-decoration: underline; text-underline-offset: .22em; font-weight: 550 }

main > div { max-width: 1600px; margin: auto; padding-block: 80px 48px }
main > div section { margin-left: 5%; width: min(60%, 768px) }
.checks section { margin-left: auto; margin-right: 5% }
.start { padding-block: 90px }
h2 { font-size: clamp(36px, 3.2vw, 48px); font-weight: 690; letter-spacing: -.028em; line-height: 1.1; margin-bottom: 22px; text-wrap: balance }
section > div p + p { margin-top: .85em }
section + section { margin-top: 75px }
.report { font-size: 17px; margin-top: 32px; border-block: 1px solid #afa594; padding: 20px 0; line-height: 1.6 }
.report figcaption { font-size: 16px; color: #625548; margin-bottom: 10px }
.report p { margin: 0 }

@media (max-width: 1279px) {
  #preview { padding-bottom: 292px }
}
@media (max-width: 1100px) {
  #preview { padding-top: 40px }
  h1 { line-height: 1.09 }
  .intro { font-size: 21px; text-wrap: balance }
  .preview { margin-top: 122px }
  .question { font-size: 36px }
  main > div section { width: 65% }
}
@media (max-width: 767px) {
  :root { --edge: 22px }
  body { font-size: 18px; line-height: 1.48 }
  .wide { display: none }
  .narrow { display: revert }
  header, footer { font-size: 14px; min-height: 80px }
  header { padding: 0 16px }
  footer { margin: 0 16px }
  nav { gap: clamp(10px, 3.5vw, 20px) }
  .brand { font-size: 19px; gap: 5px }
  .brand img { width: 24px; height: 24px }
  .run { padding: 9px 13px; min-height: 38px; border-radius: 11px }
  #preview { padding: 24px 0 179px }
  h1 { font-size: clamp(35px, 10.25vw, 45px); line-height: 1.07 }
  .ending, .line { display: block }
  .intro { font-size: 19px; line-height: 26px; margin-top: 13px; max-width: 30ch; text-wrap: balance }
  .preview { width: min(85%, 445px); margin-top: 130px; min-height: 350px; padding: 21px 22px; border-radius: 20px }
  .badge { font-size: 14px; line-height: 20px }
  .question { font-size: 30px; line-height: 1.13; margin: 23px 0 16px; text-wrap: balance }
  .preview p { font-size: 19px; line-height: 1.41; letter-spacing: -.016em; text-wrap: pretty }
  .learn { font-size: 18px; margin-top: 20px }
  main > div { padding: 42px var(--edge) 12px }
  main > div section, .checks section { width: auto; margin-inline: 0 }
  h2 { font-size: 32px; margin-bottom: 17px }
  section + section { margin-top: 48px }
  .report { font-size: 16px; margin-top: 22px; padding: 17px 0 }
  .report figcaption { font-size: 15px }
  .start { padding-bottom: 48px }
}
@media (max-width: 370px) {
  header { padding: 0 10px }
  nav { gap: 9px }
  .run { padding-inline: 10px }
  .preview { width: 89%; padding-inline: 16px }
  .preview .ending, .line { display: inline }
}
${artwork}`
