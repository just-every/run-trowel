export const editorStyle = `
header{padding:34px 0 24px;align-items:center}
header h1{max-width:100%;font-size:clamp(40px,4.6vw,64px)}
.editor{max-width:920px;margin:auto;--indent:88px}
.step{border:0;border-bottom:1px solid var(--line);gap:0;padding:0;scroll-margin:12px}
.step h2 button{display:grid;grid-template-columns:var(--indent) 1fr auto;text-align:left;width:100%;background:white;color:var(--fir);font:650 23px/1.3 "Avenir Next",system-ui,sans-serif;padding:11px 8px;border:0;border-radius:0}
.step h2 i{font:italic 40px/1.2 Georgia,serif}
.step h2 button::after{content:"";width:10px;height:10px;border:solid;border-width:0 2px 2px 0;transform:rotate(45deg);margin-right:10px}
.step h2 [aria-expanded=true]::after{transform:rotate(225deg)}
.step:not(:first-child) [aria-expanded=true],.step h2 button:hover{background:#eff8eb}
select[name=observationId]{text-overflow:ellipsis;align-items:center}
select[name=observationId]>button{display:contents;color:inherit;font:inherit}
select[name=observationId] selectedcontent{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
select[name=observationId],select[name=observationId]::picker(select){appearance:base-select}
select[name=observationId]::picker(select){width:anchor-size(width);max-width:calc(100vw - 32px);border:1px solid var(--edge);border-radius:7px;color:var(--fir)}
select[name=observationId] option{min-height:44px;padding:8px;white-space:normal;overflow-wrap:anywhere}
select[name=observationId] option:focus-visible{outline-offset:-3px}
select[name=observationId] option:checked{background:var(--mint)}
.panel,.recap{margin:12px 8px 22px calc(var(--indent) + 8px)}
.panel,.panel .stack{gap:18px}
.panel button,.recap button{justify-self:start;font-size:17px;min-height:48px}
.next{display:flex;align-items:center;gap:22px;flex-wrap:wrap}
.next button{order:-1}
#empty-preview span{margin-left:20px}
.recap{display:grid;gap:6px;white-space:pre-line}
#title{font-size:clamp(28px,3vw,38px)}
#proposed,#composition button{margin-top:10px}
#chosen{margin-top:0}
#discovery{background:var(--mint);justify-self:start;padding:3px 10px;border-radius:5px}
#address-error,#question-error{color:#932e22}
.intent{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
input[readonly],textarea[readonly]{background:#f6f9f5}
.panel fieldset.actions label{display:flex;min-height:44px;align-items:center;gap:10px;cursor:pointer}
input[type=radio]{width:20px;height:20px;min-height:0;accent-color:var(--fir)}
input[type=radio]:focus-visible{outline-offset:2px;border-radius:50%}
@media(max-width:760px){
 header{padding:22px 0 16px}
 .editor{--indent:46px}
 .step h2 button{font-size:19px;padding:12px 0}
 .step h2 i{font:650 16px/34px system-ui;text-align:center;width:34px;background:var(--mint);border-radius:50%}
 .panel,.recap{margin:12px 0 20px}
 .intent{grid-template-columns:100%}
 .next{gap:10px}
 .next button{order:0}
 .panel button,.recap button{width:100%}
 #empty-preview span{display:block;background:var(--mint);margin:6px 0 0;padding:12px;border-radius:6px}
}
`
