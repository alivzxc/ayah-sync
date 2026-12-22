/**
 * The maker's letter. A glass envelope rises with its cards, then the front card
 * lifts out and grows into the letter, by itself (a click skips ahead). The words
 * appear one by one, as if being written. Text: letters.json (one entry per
 * translation language); fonts: scripts/make-letter-fonts.py.
 */
import letters from './letters.json';
import { bare, COL } from '../../brand/mark/mark.mjs';

const NAMES = { en: 'English', ur: 'اردو', id: 'Bahasa Indonesia', bn: 'বাংলা', tr: 'Türkçe', fr: 'Français' };
// One rounded pocket with a V opening; the left side folds over the right.
export const POCKET = 'M.75 22C.75 9 9 .75 20 .75Q23.5 .75 27 3L141.500 72.500Q146 75 150.500 72.300L262 3Q265.500 .75 269 .75C281 .75 289.250 9 289.250 22V160C289.250 173 281 181.250 268 181.250H22C9 181.250 .75 173 .75 160Z';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** @param {{lang?: string, onNews?: () => void}} o  onNews adds a "What's new" button. */
export function openLetter({ lang = 'en', onNews } = {}) {
  if (document.querySelector('.lt')) return;
  if (!letters[lang]) lang = 'en';
  const el = document.createElement('div');
  el.className = 'lt';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.innerHTML = `
    <div class="lt-env" aria-hidden="true">
      <i class="lt-card lt-c3"></i>
      <i class="lt-card lt-c2">${bare(COL.onDark)}</i>
      <div class="lt-card lt-paper"><div class="lt-from"><small></small><b>Ali</b><span></span>${bare(COL.onLight)}</div></div>
      <div class="lt-pocket"><i></i><svg viewBox="0 0 290 182"><defs>
        <linearGradient id="ltRim" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".75"/><stop offset=".35" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity=".16"/></linearGradient>
        <linearGradient id="ltFold" gradientUnits="userSpaceOnUse" x1="146" y1="74" x2="203" y2="110"><stop stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
        <path d="${POCKET}" fill="none" stroke="url(#ltRim)" stroke-width="1.5"/>
        <path d="M146 75.2 203 110.6" stroke="#052a18" stroke-opacity=".45" stroke-width="2.5" stroke-linecap="round" transform="translate(0 1.4)"/>
        <path d="M146 74.4 203 110" stroke="url(#ltFold)" stroke-width="1.3" stroke-linecap="round"/></svg></div>
    </div>
    <div class="lt-sheet" inert>
      <div class="lt-top"><select aria-label="Language of the letter">${Object.entries(NAMES).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
        <button class="lt-x" type="button" aria-label="Close"><svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div>
      <div class="lt-body" tabindex="0"></div>
      <div class="lt-foot"><a href="https://ko-fi.com/alivzxc" target="_blank" rel="noopener noreferrer"></a><button class="lt-news" type="button"></button></div>
    </div>`;
  const $ = (s) => el.querySelector(s);
  const pick = $('select');
  const body = $('.lt-body');

  function write(animate) {
    const t = letters[lang];
    el.setAttribute('aria-label', t.title);
    el.dataset.lang = lang;
    $('.lt-sheet').lang = $('.lt-from').lang = lang;
    body.dir = $('.lt-from').dir = lang === 'ur' ? 'rtl' : 'ltr';
    $('.lt-from small').textContent = `${t.from}:`;
    $('.lt-from span').textContent = t.title;
    $('.lt-foot a').textContent = t.give;
    $('.lt-news').textContent = t.news;
    pick.value = lang;
    body.textContent = '';
    body.scrollTop = 0;
    let n = 0;
    for (const line of [...t.text, 'Ali']) {
      const p = document.createElement('p');
      for (const word of line.split(' ')) {
        const s = document.createElement('span');
        s.textContent = word;
        s.style.animationDelay = `${n++ * 38}ms`;
        p.append(s, ' ');
      }
      n += 5; // the pen lifts between paragraphs
      body.append(p);
    }
    body.lastChild.className = 'lt-sign';
    body.classList.toggle('lt-writing', !!animate && !calm());
  }

  // ---- the envelope. All on the Web Animations clock, so a click can finish it.
  const paper = $('.lt-paper');
  const pocket = $('.lt-pocket');
  let running = [];
  let reading = false;
  const play = (n, frames, o) => {
    const a = n.animate(frames, { fill: 'both', ...o });
    running.push(a);
    return a.finished;
  };
  const SOFT = 'cubic-bezier(.22, 1.18, .36, 1)'; // a small overshoot, then still

  async function perform() {
    const up = (n, from, to, delay) => play(n, [{ transform: from }, { transform: to }], { duration: 1000, delay, easing: SOFT });
    // Moved only, never faded: opacity on the pocket would switch off its glass blur.
    play(pocket, [{ transform: 'translateY(330px)' }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
    up($('.lt-c3'), 'translate(-26px, 400px) rotate(0deg)', 'rotate(15deg)', 200);
    up($('.lt-c2'), 'translate(-12px, 400px) rotate(0deg)', 'rotate(7deg)', 290);
    await up(paper, 'translate(14px, 400px) rotate(0deg)', 'rotate(-6deg)', 380);
    // Held for a moment by the spring's tail, then out of the pocket...
    await play(paper, [{ transform: 'rotate(-6deg)' }, { transform: 'translateY(-84px) rotate(-2deg)' }], { duration: 340, delay: 420, easing: 'cubic-bezier(.5,0,.3,1)' });
    // ...and towards you, becoming the letter, while the rest drops away.
    paper.style.zIndex = 5;
    const drop = { duration: 420, easing: 'cubic-bezier(.5,0,.9,.5)' };
    for (const n of [pocket, $('.lt-c2'), $('.lt-c3')]) play(n, [{}, { transform: 'translateY(340px)' }], drop);
    play($('.lt-from'), [{ opacity: 1 }, { opacity: 0 }], { duration: 160 });
    await play(paper, [
      { left: '53px', top: '196px', width: '152px', height: '150px', transform: 'translateY(-84px) rotate(-2deg)' },
      { left: '14px', top: '14px', width: `${el.clientWidth - 28}px`, height: `${el.clientHeight - 28}px`, transform: 'none' },
    ], { duration: 540, easing: 'cubic-bezier(.3,.9,.25,1)' });
    read();
  }
  function read() {
    if (reading) return;
    reading = true;
    for (const a of running) a.cancel();
    el.classList.add('read');
    $('.lt-sheet').inert = false;
    write(true);
    body.focus({ preventScroll: true });
  }
  function close() {
    document.removeEventListener('keydown', onKey, true);
    document.documentElement.classList.remove('has-letter');
    el.classList.add('gone');
    setTimeout(() => el.remove(), 220);
  }
  function onKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault(); // Esc would close the whole popup
    e.stopPropagation();
    close();
  }

  $('.lt-env').addEventListener('click', read);
  $('.lt-x').addEventListener('click', close);
  body.addEventListener('click', () => body.classList.remove('lt-writing')); // finish writing at once
  $('.lt-news').hidden = !onNews;
  $('.lt-news').addEventListener('click', () => { close(); onNews(); });
  pick.addEventListener('change', () => { lang = pick.value; write(false); });
  document.addEventListener('keydown', onKey, true);

  write(false);
  document.documentElement.classList.add('has-letter');
  document.body.append(el);
  void el.offsetWidth;
  el.classList.add('in');
  if (calm()) read();
  else perform().catch(() => {}); // cancelled: the letter was opened or closed early
}
