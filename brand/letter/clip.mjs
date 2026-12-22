// A short video of the letter opening (needs harness/serve.mjs and ffmpeg). -> brand/letter/letter.mp4
import puppeteer from 'puppeteer-core';import {writeFileSync,mkdirSync,rmSync} from 'node:fs';import {execFileSync} from 'node:child_process';
const d='brand/letter/src/f/';rmSync(d,{recursive:true,force:true});mkdirSync(d,{recursive:true});
const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const g=await b.newPage();await g.setViewport({width:340,height:600,deviceScaleFactor:2});
await g.evaluateOnNewDocument(()=>sessionStorage.setItem('qltLocal',JSON.stringify({qltLang:'en'})));
const c=await g.createCDPSession(),fr=[];c.on('Page.screencastFrame',f=>{fr.push([f.metadata.timestamp,f.data]);c.send('Page.screencastFrameAck',{sessionId:f.sessionId}).catch(()=>{})});
await g.goto('http://localhost:5190/popup?view=idle&ver=0.4.0');await c.send('Page.startScreencast',{format:'jpeg',quality:92});
await g.waitForSelector('.lt.read');await new Promise(r=>setTimeout(r,6500));await c.send('Page.stopScreencast');await b.close();
let l='';fr.forEach((f,i)=>{writeFileSync(`${d}${i}.jpg`,Buffer.from(f[1],'base64'));l+=`file '${i}.jpg'\nduration ${Math.max(.001,(fr[i+1]?.[0]??f[0]+.8)-f[0]).toFixed(4)}\n`});writeFileSync(d+'l.txt',l);
execFileSync('ffmpeg',['-y','-loglevel','error','-f','concat','-i',d+'l.txt','-vf','fps=60,scale=680:1200:flags=lanczos','-c:v','libx264','-crf','17','-pix_fmt','yuv420p','brand/letter/letter.mp4']);
