// node export.mjs -> SVGs, ../logo.html, and big.html/small.html (screenshotted for the PNG icons)
import { writeFileSync, readFileSync } from 'node:fs'; import { icon, bare, COL } from './mark.mjs';
const sz=(s,n)=>s.replace('<svg',`<svg width="${n}" height="${n}"`);
writeFileSync('ayah-sync-icon.svg',icon(false)); writeFileSync('ayah-sync-icon-small.svg',icon(true));
writeFileSync('ayah-sync-mark.svg',bare(COL.onLight)); writeFileSync('ayah-sync-mark-on-dark.svg',bare(COL.onDark)); writeFileSync('ayah-sync-mark-black.svg',bare(COL.black));
for (const [n,o] of [['big',false],['small',true]]) writeFileSync(n+'.html',`<body style="margin:0;background:transparent">${sz(icon(o),1024).replace('<svg','<svg style="display:block"')}</body>`);
const font=readFileSync('../../public/fonts/figtree.woff2').toString('base64');
const lock=(c,col,n)=>`<div class="lock" style="color:${col};font-size:${n}px">${sz(bare(c),Math.round(n*1.12))}<span>Ayah Sync</span></div>`;
const tb=(bg,fg,t)=>`<div class="tb" style="background:${bg};color:${fg}"><span class="om" style="background:${t}">youtube.com/watch</span>${sz(icon(true),16)}<i style="background:${fg}"></i><i style="background:${fg}"></i></div>`;
writeFileSync('../logo.html',`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Ayah Sync logo</title><style>
@font-face{font-family:Fig;src:url(data:font/woff2;base64,${font});font-weight:300 900}
*{box-sizing:border-box}body{margin:0;background:#e9e5db;font:15px/1.5 Fig,sans-serif;color:#16171a}
.g{display:grid;grid-template-columns:repeat(6,1fr);gap:12px;padding:12px;max-width:1240px;margin:auto}
.g>div{border-radius:20px;background:#fffefb;min-height:250px;display:grid;place-items:center;position:relative;padding:44px 24px 24px}
.g p{position:absolute;left:20px;top:16px;margin:0;font-size:13px;opacity:.65}
.s3{grid-column:span 3}.s2{grid-column:span 2}.s6{grid-column:span 6}
.lock{display:flex;align-items:center;gap:.36em;font-weight:600;letter-spacing:-.035em;line-height:1;white-space:nowrap}
.r{display:flex;align-items:flex-end;gap:22px;flex-wrap:wrap;justify-content:center}
.tb{display:flex;align-items:center;gap:14px;padding:9px 14px;border-radius:12px;width:min(300px,100%);margin:6px 0}.om{flex:1;border-radius:99px;padding:5px 14px;font-size:12px}.tb i{width:14px;height:14px;border-radius:4px;opacity:.3}

.g>.band{min-height:170px;background:linear-gradient(#fffdf6 0 74px,#0a6638 74px 98px,#fffdf6 98px 103px,#d3a94f 103px 115px,#fffdf6 115px 120px,#2f86c1 120px 127px,#fffdf6 127px)}@media(max-width:760px){.s3,.s2{grid-column:span 6}}
</style><div class="g">
<div class="s3" style="min-height:420px;background:#0a6638;color:#fff"><p>Mark</p>${sz(bare(COL.onDark),250)}</div>
<div class="s3" style="min-height:420px"><p>App icon</p>${sz(icon(false),240)}</div>
<div class="s3"><p>Logo on light</p>${lock(COL.onLight,'#13241b',58)}</div>
<div class="s3" style="background:#0e2118;color:#fff"><p>Logo on dark</p>${lock(COL.onDark,'#fffdf6',58)}</div>
<div class="s6 band"><p>Livery line</p></div>
<div class="s2"><p>Chrome toolbar, actual size</p><div>${tb('#fff','#444','#eef0f3')}${tb('#2b2c2f','#ddd','#1d1e20')}</div></div>
<div class="s2"><p>128, 48, 32, 16 px</p><div class="r">${sz(icon(false),128)}${sz(icon(false),48)}${sz(icon(true),32)}${sz(icon(true),16)}</div></div>
<div class="s2"><p>One colour</p>${sz(bare(COL.black),130)}</div>
</div></html>`);
