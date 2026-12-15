export const thread=`
.thread{position:relative;--axis:45.7%;--gutter:clamp(30px,3.6vw,52px)}
.thread:before{content:"";position:absolute;width:3px;left:var(--axis);top:0;bottom:160px;background:var(--ink);transform:translateX(-50%)}
.scene,.move{display:grid;grid-template-columns:var(--axis) 1fr;align-items:center;min-height:602px}
.point{text-align:right;padding-right:var(--gutter)}
h2{font-size:min(4.5vw,65px);line-height:1.02}
.point p{font-size:20px;max-width:395px;margin-left:auto}
.proof,.move>div{margin-left:var(--gutter);position:relative;width:calc(100% - var(--gutter) - 30px);font-size:clamp(16px,1.4vw,20px)}
.day{position:relative;margin-bottom:14px;color:var(--ink);font-size:22px;font-weight:780}
.day:before{content:"";width:14px;height:14px;background:#bce15e;border:5px solid white;outline:3px solid var(--ink);position:absolute;left:calc(-1 * var(--gutter));top:calc(100% + 15px);transform:translate(-50%,-50%);border-radius:50%}
.source,.fix,.import{padding:4.4% 5% 6%}
.source .row span,.phone>div:first-child{background:#f4f6f7;padding:.36em .75em;border-radius:10px;flex:1;font-size:.93em}
.source strong{font-size:1.78em;line-height:1.1;letter-spacing:-.012em;margin:.7em 0 .48em}
.source mark{display:block;width:94%;position:relative;background:#e5facf;padding:.45em .65em;font-size:.95em;border-radius:8px}
.source mark:after{content:"";position:absolute;left:100%;top:50%;width:6%;height:151px;border-top:2px solid var(--ink);border-right:2px solid var(--ink);border-radius:0 12px 0 0}
.source mark:before{content:"";position:absolute;width:9px;height:9px;right:-4px;top:calc(50% - 4px);background:var(--ink);border-radius:100%}
.trial{display:inline-block;background:var(--ink);color:white;border-radius:9px;padding:.56em 1em;margin-top:1.32em;font-weight:650}
.citation,.verified{width:fit-content;padding:.65em 1em;position:absolute;right:-4%;bottom:-1.6em;border-radius:12px;border-color:#c6d0cf;font-size:.92em}
.citation .cursor,.verified .cursor{left:68%;top:120%}
.scene:has(.phone){min-height:710px}
.phone{max-width:332px;min-height:501px;margin:0 auto;padding:23px 18px;border-radius:40px;border:10px solid #20262c;transform:rotate(5deg);font-size:18px;box-shadow:0 18px 25px -10px #0b3a2b33}
.phone>div:first-child{font-size:15px;text-align:center;padding-inline:3px}
.phone strong{font-size:39px;letter-spacing:-.012em;line-height:.99;margin:46px 0 20px;font-weight:850}
.phone p{color:var(--gray);line-height:1.33}
.phone .trial{width:100%;text-align:center}
.verified{right:30%;bottom:34px;white-space:nowrap;transform:rotate(-7deg);font-weight:650;font-size:17px}
.verified svg{color:#217d36;stroke-width:3}
.fix{max-width:550px;padding-bottom:5%}
.fix>div{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-bottom:1em;font-size:1.18em}
.fix .chip{margin-left:auto;font-size:.72em}
.fix b,.count p{position:relative}
.fix .cursor{left:107%;top:155%}
.fix small{color:#485365;font-size:.83em}
.warning{color:#89330b;background:#ffede4}
.count{display:grid;grid-template-columns:1fr 1fr;max-width:560px}
.count>div{padding:9% 11%;color:var(--gray)}
.count .row{grid-column:1/-1;justify-content:space-between;padding:4% 5%;border-bottom:1px solid var(--line);color:#111;font-weight:700;font-size:1.17em}
.count .row span{font-size:.9em;color:var(--gray);font-weight:400}
.count strong{display:inline;font-size:3.9em;line-height:1.22;letter-spacing:-.012em;font-weight:850}
.count>div:last-child{background:#f0fcf5;border-radius:0 0 18px}
.count .cursor{top:94%;left:58%}
.move{min-height:330px}
.move img{justify-self:end;position:relative;right:-1px;transform:translateX(50%)}
.move>div{margin-left:110px;width:calc(100% - 115px)}
.import{padding-bottom:54px}
.import b{font-size:1.24em;letter-spacing:-.025em;margin-bottom:18px}
.import .chip{font-size:.9em}
.terminal{position:relative;background:#101b1a;color:#fbfffe;padding:18px 18px 18px 24px;display:flex;align-items:center;gap:16px;justify-content:space-between;border-radius:16px;box-shadow:var(--shadow);margin:-28px 0 0 -25px;overflow-wrap:normal}
.terminal code{font:14px/1.55 ui-monospace,monospace;text-wrap:balance;min-width:0}
.terminal code span{white-space:nowrap}
.terminal button{flex:none;white-space:nowrap;border:1px solid #a8c7ba;padding:10px 14px;border-radius:9px;background:transparent;color:white;cursor:pointer;font:600 15px Outfit,sans-serif}
.terminal button:hover{background:var(--ink)}
.close{text-align:center;padding:60px 0 84px}
.close h2{font-size:clamp(54px,6.5vw,92px)}
.close p{max-width:none}.close .go{justify-content:center}
.note{text-align:center;font-size:15px;color:var(--gray);margin-bottom:20px}
@media(max-width:1060px){
 .move>div{margin-left:82px;width:calc(100% - 82px)}.import .row{flex-wrap:wrap}
 .terminal{margin-left:-10%}.count .cursor{left:42%}
 .verified{right:5%}
}
@media(max-width:840px){
 .thread{--axis:calc(24px - 3.7vw);--gutter:22px}
 .thread{display:grid;grid-template:repeat(5,auto)/minmax(0,1fr)}
 .thread:before{grid-row:1/5;bottom:0}
 .move{position:relative}.move:before{content:"";position:absolute;left:-23.5px;top:-1px;height:38px;width:56px;border-top:3px solid var(--ink);border-right:3px solid var(--ink);border-radius:0 14px 0 0}.scene,.move{display:block;padding:54px 0 68px;margin-left:calc(var(--axis) + var(--gutter));min-height:0}
 .point{text-align:left;padding:0}
 h2{font-size:clamp(38px,12vw,60px)}
 .point p{font-size:18px;margin:15px 0 32px}
 .proof,.move>div{width:100%;margin:0}
 .day{font-size:17px}.day:before{top:50%;border:3px solid white;width:11px;height:11px;outline-width:2px}
 .paper{border-radius:14px}
 .source{padding:16px 14px 40px}.source .row{gap:5px}.source .row span{font-size:13px;padding-inline:5px;overflow-wrap:anywhere}
 .source strong{font-size:24px}.source mark{font-size:16px}.source .chip{padding:5px 10px}
 .citation,.verified{right:0;font-size:14px;padding:.6em;gap:6px}
 .citation svg,.verified svg{width:18px}
 .citation .cursor,.verified .cursor{left:auto;right:6%}
 .phone{width:88%;max-width:296px;transform:rotate(3deg);margin-top:24px;border-width:8px;padding:19px 13px;min-height:468px}
 .phone strong{font-size:34px;margin-top:32px}.phone>div:first-child{font-size:13px;overflow-wrap:anywhere}
 .verified{right:0;bottom:27px}
 .fix{padding:18px 13px 24px}.fix>div{font-size:17px}.fix .chip{font-size:13px}
 .fix .cursor{left:72%;top:165%}.fix small{font-size:13px;gap:4px}
 .count .cursor{left:auto;right:1px;top:173%}.count>div{padding:13px}.count>div:last-child{padding-bottom:45px}.count strong{font-size:3.1em}
 .move{padding:30px 0 0}.move img{justify-self:start;transform:none;display:block;right:auto;margin:0 0 18px -21px;width:108px;height:175px}
 .import b{font-size:18px}.import .row{gap:6px}.import .chip{font-size:13px}
 .terminal{padding:14px;margin:-32px 5px 0 -7px;gap:8px;flex-wrap:wrap}.terminal code{font-size:13px}
 .close h2{font-size:44px}.close p{font-size:18px}.close{padding-bottom:58px}
}
`
