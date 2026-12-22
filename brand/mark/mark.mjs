// The Ayah Sync mark. One source for every size and colour. 64-unit grid.
// An open mushaf on its stand. The right page (where Arabic starts) is three
// lines, like a livery stripe: recited, being recited (sand), still to come.
export const LEAF = 'M30.6 20.6C24.6 13.2 14.6 9.2 2 8.6L8.4 31.6C17.6 31.8 25.4 34.8 30.6 41.4Z';
export const FOOT = 'M32 44.8L54 59H42.2L32 52.6L21.8 59H10Z';
const f = (n) => +n.toFixed(2);
/** The three lines: the page's own arc repeated, cut to its raked outer edge. */
export const LINES = [0, 1, 2].map((i) => {
  const h = 5.9, g = 1.5, y0 = i * (h + g), y1 = y0 + h;
  const at = (y) => { // where the arc shifted down by y meets the raked edge
    let t = 1; for (let k = 0; k < 60; k++) { const x = bez(t, 30.6, 24.6, 14.6, 2), yy = bez(t, 20.6, 13.2, 9.2, 8.6) + y; const edge = 2 + ((yy - 8.6) * 6.4) / 23; t += (x - edge) / 40; } return Math.min(1, t); };
  const cut = (y) => { const t = at(y); const X = split(t, [30.6, 24.6, 14.6, 2]), Y = split(t, [20.6, 13.2, 9.2, 8.6].map((v) => v + y)); return X.map((x, k) => [f(64 - x), f(Y[k])]); };
  const a = cut(y0), b = cut(y1);
  return `M${a[0]}C${a[1]} ${a[2]} ${a[3]}L${b[3]}C${b[2]} ${b[1]} ${b[0]}Z`;
});
function bez(t, a, b, c, d) { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; }
function split(t, [a, b, c, d]) { const l = (x, y) => x + (y - x) * t; const ab = l(a, b), bc = l(b, c), cd = l(c, d), abc = l(ab, bc), bcd = l(bc, cd); return [a, ab, abc, l(abc, bcd)]; }
export const mark = (c, small) => `<path d="${LEAF}" fill="${c.page}"/>` +
  (small ? `<path d="${LEAF}" transform="matrix(-1 0 0 1 64 0)" fill="${c.sand}"/>` : [c.page, c.sand, c.blue].map((x, i) => `<path d="${LINES[i]}" fill="${x}"/>`).join('')) +
  `<path d="${FOOT}" fill="${c.page}"/>`;
export const COL = { onDark: { page: '#fffdf6', sand: '#e6c98f', blue: '#6db7e8' }, onLight: { page: '#0a6638', sand: '#d3a94f', blue: '#2f86c1' }, black: { page: '#111', sand: '#111', blue: '#111' } };
export const GREEN = '#0a6638';
export const icon = (small) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="${small ? 12 : 15}" fill="${GREEN}"/><g transform="translate(32 32) scale(${small ? .88 : .74}) translate(-32 -33.8)">${mark(COL.onDark, small)}</g></svg>`;
export const bare = (c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 3.8 64 60">${mark(c)}</svg>`;
/** Same mark for the card and popup, coloured by their CSS (.pg .l2 .l3). */
export const themed = `<svg class="logo" viewBox="0 3.8 64 60" aria-hidden="true"><path class="pg" d="${LEAF}"/><path class="pg" d="${LINES[0]}"/><path class="l2" d="${LINES[1]}"/><path class="l3" d="${LINES[2]}"/><path class="pg" d="${FOOT}"/></svg>`;
