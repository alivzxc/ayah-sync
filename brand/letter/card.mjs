// The card's screens: right screen, smooth height, quick double presses, Esc.
import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const g=await b.newPage();g.on('pageerror',e=>console.log('ERR',e.message));await g.setViewport({width:900,height:640,deviceScaleFactor:1.5});
await g.goto('http://localhost:5190/card?tl=gt_7_67.timeline.json&media=gt_7_67.mp3&t=24');
await g.waitForFunction(()=>document.getElementById('__qlt_card_host__')?.shadowRoot.querySelector('#arabic .w'));
await g.evaluate(()=>{const S=document.getElementById('__qlt_card_host__').shadowRoot;window.S=S;window.st=()=>['body','settings','how'].filter(i=>!S.getElementById(i).classList.contains('hidden')).join('+')+' '+S.querySelector('.card').offsetHeight+' gliding='+S.getElementById('panes').classList.contains('gliding');
 window.go=(id,ms=450)=>new Promise(r=>{const h=[],t0=performance.now();S.getElementById(id).click();const f=t=>{h.push(S.querySelector('.card').getBoundingClientRect().height);t-t0<ms?requestAnimationFrame(f):r({state:st(),frames:h.length,biggestStep:Math.max(...h.slice(1).map((x,i)=>Math.abs(x-h[i]))).toFixed(0),path:h.filter((_,i)=>i%4===0).map(Math.round).join(' ')})};requestAnimationFrame(f)})});
const o=async(id)=>console.log(id,JSON.stringify(await g.evaluate(i=>go(i),id)));
await o('gear');await o('howBtn');await o('back');await o('back');
console.log('quick',await g.evaluate(async()=>{S.getElementById('gear').click();await new Promise(r=>setTimeout(r,90));S.getElementById('back').click();await new Promise(r=>setTimeout(r,90));S.getElementById('gear').click();await new Promise(r=>setTimeout(r,60));S.getElementById('howBtn').click();await new Promise(r=>setTimeout(r,600));return st()}));
await g.keyboard.press('Escape');await new Promise(r=>setTimeout(r,450));console.log('esc',await g.evaluate(()=>st()));
await g.keyboard.press('Escape');await new Promise(r=>setTimeout(r,450));console.log('esc',await g.evaluate(()=>st()));
await g.evaluate(()=>{S.getElementById('gear').click();S.host.getAnimations;const all=S.getAnimations();all.forEach(a=>{a.pause();a.currentTime=70})});await g.screenshot({path:'brand/letter/src/k0.png'});
await b.close();
