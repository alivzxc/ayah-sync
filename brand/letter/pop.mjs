// The popup's How it works: slides in and out smoothly.
import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const g=await b.newPage();g.on('pageerror',e=>console.log('ERR',e.message));await g.setViewport({width:340,height:600});await g.goto('http://localhost:5190/popup?view=idle&ver=0.4.0');await new Promise(r=>setTimeout(r,1500));
const run=s=>g.evaluate(async s=>{document.querySelector(s).click();const x=[],t=performance.now();await new Promise(r=>{const f=()=>{const h=document.querySelector('.how');x.push(h?Math.round(h.getBoundingClientRect().left):'gone');performance.now()-t<450?requestAnimationFrame(f):r()};requestAnimationFrame(f)});return x.length+' frames: '+x.filter((_,i)=>i%4===0).join(' ')},s);
console.log('open',await run('#howBtn'));console.log('back',await run('.how-back'));await b.close();
