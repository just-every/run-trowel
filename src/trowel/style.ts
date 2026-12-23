import branding from '../branding.json' with {type:'json'}
export const style=`
@font-face{font-family:Outfit;src:url('/fonts/outfit/outfit-latin-wght-normal.woff2') format('woff2');font-weight:100 900;font-display:swap}
*{box-sizing:border-box}
:root{--fir:${branding.primaryColor};--mint:#ddf7e8;--line:#d6e1dd;--edge:#73887f;--band:linear-gradient(100deg,#d6faea,#e7fac5);font:15px/1.45 system-ui,sans-serif;color:#132d26;background:#f2f9f6}
body,h1,h2,h3,p,dl,dd,form,blockquote,fieldset{margin:0}
[hidden]{display:none!important}
main{width:min(1380px,96%);margin:0 auto;padding-bottom:60px;overflow-wrap:anywhere}
main:focus{outline:none}
a{color:var(--fir);font-weight:590;text-underline-offset:3px}
a:hover{text-decoration:underline;color:#146441}
a svg{vertical-align:middle}
section,article,aside,form,div,label,fieldset{min-width:0}
header,.actions,.spread,.tabs,.top,.logo,.tools,.pair{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header,.spread{justify-content:space-between}
header{padding:30px 0 24px}
h1,.logo,.hero-title{font:780 clamp(35px,3.5vw,52px)/1.05 Outfit,system-ui,sans-serif;letter-spacing:-.012em;color:var(--fir)}
h2{font-size:21px;letter-spacing:-.025em}h3{font-size:17px}
small,dt,.sub{font-size:14px;color:#455f56}
button,.button,summary{cursor:pointer}
button,.button{display:inline-flex;align-items:center;justify-content:center;gap:6px;background:var(--fir);border:1px solid transparent;color:white;padding:10px 16px;font:620 15px/1.3 system-ui;border-radius:8px;min-height:42px;text-decoration:none}
.secondary{color:var(--fir);background:white;border-color:var(--edge)}
button:hover,.button:hover{background:#196044;color:white;text-decoration:none}
:focus-visible{outline:3px solid #16744e;outline-offset:3px}
input,select,textarea{font:400 16px/1.35 system-ui;width:100%;min-width:0;min-height:44px;padding:9px 11px;border:1px solid var(--edge);background:white;color:#132d26;border-radius:7px}
input:focus,select:focus,textarea:focus{outline:2px solid var(--fir);outline-offset:-2px}
textarea{min-height:100px;resize:vertical}fieldset{border:0;padding:0}
label{display:grid;gap:6px;font-weight:600}
summary{font-weight:640;padding:9px 0}details[open]>summary{margin-bottom:6px}
.skip{position:absolute;transform:translateY(-130%);background:white;padding:12px;z-index:10}
.skip:focus{transform:none}
.top{padding:14px max(2%,calc(50% - 690px));background:white;border-bottom:1px solid var(--line);gap:26px;position:relative;z-index:3}
.top a{text-decoration:none}
.logo{font-size:26px;gap:7px;flex-wrap:nowrap;overflow-wrap:anywhere;max-width:320px}
.logo small{display:block;font:400 13px/1.45 system-ui;letter-spacing:normal}
.tabs{gap:4px}
.tabs a{display:inline-flex;align-items:center;min-height:42px;padding:7px 14px;border-radius:16px;text-decoration:none}
.tabs a:hover,.more a:hover{background:#ebf7f1}
.tabs [aria-current],.selected{background:var(--band)}
.tools{margin-left:auto}
.more{position:relative}
.more summary,.x{display:grid;place-items:center;border-radius:8px;padding:0;width:42px;height:42px;border:1px solid var(--edge);font:24px/1 system-ui;color:var(--fir);text-decoration:none}
.more summary::-webkit-details-marker{display:none}
.more[open]>summary{margin:0;background:var(--mint)}
.more>div{position:absolute;right:0;top:49px;width:226px;padding:6px;border-radius:12px;border:1px solid var(--line);background:white;box-shadow:0 10px 30px #153e3420;z-index:4}
.more a{display:block;padding:12px;border-radius:6px;font-size:14px}
.more button{width:100%}
[data-tip]{position:relative}
[data-tip]::after{content:attr(data-tip);position:absolute;top:108%;right:0;width:max-content;z-index:6;pointer-events:none;background:#16382e;color:white;font:500 13px system-ui;padding:6px 10px;border-radius:6px;visibility:hidden}
[data-tip]:hover::after{visibility:visible;transition-delay:.3s}
[data-tip]:focus-visible::after{visibility:visible}
.more[open] summary::after{display:none}
.stack{display:grid;gap:16px;align-content:start}
.card,article{background:white;border-radius:15px;border:1px solid var(--line);padding:22px;box-shadow:0 3px 10px #092d2205}
.item+.item{border-top:1px solid var(--line)}
.item{padding:16px 0}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.rows{display:grid;grid-template-columns:minmax(90px,auto) 1fr;gap:5px 16px;font-size:14px}
.rows dd{font-weight:520}
.pill{display:inline-block;background:#e4f5e5;color:#164b35;font-size:13px;line-height:1.35;padding:5px 10px;border-radius:18px;font-weight:590}
.amber{background:#fff0d4;color:#7c420d}
.goal{background:#eff9f3;border-radius:10px;padding:16px}
code{font-size:13px}
@media(max-width:1160px){.tabs{order:3;width:100%}.top{gap:8px}.tabs a{font-size:14px;padding:6px 10px}}
@media(max-width:760px){
 main{width:calc(100% - 28px)}.top{padding:10px 14px}.logo{font-size:23px;max-width:52%}
 .logo small{font-size:13px}.logo img{width:30px;height:30px}.tools{gap:7px}
 .tabs{gap:3px}.tabs a{padding:5px 8px;min-height:38px}
 .card,article{padding:16px}.actions{gap:9px}button,.button{padding:10px 12px}
 header{padding:20px 0 16px}.pair{grid-template-columns:100%}
 .more>div{right:-80px}.rows{grid-template-columns:100px 1fr;gap:6px 10px}
}
`
