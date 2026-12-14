export const reviewStyle = `
.toolbar,.toolbar form,.toolbar label,.identity,.comparison,.status{display:flex;align-items:center;gap:14px}
.toolbar{padding:20px 0;flex-wrap:wrap}
.toolbar form{flex:1;min-width:min(100%,260px);gap:8px}
.toolbar label{flex:1;gap:8px}
.toolbar a,.toolbar button,.toolbar label>span{white-space:nowrap}
.toolbar select{text-overflow:ellipsis;align-items:center}
.toolbar select>button{display:contents;color:inherit;font:inherit;white-space:normal}
.toolbar selectedcontent{font-size:14px}
.toolbar selectedcontent span span{display:none}
.toolbar select,.toolbar select::picker(select){appearance:base-select}
.toolbar select::picker(select){max-width:calc(100vw - 32px);border:1px solid var(--edge);border-radius:7px;color:var(--fir)}
.toolbar option{min-height:44px;padding:8px;white-space:normal;overflow-wrap:anywhere}
.toolbar option:focus-visible{outline-offset:-3px}
.toolbar option:checked{background:var(--mint)}
#pending{order:1;flex-basis:100%;font-weight:600}
#pending:empty{display:none}
.toolbar .actions{gap:18px;margin-left:auto}
.identity{font-size:14px;gap:12px}
.identity span{background:var(--mint);padding:6px 10px;border-radius:5px;font-weight:600}
.comparison{border-block:1px solid var(--line);padding:14px 8px;margin-bottom:18px;justify-content:space-between}
.review dl{display:grid;grid-template-columns:190px minmax(0,1fr);align-items:baseline;row-gap:5px;flex:1;min-width:0}
.review dt,.review dd{font-size:17px;letter-spacing:normal;color:inherit}
.review dd{font-weight:550}
.status{gap:32px;font-size:17px}
.status span,.status b{border-left:1px solid var(--line);padding:4px 18px 4px 32px}
.match::before{content:"";display:inline-block;width:14px;height:7px;border:solid var(--fir);border-width:0 0 3px 3px;transform:rotate(-45deg);margin:0 12px 4px 0}
.match{background:linear-gradient(var(--mint),var(--mint)) no-repeat 25px center/32px 32px}
.review iframe{border:0;border-radius:8px;height:540px}
.evidence{border-block:1px solid var(--line);margin:18px 0}
.evidence summary{font-size:21px;min-height:54px;gap:12px}
.evidence[open]>summary{margin:0}
.evidence dl{padding-left:24px;row-gap:0;align-items:center;grid-template-columns:220px minmax(0,1fr)}
.evidence dd,.evidence dt{padding:8px 0;white-space:pre-line;font-weight:450}
.evidence dt{font-weight:600}
.evidence dd:has(a){padding:0}
.evidence a{max-width:100%}
.evidence svg{flex:none}
@media(max-width:980px){
 .comparison{align-items:start;flex-direction:column}
 .status b:first-child,.status span:first-child{padding-left:0;border:0;background:none}
 .identity{order:2;width:100%}
}
@media(max-width:640px){
 .toolbar{padding:12px 0;gap:8px}
 .toolbar form{min-width:0;gap:6px}
 .toolbar label{gap:0}
 .toolbar label>span{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
 .toolbar select{font-size:16px;padding:8px}
 .toolbar .button,.toolbar button{font-size:14px;padding:9px 11px}
 .toolbar .actions{order:3;width:100%;justify-content:space-between;font-size:15px}
 .identity{gap:4px;justify-content:space-between;font-size:13px;flex-wrap:wrap}
 .identity span{padding:5px}
 .comparison{padding:10px 0;margin-bottom:12px;gap:10px}
 .review dl{display:block;padding:0;max-width:100%}
 .review dt{font-size:13px;font-weight:600;padding:0}
 .review dd{font-size:16px;padding:0}
 .review dd+dt{margin-top:8px}
 .status{font-size:14px;gap:16px}
 .status span{padding:0 0 0 16px}
 .evidence{margin:12px 0;padding-bottom:6px}
 .evidence summary{font-size:18px}
}
`
