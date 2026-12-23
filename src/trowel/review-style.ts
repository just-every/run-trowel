export const reviewStyle = `
.toolbar select{text-overflow:ellipsis;align-items:center}
.toolbar select>button{display:contents;background:transparent;color:inherit;font:inherit;white-space:normal}
.toolbar selectedcontent{font-size:14px}
.toolbar selectedcontent span span{display:none}
.toolbar select,.toolbar select::picker(select){appearance:base-select}
.toolbar select::picker(select){max-width:calc(100vw - 32px);border:1px solid var(--edge);border-radius:7px;color:var(--fir)}
.toolbar option{min-height:44px;padding:8px;white-space:normal;overflow-wrap:anywhere}
.toolbar option:focus-visible{outline-offset:-3px}
.toolbar option:checked{background:var(--mint)}
.answers,.record{display:grid;grid-template-columns:minmax(0,1.71fr) minmax(435px,1fr);gap:20px;align-items:start}
.record{margin-top:16px}
.record iframe{display:block;width:100%;min-height:220px;border:1px solid var(--line);border-radius:10px}
.record del,.record ins{display:block;padding:9px 14px;background:#ffe9e6;margin-top:4px;text-decoration:none;border-radius:6px}
.record ins{background:#e4f9e2}
.record del:before{content:"− "}.record ins:before{content:"+ "}
.filters,.toolbar form{display:flex;align-items:end;gap:8px;max-width:100%}
.filters select{width:auto;max-width:100%}.filters button{flex:none;white-space:nowrap}
.toolbar label{flex:1}
.table{padding:0;overflow:hidden;margin-top:16px}
table{width:100%;border-spacing:0;font-size:14px;font-variant-numeric:tabular-nums}
th,td{text-align:center;padding:15px 9px;border-bottom:1px solid var(--line)}
th:first-child,td:nth-child(n+5){text-align:left}
th:first-child{padding-left:16px}
thead th{overflow-wrap:normal;font-weight:650;color:#29443b}
tbody th{width:26%}
td:nth-child(5){width:21%}
td:last-child{width:17%}
tbody tr:last-child>*{border:0}
tbody tr{position:relative}
tbody tr:hover{background-color:#f1faf2}
tbody a{display:block;text-decoration:none;font-weight:660}
tbody a:after{content:"";position:absolute;inset:0}
tbody small{display:block;font-size:13px;font-weight:400;margin-top:3px}
.empty{padding:60px 20px;justify-items:center;text-align:center}
.empty h2{font-size:clamp(30px,3vw,44px)}
#details{margin-top:22px;scroll-margin:20px}
.drawer{display:grid;gap:9px;padding:15px 18px}
.drawer .actions{gap:9px;font-size:14px}
.drawer .actions button,.drawer a.button{font-size:14px;padding:9px 11px}
.drawer small,.drawer p{line-height:1.34}
.drawer .sub{font-size:13px}
.drawer .receipt a{display:inline-block;margin-left:10px}
.drawer>.spread h2{flex:1;font-size:22px;line-height:1.2}
.drawer section,.record aside section{display:grid;gap:5px;border-top:1px solid var(--line);padding-top:8px;font-size:14px}
.drawer summary{padding:4px 0}.date{white-space:nowrap}
.drawer h3,.record aside h3{text-transform:uppercase;letter-spacing:.09em;font-size:13px;color:#354f45}
blockquote{font:italic 21px/1.23 Georgia,serif;color:#16261f}
.mini{border:1px solid #cddfd6;border-radius:10px;background:#f6faf8;padding:11px;display:grid;gap:5px}
.mini b{font-size:19px;line-height:1.2}
.mini span{background:#daf1e2;padding:6px 12px;border-radius:6px;font-weight:600;justify-self:start}
.receipt{border-radius:9px;background:#eff9f3;padding:12px;font-size:14px}
.receipt a{display:block;margin-top:5px}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}.metrics dt{font-size:13px}.drawer .stack{gap:6px}
.metrics div{display:flex;flex-direction:column;justify-content:space-between;background:#f4f8f6;padding:7px;border-radius:8px}
.metrics dd{font-weight:700;font-size:23px;font-variant-numeric:tabular-nums}.metrics .unreported{font-size:14px;line-height:1.25}
#history{scroll-margin:20px}
.test table{table-layout:fixed}.test th,.test td{padding:8px 3px;font-size:13px}
.test th{overflow-wrap:anywhere}.test th:first-child{width:40%}
@media(max-width:1160px){
 .answers,.record{grid-template-columns:minmax(0,1fr) 390px;gap:13px}
 .answers .table thead{display:none}
 .answers .table tr{display:flex;flex-wrap:wrap;align-items:center;padding:12px 14px;gap:8px;border-bottom:1px solid var(--line)}
 .answers .table th,.answers .table td{width:auto;border:0;padding:0;text-align:left}
 .answers .table th{width:100%}
 .answers td[data-key]::before{content:attr(data-key)" ";font-size:13px;color:#455f56}
}
@media(max-width:870px){
 .answers,.record{display:flex;flex-direction:column;align-items:stretch}
 .chosen #details{order:-1}
 .table thead{display:none}
 .table tr{display:flex;flex-wrap:wrap;align-items:center;padding:13px;gap:8px;border-bottom:1px solid var(--line)}
 .table th,.table td{width:auto;border:0;padding:0;text-align:left}
 .table th{width:100%}.table td[data-key]::before{content:attr(data-key)" ";font-size:13px;color:#455f56}
 .metrics{grid-template-columns:repeat(2,1fr)}.drawer{padding:14px}.filters select{width:100%}
}
`
