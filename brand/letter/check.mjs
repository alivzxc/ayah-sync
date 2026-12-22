// Pictures of the letter at each moment (needs harness/serve.mjs). -> brand/letter/check.png pieces
import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const out='brand/letter/src/';
const page=async(ls)=>{const c=await b.createBrowserContext(),g=await c.newPage();g.on('pageerror',e=>console.log('ERR',e.message));await g.setViewport({width:340,height:600,deviceScaleFactor:1.5});await g.evaluateOnNewDocument(l=>{if(!sessionStorage.qltLocal)sessionStorage.setItem('qltLocal',JSON.stringify(l))},ls);await g.goto('http://localhost:5190/popup?view=idle&ver=0.4.0');return g};
const w=ms=>new Promise(r=>setTimeout(r,ms));
await Promise.all([
 (async()=>{const g=await page({qltLang:'en'});await g.waitForSelector('.lt.in');await g.waitForSelector('.lt.read');await w(900);await g.screenshot({path:out+'c3.png'});await w(4500);await g.screenshot({path:out+'c4.png'});
  console.log(await g.evaluate(()=>{const x=document.querySelector('.lt-body');const r={scroll:x.scrollHeight,view:x.clientHeight};x.scrollTop=9999;return r}));await g.screenshot({path:out+'c5.png'});
  await g.click('.lt-news');await w(700);await g.screenshot({path:out+'c6.png'});console.log('letter gone',await g.evaluate(()=>!document.querySelector('.lt')&&!!document.querySelector('.wn.show')));
  await g.click('.wn-btn');await w(500);await g.reload();await w(1200);console.log('again?',await g.evaluate(()=>!!document.querySelector('.lt,.wn')));})(),
 (async()=>{const g=await page({});await w(1500);console.log('fresh install letter?',await g.evaluate(()=>!!document.querySelector('.lt,.wn')));await g.click('#howBtn');await w(200);await g.screenshot({path:out+'h0.png'});await g.keyboard.press('Escape');await w(450);console.log('how closed',await g.evaluate(()=>!document.querySelector('.how')));
  await g.evaluate(()=>scrollTo(0,9999));await g.screenshot({path:out+'h1.png'})})(),
 ...['ur','id','bn','tr','fr'].map(async l=>{const g=await page({qltLang:l});await g.waitForSelector('.lt.in');await g.evaluate(()=>document.querySelector('.lt-env').click());await w(1900);await g.evaluate(()=>{document.querySelector('.lt-body').click();document.querySelector('.lt-body').scrollTop=0});await w(200);await g.screenshot({path:out+'l-'+l+'.png'})}),
]);
await b.close();
