import branding from '../branding.json' with { type: 'json' }
export const style = `
*{box-sizing:border-box}
:root{--fir:${branding.primaryColor};--paper:#fafbf6;--line:#d5dfd5;--leaf:#99c94b;--mint:#e0f1db;color:#173e32;background:var(--paper);font:16px/1.5 "Avenir Next",system-ui,sans-serif}
body{margin:0}
main,nav{width:min(1200px,92%);margin:auto}
nav,header,.actions,.spread{display:flex;align-items:center;gap:18px;flex-wrap:wrap}
nav{padding:19px 0;border-bottom:1px solid var(--line)}
.logo{display:flex;align-items:center;gap:9px;font-weight:760;letter-spacing:-1.1px;font-size:24px;text-decoration:none}
nav span{color:#537063;font-size:14px}
nav .end{margin-left:auto}
a{color:var(--fir);text-underline-offset:.2em}
a:hover{color:#33691b}
main{padding-bottom:72px}
header{padding:42px 0 30px;justify-content:space-between;align-items:end}
h1,h2,h3,p,dl{margin:0}
h1,h2,.serif{font:normal clamp(32px,4.5vw,59px)/1.1 Georgia,serif;letter-spacing:-.04em;text-wrap:balance}
h1{max-width:25ch}
h2{font-size:30px}
h3{font-size:17px}
small,.sub,dt{color:#557066;font-size:14px}
.eyebrow{font-size:11px;text-transform:uppercase;font-weight:740;letter-spacing:.13em;margin-bottom:10px}
.grid{display:grid;grid-template-columns:1fr 1.65fr 1fr;gap:24px;align-items:start}
section,aside,article,form,label{min-width:0}
section,aside,article{border-top:2px solid var(--fir);padding:18px 0;display:grid;gap:18px;overflow-wrap:anywhere}
article{border:1px solid var(--line);border-radius:9px;background:white;padding:26px;box-shadow:0 5px 10px ${branding.primaryColor}05}
strong,b{font-weight:650}
.spread{justify-content:space-between;gap:10px}
form{margin:0}
.stack{display:grid;gap:16px}
label{font-size:14px;font-weight:570;display:grid;gap:6px}
input,textarea,select{border:1px solid #b3c5b9;line-height:1.4;font-family:inherit;font-size:16px;font-weight:400;padding:10px;width:100%;background:#fff;color:inherit;border-radius:5px}
textarea{resize:vertical;min-height:104px;line-height:1.5}
button,.button{display:inline-flex;align-items:center;justify-content:center;line-height:1.3;font-family:inherit;font-size:15px;font-weight:620;background:var(--fir);color:white;padding:11px 16px;border:1px solid transparent;border-radius:6px;cursor:pointer;text-decoration:none;min-height:44px}
button:hover,.button:hover{background:#23654b;color:white}
.secondary{background:transparent;color:var(--fir);border:1px solid #acbfb1}
:focus-visible{outline:3px solid #458502;outline-offset:3px}
.metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;font-variant-numeric:tabular-nums}
dd{margin:0;font-size:26px;font-weight:550;letter-spacing:-.04em}
.goal{padding:19px;background:var(--mint);border-radius:7px;display:grid;gap:12px}
.goal .serif{font-size:27px}
.check{border-left:4px solid var(--leaf);padding:4px 0 4px 12px}
.history{margin-top:32px;gap:0}
.item{padding:17px 0;border-bottom:1px solid var(--line)}
iframe{display:block;width:100%;height:510px;border:1px solid var(--line);background:#fff;border-radius:4px}
summary{cursor:pointer;font-weight:600}
details[open]>summary{margin-bottom:16px}
code{font-size:13px}
.note{padding:14px 19px;border-radius:6px;background:#fff0d5;color:#6b3b10}
@media(max-width:900px){.grid{grid-template-columns:1fr 1fr}.grid>article{grid-row:2;grid-column:1/-1}}
@media(max-width:620px){nav{gap:10px;padding:14px 0}nav span{display:none}nav a{font-size:14px}header{padding:26px 0;gap:16px}.grid{display:flex;flex-direction:column;gap:18px}.grid>*{width:100%}article{padding:18px}.actions{gap:10px}iframe{height:420px}h2{font-size:25px}.history{margin-top:12px}button,.button{padding:10px 13px}}
`
