// How long the very first open of Settings blocks the page, and what costs it.
import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const one=async(label,prep)=>{const g=await b.newPage();await g.setViewport({width:900,height:640});await g.goto('http://localhost:5190/card?tl=gt_7_67.timeline.json&media=gt_7_67.mp3&t=24');
await g.waitForFunction(()=>document.getElementById('__qlt_card_host__')?.shadowRoot.querySelector('#arabic .w'));await new Promise(r=>setTimeout(r,2500));
console.log(label,await g.evaluate(async p=>{const S=document.getElementById('__qlt_card_host__').shadowRoot;if(p)S.querySelectorAll('#setLang option').forEach(o=>o.textContent='x');const t=performance.now();S.getElementById('gear').click();const sync=performance.now()-t;let worst=0,l=performance.now(),n=0;await new Promise(r=>{const f=x=>{const y=performance.now();worst=Math.max(worst,y-l);l=y;n++;y-t<600?requestAnimationFrame(f):r()};requestAnimationFrame(f)});return `click ${sync.toFixed(0)} ms, worst gap ${worst.toFixed(0)} ms, frames ${n}`},prep));await g.close()};
await one('first page',false);await one('same browser again',false);await b.close();
const b2=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
{const g=await b2.newPage();await g.setViewport({width:900,height:640});await g.goto('http://localhost:5190/card?tl=gt_7_67.timeline.json&media=gt_7_67.mp3&t=24');await g.waitForFunction(()=>document.getElementById('__qlt_card_host__')?.shadowRoot.querySelector('#arabic .w'));await new Promise(r=>setTimeout(r,2500));
console.log('no foreign names in the list',await g.evaluate(()=>{const S=document.getElementById('__qlt_card_host__').shadowRoot;S.querySelectorAll('#setLang option').forEach(o=>o.textContent='x');const t=performance.now();S.getElementById('gear').click();return (performance.now()-t).toFixed(0)+' ms'}))}
await b2.close();
