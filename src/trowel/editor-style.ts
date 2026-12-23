export const editorStyle = `
select[name=observationId]{text-overflow:ellipsis;align-items:center}
select[name=observationId]>button{display:contents;background:transparent;color:inherit;font:inherit}
select[name=observationId] selectedcontent{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
select[name=observationId],select[name=observationId]::picker(select){appearance:base-select}
select[name=observationId]::picker(select){width:anchor-size(width);max-width:calc(100vw - 32px);border:1px solid var(--edge);border-radius:7px;color:var(--fir)}
select[name=observationId] option{min-height:44px;padding:8px;white-space:normal;overflow-wrap:anywhere}
select[name=observationId] option:focus-visible{outline-offset:-3px}
select[name=observationId] option:checked{background:var(--mint)}
.progress{display:flex;align-items:center;justify-content:center;list-style:none;margin:0 auto 22px;padding:0;gap:14px;counter-reset:stage}
.progress li{display:flex;align-items:center;gap:7px;counter-increment:stage;padding:7px 14px;border-radius:20px;font-weight:600}
.progress li:before{content:counter(stage);display:grid;place-items:center;background:white;border:1px solid var(--edge);border-radius:50%;width:24px;height:24px;font-size:14px}
.editor{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:22px;align-items:start}
.step+.step{border-top:1px solid var(--line)}
.step h2 button{width:100%;justify-content:start;font-size:19px;gap:14px;padding:12px 6px;background:white;color:var(--fir);text-align:left}
.step h2 i{font:600 14px/1 system-ui;color:#426a59}
.step h2 [aria-expanded=true]{background:var(--band)}
.panel{margin:18px 4px}
.next{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.next button{order:-1}
#chosen,[data-record]{background:#f0f9f5;padding:14px;border-radius:9px;margin-bottom:12px}
#chosen b,[data-record] b{display:block;font-size:18px;margin-bottom:8px}
#discovery{background:var(--mint);justify-self:start;padding:4px 10px;border-radius:5px}
#address-error,#question-error{color:#962b1d}
.intent{display:grid;gap:12px}
input[readonly],textarea[readonly]{background:#f4f9f7}
fieldset.actions label{display:flex;align-items:center;gap:8px;min-height:44px}
input[type=radio],.tick input{width:20px;height:20px;min-height:0;accent-color:var(--fir)}
.tick{display:flex;align-items:center;gap:8px;min-height:44px}
.sizes{display:flex;gap:6px}.sizes button{font-size:14px}
.sizes [aria-pressed=true]{background:var(--mint);border-color:var(--fir);color:var(--fir)}
aside.recap{position:sticky;top:18px}
.sample-page{width:100%;overflow:hidden;border-radius:12px}
.sample-page iframe{display:block;border:none;margin:auto;pointer-events:none}
@media(max-width:820px){
 .editor{grid-template-columns:100%}
 aside.recap{position:static}
 .progress{justify-content:space-between;gap:2px}
 .progress li{flex-direction:column;padding:6px;font-size:13px;gap:3px;text-align:center}
 .panel{margin:14px 0}.next button{width:100%}
}
`
