import { thread } from './thread'
export const styles=`
main{max-width:1440px;margin:auto;padding:0 3.7%;overflow:clip}
.hero{display:grid;grid-template-columns:41.5% 58.5%;align-items:center;min-height:min(56vw,810px);padding-bottom:1.5%}
h1,h2{font-weight:790;letter-spacing:-.012em;line-height:.99;color:#050609}
h1{font-size:min(5.3vw,76px)}
h1 span,h2 span{display:inline-block;padding-right:.05em;color:transparent;background:linear-gradient(105deg,var(--ink),#13886c 81%,#1a987b);background-clip:text}
h1 span{display:block;font-size:1.2em}
.pitch p,.point p,.close p{color:var(--gray);line-height:1.42;margin-top:1.1em;font-size:clamp(18px,1.68vw,24px);max-width:94%}
.alt{font-size:clamp(14px,1.15vw,17px);margin-top:1.45em}
.go{display:flex;align-items:center;gap:min(2.1vw,31px);flex-wrap:wrap;margin-top:30px;font-size:clamp(16px,1.25vw,19px);color:#303749}
.collage{position:relative;aspect-ratio:1.09;font-size:min(1.32vw,19px);color:#333d50}
.paper,.phone{background:#fff;border:1px solid var(--line);border-radius:19px;box-shadow:var(--shadow);position:relative}
.collage .paper{position:absolute}
.row,.cursor,.report-head,.citation,.verified,.period{display:flex;align-items:center;gap:.75em}
.row svg,.verified svg,.citation svg{flex-shrink:0}
.tile{display:grid;place-items:center;background:#eeedff;width:2.65em;height:2.65em;border-radius:12px;color:#191d29}
.report{width:100%;top:25%;padding:3.2% 2.9% 9%;transform:rotate(-1.45deg)}
.report-head{font-size:1.24em;font-weight:550;line-height:1.2;padding:0 .6em;color:#14151b}
.google{font:900 1.6em Arial;background:conic-gradient(from -42deg,#dc3b2e 25%,#377ee6 25% 50%,#239456 50% 72%,#e9a000 72% 90%,#dc3b2e 90%);background-clip:text;color:transparent}
.period{margin-left:auto;border:1px solid #d1dae0;border-radius:30px;font-size:.73em;font-weight:400;padding:.45em 1em}
.period svg{width:1.1em;height:1.1em}
.dots{letter-spacing:.12em;font-size:.8em}
table{width:100%;border-spacing:0;margin-top:1.4em}
th,td{height:2.5em;text-align:center;font-weight:500}
th{border-bottom:1px solid var(--line)}
td{border-top:1px solid #edf1f3}
th:first-child,td:first-child{width:46%;text-align:left;padding-left:1em}
th:last-child,td:last-child{width:16%}
td i{display:inline-block;background:#e0e4e9;width:51%;height:.78em;border-radius:10px}
td:first-child i{width:70%}
tr:nth-child(even) i{width:55%}
.picked td{position:relative;background:#dff9e9;color:#0a1714;font-weight:600;border:0}
.picked td:first-child{border-radius:10px 0 0 10px}
.picked td:last-child{border-radius:0 10px 10px 0}
.picked mark{background:none;color:inherit}
.cursor{position:absolute;top:115%;left:34%;padding:.34em 1em .34em .8em;line-height:1;gap:.4em;border:1px solid #bfdfcc;box-shadow:0 5px 14px #08391e18;border-radius:25px;color:var(--ink);background:#e2fbe8;font:600 clamp(13px,1.22vw,18px)/1 Outfit,sans-serif;letter-spacing:normal;z-index:2}
.cursor svg{position:absolute;left:-1.12em;top:-.95em;filter:drop-shadow(0 2px 2px #0002)}
.cursor img{height:1.72em;width:1.1em}
.quote{top:2%;left:2.7%;width:54.7%;padding:2.8% 3.2%;transform:rotate(-4.2deg)}
.quote blockquote{font:italic 1.53em/1.27 Georgia,serif;letter-spacing:-.025em;color:#101218;margin-bottom:.4em;text-align:center}
.quote span{font-size:.81em;display:block;text-align:center}
.pr{width:42%;right:-2.6%;top:5%;padding:2.4%;font-size:.92em;transform:rotate(5deg)}
.pr b,.sample strong,.source strong,.phone strong,.count strong{color:#0c1013;display:block}
.pr b{display:inline}
.chip{display:inline-block;background:#def9e5;color:#084f32;padding:.28em .82em;border-radius:24px;line-height:1.26}
.pr .chip{margin:.65em 0 0 5%;font-size:.92em}
.sample{bottom:0;left:4%;width:69%;padding:2.5% 4%;transform:rotate(-2deg)}
.sample strong{font-size:1.39em;letter-spacing:-.02em;line-height:1.25;margin:.4em 0}
.sample>span{display:inline-block;background:#eff0f3;padding:.23em 1em;border-radius:24px}
figcaption{position:absolute;bottom:3%;right:0;font-size:14px;color:#465c53}
@media(max-width:1190px){
 .go{gap:18px}.launch{padding:11px 22px;font-size:17px}
 .hero{min-height:610px}.collage{font-size:1.36vw}
 .quote span{font-size:13px}.pr{font-size:14px}.pr .chip{font-size:13px}.period{font-size:13px}
 figcaption{bottom:-5%}.sample{bottom:-2%}
}
@media(max-width:960px){
 .hero{display:block;padding:45px 0 64px}.pitch,.collage{width:min(100%,720px);margin:auto}
 h1{font-size:clamp(55px,9.1vw,82px)}.pitch p{font-size:21px}
 .collage{margin-top:40px;font-size:clamp(14px,2.2vw,18px)}
 .alt{font-size:16px}.sample{bottom:0}
}
@media(max-width:680px){
 .hero{padding:10px 0 35px}.pitch{padding:0 5px}
 h1{font-size:clamp(47px,14.2vw,75px);line-height:.99;max-width:11ch}
 h1 span{font-size:1.06em}.pr,.quote,.sample,.dots,tbody tr:not(.picked){display:none}
 .pitch p{font-size:17px;line-height:1.29;max-width:100%;margin-top:18px}
 .alt{font-size:14px;line-height:1.3;margin-top:12px}
 .go{justify-content:space-evenly;gap:10px;margin-top:18px}
 .launch{width:100%;font-size:20px}
 .collage{aspect-ratio:auto;font-size:13px;margin-top:24px}
 .collage .report{position:relative;transform:none;border-radius:13px;padding:10px 6px 19px}
 .report-head{font-size:15px;gap:6px;padding-inline:5px}.period{padding:.4em .55em}.period svg{display:none}
 table{margin-top:6px}.picked td{font-size:13px}
 th:first-child,td:first-child{padding-left:6px;width:44%}
 .picked .cursor{left:auto;right:8px;top:120%;font-size:13px}
 .cursor svg{width:18px;height:22px}
 figcaption{position:static;font-size:13px;margin:8px}
}
${thread}`
