// The envelope at real moments of its opening, from a recording (needs harness/serve.mjs).
import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const g=await b.newPage();g.on('pageerror',e=>console.log('ERR',e.message));await g.setViewport({width:340,height:600,deviceScaleFactor:1.5});
await g.evaluateOnNewDocument(()=>sessionStorage.setItem('qltLocal',JSON.stringify({qltLang:'en'})));
const c=await g.createCDPSession(),fr=[];c.on('Page.screencastFrame',f=>{fr.push([f.metadata.timestamp,f.data]);c.send('Page.screencastFrameAck',{sessionId:f.sessionId}).catch(()=>{})});
await g.goto('http://localhost:5190/popup?view=idle&ver=0.4.0');await c.send('Page.startScreencast',{format:'png'});
await g.waitForSelector('.lt.in');const t0=Date.now()/1000;await g.waitForSelector('.lt.read');console.log('opens after',(Date.now()/1000-t0).toFixed(2),'s, frames',fr.length);
await new Promise(r=>setTimeout(r,900));await c.send('Page.stopScreencast');
const fs=await import('node:fs');[.35,.5,.65,1.5,1.95,2.15,2.3,3.2].forEach((t,i)=>{const f=fr.reduce((a,x)=>Math.abs(x[0]-t0-t)<Math.abs(a[0]-t0-t)?x:a);fs.writeFileSync('brand/letter/src/o'+i+'.png',Buffer.from(f[1],'base64'))});
await b.close();
