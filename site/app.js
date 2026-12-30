/* Puhang – veebiäpp kujunduse järgi (Spotid, Kaart, Alarmid, Profiil).
   Andmed: data.json (export.py). Kaardi tuuleväli: Open-Meteo ruudustik brauseris.
   Kõik tuuled on andmetes m/s; seaded ja alarmid on brauseris (localStorage). */
'use strict';

const KN = 1.943844;
const TZ = 'Europe/Tallinn';
const app = document.getElementById('app');

/* ---------- alad ja algne varustus (tuul sõlmedes) ---------- */
const SPORT_TEMPLATES = [
  ['Purjelaud', 'slalom', 'Slaalom', true, false, [['7,8 m', 12, 18], ['6,3 m', 16, 24]]],
  ['Purjelaud', 'freeride', 'Freeride', false, false, [['7,0 m', 11, 17], ['5,8 m', 15, 22]]],
  ['Purjelaud', 'wave', 'Lainesõit', true, true, [['5,3 m', 15, 22], ['4,7 m', 18, 26], ['4,2 m', 22, 32]]],
  ['Purjelaud', 'freestyle', 'Freestyle', false, false, [['5,0 m', 14, 24]]],
  ['Purjelaud', 'windfoil', 'Foil', true, false, [['7,0 m', 8, 16], ['5,5 m', 12, 20]]],
  ['Purjelaud', 'iqfoil', 'iQFOiL', false, false, [['9,0 m', 7, 25]]],
  ['Wingfoil', 'wing', 'Wingfoil', false, false, [['6 m', 10, 16], ['5 m', 13, 20], ['4 m', 17, 26]]],
  ['Lohe', 'kite', 'Lohe', false, false, [['12 m', 12, 20], ['9 m', 18, 28]]],
  ['Lohe', 'kitefoil', 'Lohefoil', false, false, [['9 m', 8, 18]]],
  ['Lohe', 'kitewave', 'Lohe lainesõit', false, true, [['7 m', 18, 30]]],
];
const defaultSports = () => SPORT_TEMPLATES.map(([group, id, name, on, wave, gear]) => ({
  group, id, name, on, wave, gear: gear.map(([n, a, b]) => ({ name: n, min: a / KN, max: b / KN })),
}));
const DEFAULTS = { theme: 'auto', palette: 'classic', unit: 'ms', sports: defaultSports(), favs: [], useDirs: true, waveMin: 0.8, perMin: 4, alarms: [], custom: [] };

let DATA = null;
let S = loadSettings();
const view = { range: 48, hl: null, mapHour: 0, mapLayer: 'wind', mapModel: 'best', mapSpot: null, pick: null, newAlarm: null };

function loadSettings() {
  try {
    const raw = localStorage.getItem('puhang-settings');
    if (raw) {
      const s = Object.assign({}, DEFAULTS, JSON.parse(raw));
      delete s.gear;
      for (const d of defaultSports()) if (!s.sports.some((x) => x.id === d.id)) s.sports.push({ ...d, on: false });
      return s;
    }
  } catch (e) { /* privaatne aken */ }
  return JSON.parse(JSON.stringify(DEFAULTS));
}
/* Teema: auto = telefoni seade, muidu hele/tume. */
const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
const isDark = () => (S.theme === 'auto' || !S.theme ? darkMQ.matches : S.theme === 'dark');
function applyPalette() {
  WIND_STOPS = PALETTES[S.palette] || PALETTES.classic;
  document.documentElement.dataset.palette = S.palette || 'classic';
  // Heledal kaardil algab skaala valgest (kaarti hoiavad koos rannajooned), tumedal tumesinisest, et nõrk tuul ei pimestaks.
  const deep = S.palette === 'vivid' ? [[0, '#1E3A8A'], [4, '#1D4ED8']] : S.palette === 'classic' ? [[0, '#3A4FB0'], [4, '#3F7FD9']] : [[0, '#41557F'], [4, '#6B8CC0']];
  const mapStops = isDark() ? [...deep, ...WIND_STOPS.filter(([kn]) => kn > 4)] : WIND_STOPS;
  if (typeof LAYERS !== 'undefined') LAYERS.wind.stops = LAYERS.gust.stops = mapStops.map(([kn, h]) => [kn, hex(h)]);
}
function applyTheme() {
  const t = isDark() ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.content = t === 'dark' ? '#0E1116' : '#EAF2F7';
  applyPalette();
}
darkMQ.addEventListener('change', () => { applyTheme(); if (map) route(); });
function save() { try { localStorage.setItem('puhang-settings', JSON.stringify(S)); } catch (e) { /* ignore */ } }

/* ---------- abifunktsioonid ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const U = () => (S.unit === 'kn' ? 'sõlme' : 'm/s');
const conv = (ms) => (ms == null ? null : S.unit === 'kn' ? ms * KN : ms);
const toMs = (v) => (S.unit === 'kn' ? v / KN : v);
const fw = (ms) => (ms == null ? '–' : String(Math.round(conv(ms))));
const fd = (x, d = 1) => (x == null ? '–' : x.toFixed(d).replace('.', ','));
const DIR_FROM = ['põhjast', 'kirdest', 'idast', 'kagust', 'lõunast', 'edelast', 'läänest', 'loodest'];
const DIR_NAME = ['Põhi', 'Kirre', 'Ida', 'Kagu', 'Lõuna', 'Edel', 'Lääs', 'Loe'];
const dirI = (d) => Math.round((((d % 360) + 360) % 360) / 45) % 8;
const dirFrom = (d) => (d == null ? '' : DIR_FROM[dirI(d)]);
const inRanges = (d, rr) => d != null && rr.some(([a, b]) => (a <= b ? d >= a && d <= b : d >= a || d <= b));
const tAt = (i) => new Date(Date.parse(DATA.start) + i * 3600e3);
const fmtH = (i) => new Intl.DateTimeFormat('et-EE', { hour: '2-digit', timeZone: TZ }).format(tAt(i));
const hourOf = (i) => Number(fmtH(i));
const dayName = (i) => new Intl.DateTimeFormat('et-EE', { weekday: 'long', timeZone: TZ }).format(tAt(i));
const dayKey = (i) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(tAt(i));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const cur = () => Math.max(0, Math.min(DATA.hours - 1, Math.floor((Date.now() - Date.parse(DATA.start)) / 3600e3)));
function relDay(i) {
  const k = dayKey(i);
  if (k === dayKey(cur())) return 'Täna';
  if (k === new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() + 864e5))) return 'Homme';
  return cap(dayName(i));
}
function ago(iso) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60e3);
  return m < 60 ? `${m} min tagasi` : m < 1440 ? `${Math.round(m / 60)} h tagasi` : `${Math.round(m / 1440)} p tagasi`;
}
/* Päikese kõrgus (kraadides) – valge aeg sõltub spotist ja aastaajast. */
const RAD = Math.PI / 180;
function sunElev(lat, lon, ms) {
  const d = ms / 864e5 - 10957.5;
  const g = (357.529 + 0.98560028 * d) * RAD, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD, e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = (((18.697374558 + 24.06570982441908 * d) % 24) * 15 + lon) * RAD - ra;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(ha)) / RAD;
}
const dayCache = new Map();
function isDay(spot, i) {
  const k = spot.name + i;
  if (!dayCache.has(k)) dayCache.set(k, sunElev(spot.lat, spot.lon, tAt(i).getTime()) > -3);
  return dayCache.get(k);
}
const arrow = (d, size, color) => (d == null ? '' : `<span class="arr" style="display:inline-flex;transform:rotate(${Math.round(d + 180)}deg)"><svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V4M12 4l-6 6M12 4l6 6" fill="none" stroke="${color}" stroke-width="${size > 30 ? 1.4 : 2}" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`);
const star = (on, size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${on ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>`;
const userIcon = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>';

/* ---------- staatus kasutaja alade ja varustuse järgi ---------- */
const ST = {
  weak: { key: 'weak', label: 'Nõrk', bg: '#DCE3EA', fg: '#0E1A24', bar: '#DCE3EA', cell: '#DCE3EA' },
  good: { key: 'good', label: 'Hea', bg: '#1D4ED8', fg: '#FFFFFF', bar: '#60A5FA', cell: '#60A5FA' },
  strong: { key: 'strong', label: 'Tugev', bg: '#F97316', fg: '#0E1A24', bar: '#F97316', cell: '#F97316' },
  dir: { key: 'dir', label: 'Vale suund', bg: '#EEF1F4', fg: '#3D4954', bar: '#C5CED7', cell: '#E4E9EE' },
};
const activeGear = () => S.sports.filter((s) => s.on).flatMap((sp) => sp.gear.map((g) => ({ sp, g })));
function range() {
  const a = activeGear();
  return a.length ? [Math.min(...a.map((x) => x.g.min)), Math.max(...a.map((x) => x.g.max))] : [5, 12];
}
function status(spot, w, d, i) {
  if (w == null) return null;
  const [lo, hi] = range();
  if (w < lo) return { ...ST.weak, fits: [] };
  if (w > hi) return { ...ST.strong, fits: [] };
  const a = activeGear();
  const fits = a.length
    ? a.filter((x) => w >= x.g.min && w <= x.g.max && (!x.sp.wave || (i != null && waveOk(spot, i)))).map((x) => `${x.sp.name} · ${x.g.name}`)
    : [''];
  if (!fits.length) return { ...ST.weak, fits: [] };
  if (S.useDirs && spot.good_dirs.length && !inRanges(d, spot.good_dirs)) return { ...ST.dir, fits };
  return { ...ST.good, label: spot.best_dirs.length && inRanges(d, spot.best_dirs) ? 'Parim' : 'Hea', fits };
}
// FIT = näita, kas tuul sobib kasutaja varustusele (Hea / Nõrk / Vale suund jne). Praegu välja lülitatud.
const FIT = false;
const pill = (st) => (FIT && st ? `<span class="pill st-${st.label === 'Parim' ? 'best' : st.key}">${st.label}</span>` : '');

/* ---------- värviskaalad (tabelid ja ribad) ---------- */
/* Tuulevärvid (sõlmedes): kaks skaalat, valik profiilis. */
const PALETTES = {
  soft: [[0, '#F4F8FB'], [4, '#DCEBF7'], [8, '#B8DCF5'], [12, '#8FD3E8'], [16, '#7FD6C2'], [20, '#A7B8F5'], [24, '#C3A6F2'], [28, '#E9A3D0'], [32, '#F7A4A4'], [38, '#F27C7C'], [44, '#D9485F']],
  // Windguru-laadne klassikaline järjestus, puhtad erksad toonid
  classic: [[0, '#FFFFFF'], [4, '#E0F7FF'], [7, '#9BE7FF'], [10, '#5CD6F0'], [13, '#4ADE80'], [16, '#86EF3C'], [19, '#D4F72A'], [22, '#FFEB3B'], [25, '#FFC107'], [28, '#FF9800'], [31, '#FF5722'], [35, '#F4232C'], [40, '#E91E8C'], [46, '#A21CAF']],
  vivid: [[0, '#ECFEFF'], [4, '#A5F3FC'], [8, '#22D3EE'], [12, '#06B6D4'], [16, '#3B82F6'], [20, '#6366F1'], [24, '#8B5CF6'], [28, '#D946EF'], [32, '#EC4899'], [38, '#F97316'], [44, '#DC2626']],
};
let WIND_STOPS = PALETTES.soft;
const WAVE_STOPS = [[0, '#FFFFFF'], [0.3, '#E0F2FE'], [0.6, '#BAE6FD'], [1, '#7DD3FC'], [1.5, '#38BDF8'], [2, '#2563EB'], [3, '#4338CA']];
const TEMP_STOPS = [[-15, '#7C3AED'], [-5, '#60A5FA'], [0, '#BFDBFE'], [5, '#E0F2FE'], [10, '#FEF3C7'], [15, '#FDE68A'], [20, '#FDBA74'], [25, '#F87171'], [30, '#DC2626']];
const RAIN_STOPS = [[0, '#FFFFFF'], [0.2, '#DBEAFE'], [1, '#93C5FD'], [3, '#3B82F6'], [8, '#1E3A8A']];
const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
function scale(stops, v) {
  if (v == null) return { bg: 'transparent', fg: '#56636F' };
  let rgb = hex(stops[stops.length - 1][1]);
  if (v <= stops[0][0]) rgb = hex(stops[0][1]);
  else for (let k = 1; k < stops.length; k++) if (v <= stops[k][0]) {
    const [a, ca] = stops[k - 1], [b, cb] = stops[k], t = (v - a) / (b - a), A = hex(ca), B = hex(cb);
    rgb = A.map((x, j) => Math.round(x + (B[j] - x) * t));
    break;
  }
  const lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
  return { bg: `rgb(${rgb})`, fg: lum < 0.55 ? '#FFFFFF' : '#0E1A24' };
}
const windC = (ms) => scale(WIND_STOPS, ms == null ? null : ms * KN);
const cellStyle = (c) => `background:${c.bg};color:${c.fg}`;

function seaMean(spot, i) {
  const m = Object.values(spot.sea);
  const pick = (k) => m.map((x) => x[k][i]).filter((v) => v != null);
  const h = pick('h'), p = pick('per'), d = pick('dir');
  if (!h.length) return null;
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return { h: avg(h), per: p.length ? avg(p) : null, dir: d.length ? d[0] : null };
}
function waveOk(spot, i) {
  if (!spot.wave) return false;
  const s = seaMean(spot, i);
  if (!s || s.h < S.waveMin || (s.per != null && s.per < S.perMin)) return false;
  return !(S.useDirs && spot.good_dirs.length && !inRanges(spot.mean.d[i], spot.good_dirs));
}
function nowOf(spot) {
  if (spot.obs) return { w: spot.obs.w, g: spot.obs.g, d: spot.obs.d, obs: true };
  const i = cur();
  return { w: spot.mean.w[i], g: spot.mean.g[i], d: spot.mean.d[i], obs: false };
}
function windows(spot, from, to, test) {
  const out = [];
  let c = null;
  for (let i = from; i < Math.min(to, DATA.hours); i++) {
    if (isDay(spot, i) && test(i)) {
      if (!c) c = { s: i, e: i, w: [], g: [], d: [] };
      c.e = i; c.w.push(spot.mean.w[i]); c.g.push(spot.mean.g[i] ?? spot.mean.w[i]); c.d.push(spot.mean.d[i]);
    } else if (c) { out.push(c); c = null; }
  }
  if (c) out.push(c);
  return out.map((x) => ({ ...x, len: x.e - x.s + 1, avg: x.w.reduce((a, b) => a + b, 0) / x.w.length, maxW: Math.max(...x.w), minW: Math.min(...x.w), maxG: Math.max(...x.g), dir: x.d[x.d.length >> 1] }));
}
const goodAt = (spot) => (i) => { const s = status(spot, spot.mean.w[i], spot.mean.d[i], i); return s && s.key === 'good'; };
const span = (w) => `${fmtH(w.s)}–${fmtH(w.e + 1)}`;
const isFav = (n) => S.favs.includes(n);

function shortNote(spot) {
  const c = cur();
  if (!FIT) {
    let m = null;
    for (let i = c; i < Math.min(c + 48, DATA.hours); i++) if (isDay(spot, i) && spot.mean.w[i] != null && (m == null || spot.mean.w[i] > spot.mean.w[m])) m = i;
    if (m == null) return '';
    const rd = relDay(m), when = rd === 'Täna' || rd === 'Homme' ? rd.toLowerCase() : `${rd.toLowerCase()}al`;
    let t = `Tugevaim ${when} kell ${fmtH(m)}, ${fw(spot.mean.w[m])} ${U()} ${dirFrom(spot.mean.d[m])}`;
    if (spot.wave) { const hs = []; for (let i = c; i < c + 48; i++) { const q = seaMean(spot, i); if (q) hs.push(q.h); } if (hs.length) t += ` · laine kuni ${fd(Math.max(...hs))} m`; }
    return t;
  }
  const w = windows(spot, c, c + 48, goodAt(spot))[0];
  const wave = spot.wave && windows(spot, c, c + 48, (i) => waveOk(spot, i)).length;
  let t;
  if (w) t = relDay(w.s) === 'Täna' ? `Parim täna kell ${span(w)}` : `${relDay(w.s)} kell ${span(w)}`;
  else {
    const st = status(spot, spot.mean.w[c], spot.mean.d[c], c);
    t = st && st.key === 'strong' ? 'Täna liiga tugev' : st && st.key === 'dir' ? 'Täna vale suund' : 'Lähipäevil nõrk tuul';
  }
  return wave ? `${t} · lainet` : t;
}

const windRange = (w) => (fw(w.minW) === fw(w.maxW) ? fw(w.minW) : `${fw(w.minW)}–${fw(w.maxW)}`);
const WD = ['P', 'E', 'T', 'K', 'N', 'R', 'L'];
/* 7 päeva: iga päeva suurim tuul valgel ajal + mitu head tundi. */
function weekOf(spot) {
  const out = [], c = cur(), seen = new Set();
  for (let i = c; i < DATA.hours && out.length < 7; i++) {
    const k = dayKey(i);
    if (seen.has(k)) continue;
    seen.add(k);
    const idx = [];
    for (let j = i; j < DATA.hours && dayKey(j) === k; j++) if (isDay(spot, j) && spot.mean.w[j] != null) idx.push(j);
    if (!idx.length) { if (out.length === 0) continue; break; }
    const wd = new Date(k + 'T12:00:00').getDay();
    out.push({
      label: out.length === 0 && k === dayKey(c) ? 'Täna' : `${WD[wd]} ${Number(k.slice(8))}`, today: k === dayKey(c),
      max: Math.max(...idx.map((j) => spot.mean.w[j])), good: idx.filter(goodAt(spot)).length,
      dir: spot.mean.d[idx.reduce((a, j) => (spot.mean.w[j] > spot.mean.w[a] ? j : a), idx[0])],
      wave: spot.wave && idx.some((j) => waveOk(spot, j)),
      waveMax: spot.wave ? Math.max(0, ...idx.map((j) => (seaMean(spot, j) || { h: 0 }).h)) : null,
    });
  }
  return out;
}

/* ---------- 1 · Spotid ---------- */
function renderSpots() {
  const c = cur();
  const pool = S.favs.length ? DATA.spots.filter((s) => isFav(s.name)) : DATA.spots;
  let best = null;
  for (const s of pool) for (const w of windows(s, c, c + 48, goodAt(s))) {
    const score = w.len * w.avg;
    if (!best || score > best.score) best = { s, w, score };
  }
  const hero = best ? (() => {
    const st = status(best.s, best.w.avg, best.w.dir, best.w.s);
    return `
    <section class="hero">
      <div class="row"><div class="lbl">${relDay(best.w.s)} parim aeg sõita</div><div class="go"><i></i>Hea aeg</div></div>
      <div class="row end">
        <div class="col">
          <div class="big sg">${windRange(best.w)} <small>${U()}</small></div>
          <div class="where">${esc(best.s.name)}, kell ${span(best.w)}</div>
          <div class="meta">Tuul ${dirFrom(best.w.dir)} · puhangud kuni ${fw(best.w.maxG)}</div>
          ${st.fits[0] ? `<div class="gearline">${st.fits.slice(0, 2).map((f) => `<span>${esc(f)}</span>`).join('')}</div>` : ''}
        </div>
        <div class="ring">${arrow(best.w.dir, 26, '#FFFFFF')}</div>
      </div>
      <a class="cta" href="#/spot/${encodeURIComponent(best.s.name)}">Vaata ennustust</a>
    </section>`;
  })() : `
    <section class="hero">
      <div class="lbl">Järgmised 2 päeva</div>
      <div class="where">Sinu varustusele sobivat tuult ${S.favs.length ? 'lemmikspottidel ' : ''}ei paista.</div>
      <a class="cta" href="#/profiil">Muuda varustust</a>
    </section>`;

  const score = (sp) => windows(sp, c, c + 48, goodAt(sp)).reduce((m, w) => Math.max(m, w.len * w.avg), 0);
  const list = [...DATA.spots].map((sp) => ({ sp, sc: score(sp) }))
    .sort((a, b) => isFav(b.sp.name) - isFav(a.sp.name) || (FIT ? b.sc - a.sc : 0)).map(({ sp: s }) => {
    const n = nowOf(s);
    const st = status(s, n.w, n.d, c);
    const cc = windC(n.w), ink = cc.fg;
    const week = weekOf(s).map((d) => `
      <div class="wd${d.today ? ' today' : ''}">
        <div class="h">${d.label.split(' ')[0]}</div>
        <div class="v">${fw(d.max)}</div>
        <div class="bar" style="background:${windC(d.max).bg}"></div>
        <div class="dr" title="Tuul ${dirFrom(d.dir)}">${arrow(d.dir, 13, ink)}</div>
        ${s.wave ? `<div class="wv" title="Suurim laine">${d.waveMax ? fd(d.waveMax) : '–'}</div>` : ''}
      </div>`).join('');
    return `
      <a class="spot g" href="#/spot/${encodeURIComponent(s.name)}" style="--wc:${cc.bg};background:${cc.bg};color:${ink}">
        <div class="row" style="align-items:flex-start">
          <div class="col" style="gap:2px"><div class="name">${esc(s.name)}${isFav(s.name) ? ' ' + star(true, 13) : ''}</div>
            <div class="sub">${n.d != null ? `Praegu ${dirFrom(n.d)}` : 'Praegu'}</div>
            ${s.wave && seaMean(s, c) ? `<div class="wavenow"><svg width="16" height="10" viewBox="0 0 16 10" aria-hidden="true"><path d="M1 6c2 0 2-3 4-3s2 3 4 3 2-3 4-3 2 3 3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>Laine <b>${fd(seaMean(s, c).h)} m</b></div>` : ''}</div>
          <div class="nowbig" title="Tuul–puhang">${arrow(n.d, 18, ink)}<b>${fw(n.w)}${n.g != null && fw(n.g) !== fw(n.w) ? `<i>–</i>${fw(n.g)}` : ''}</b><span>${U()}</span></div>
        </div>
        <div class="week" aria-label="Nädala suurim päevane tuul ja suund">${week}</div>
      </a>`;
  }).join('');

  app.innerHTML = `
    <header class="top gtop">
      <div class="logo" role="img" aria-label="Puhang">puhang_<sup>TM</sup></div>
      <div class="date">${new Intl.DateTimeFormat('et-EE', { day: 'numeric', month: 'long', timeZone: TZ }).format(new Date())}</div>
    </header>
    ${FIT ? hero : ''}
    
    <div class="spots">${list}</div>`;
}

/* ---------- 3 · Spoti ennustus ---------- */
const COLORS = ['#F97316', '#0EA5E9', '#A855F7', '#10B981', '#E11D48', '#CA8A04', '#64748B', '#14B8A6', '#9333EA'];
// past = false: ennustus praegusest edasi; past = true: viimased 7 päeva, päev varem ennustatud vs mõõdetud
function chart(spot, past = false) {
  const c = cur(), A = spot.acc;
  const off = past ? Math.round((Date.parse(A.start) - Date.parse(DATA.start)) / 3600e3) : 0;
  const i0 = past ? off : c, i1 = past ? off + A.obs.length - 1 : Math.min(DATA.hours - 1, c + view.range);
  const short = !past && view.range <= 48;
  const at = (arr) => (i) => arr[i - off];
  const lines = past ? [at(A.fc), at(A.obs)] : [at(spot.mean.w), at(spot.mean.g), ...Object.values(spot.wx).map((m) => at(m.w))];
  const W = Math.min(window.innerWidth, 480) - 68, H = past ? 176 : 216, L = 28, R = 4, T = 8, B = 36;
  const models = Object.keys(spot.wx);
  let vmax = toMs(5);
  for (let i = i0; i <= i1; i++) for (const q of lines) { const v = q(i); if (v != null && v > vmax) vmax = v; }
  const ymax = Math.ceil(conv(vmax) * 1.05 / 5) * 5;
  const x = (i) => L + (i - i0) / (i1 - i0) * (W - L - R);
  const y = (ms) => T + (1 - conv(ms) / ymax) * (H - T - B);
  const path = (q) => { let d = '', p = false; for (let i = i0; i <= i1; i++) { if (q(i) == null) { p = false; continue; } d += `${p ? 'L' : 'M'}${x(i).toFixed(1)},${y(q(i)).toFixed(1)}`; p = true; } return d; };
  let g = '';
  // päevavahetus, kellaajad (2 päeva vaates iga 6 h), päeva nimi oma päeva keskel
  let from = i0;
  for (let i = i0; i <= i1; i++) {
    const h = hourOf(i);
    if (h === 0 && i > i0) g += `<line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}" class="mc-day"/>`;
    if (short && h % 6 === 0 && x(i) < W - 8) g += `<text x="${x(i)}" y="${H - B + 14}" text-anchor="middle" class="mc-hr">${fmtH(i)}</text>`;
    if (i === i1 || hourOf(i + 1) === 0) {
      const a = x(from), b = x(Math.min(i + 1, i1));
      if (b - a > 24) g += `<text x="${(a + b) / 2}" y="${H - (short ? 7 : 16)}" text-anchor="middle" class="mc-dn">${esc(short && b - a > relDay(from).length * 7 + 4 ? relDay(from) : dayName(from).slice(0, 1).toUpperCase() + dayName(from).slice(1, 3))}</text>`;
      from = i + 1;
    }
  }
  for (let v = 0; v <= ymax; v += ymax > 30 ? 10 : 5) { const yy = y(toMs(v)); g += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" class="mc-grid"/><text x="${L - 6}" y="${yy + 3}" text-anchor="end">${v}</text>`; }
  if (past) {
    g += `<path d="${path(at(A.fc))}" class="mc-mean"/><path d="${path(at(A.obs))}" class="mc-obs"/>`;
    return `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Viimased 7 päeva: päev varem ennustatud ja mõõdetud tuul">${g}</svg>
      <div class="mg-legend mc-legend"><span><i class="lc-obs"></i>Mõõdetud</span><span><i class="lc-mean"></i>Ennustati päev varem</span></div>`;
  }
  // mudelite vahemik: kõige nõrgemast kõige tugevama ennustuseni
  const hi = [], lo = [];
  for (let i = i0; i <= i1; i++) {
    const v = models.map((m) => spot.wx[m].w[i]).filter((q) => q != null);
    if (v.length) { hi.push(`${x(i).toFixed(1)},${y(Math.max(...v)).toFixed(1)}`); lo.unshift(`${x(i).toFixed(1)},${y(Math.min(...v)).toFixed(1)}`); }
  }
  if (hi.length) g += `<polygon points="${hi.concat(lo).join(' ')}" class="mc-band"/>`;
  g += `<path d="${path(at(spot.mean.g))}" class="mc-gust"/><path d="${path(at(spot.mean.w))}" class="mc-mean"/>`;
  const k = models.indexOf(view.hl);
  if (k >= 0) g += `<path d="${path(at(spot.wx[view.hl].w))}" class="mc-hl" style="stroke:${COLORS[k % 9]}"/>`;
  const legend = `<div class="mg-legend mc-legend"><span><i class="lc-mean"></i>Ennustus (mudelite keskmine)</span><span><i class="lc-gust"></i>Puhang</span><span><i class="lc-band"></i>Mudelite vahemik</span>${k >= 0 ? `<span><i class="lc-hl" style="border-color:${COLORS[k % 9]}"></i>${esc(DATA.models[view.hl]?.name || view.hl)}</span>` : ''}</div>`;
  return `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kõigi mudelite tuuleennustus">${g}</svg>${legend}`;
}

/* ---------- Graafik (meteogramm): tuul + puhang, suund, temperatuur, vihm, laine ---------- */
function meteogram(spot, M, c) {
  let last = c;
  for (let i = c; i < DATA.hours; i++) if (M.w[i] != null) last = i;
  const N = last - c + 1, PX = 13, W = N * PX, x = (i) => (i - c) * PX + PX / 2;
  const sea = spot.wave ? Array.from({ length: N }, (_, k) => seaMean(spot, c + k)) : [];
  const hasSea = sea.some((q) => q);
  const P = [['wind', 160], ['dir', 30], ['temp', 70], ['rain', 50]].concat(hasSea ? [['wave', 60]] : []);
  const top = 46; let y0 = top; const Y = {};
  for (const [k, h] of P) { Y[k] = [y0, y0 + h]; y0 += h + 14; }
  const H = y0 - 4;
  let g = '', axis = '';
  const lab = (k, t1, t2) => { const [a] = Y[k]; axis += `<text x="42" y="${a + 11}" text-anchor="end" class="mg-pt">${t1}</text>${t2 ? `<text x="42" y="${a + 23}" text-anchor="end" class="mg-ax">${t2}</text>` : ''}`; };
  // paneelide taustad
  P.forEach(([k], n) => { const [a, b2] = Y[k]; g += `<rect x="0" y="${a - 6}" width="${W}" height="${b2 - a + 12}" class="${n % 2 ? 'mg-band2' : 'mg-band'}"/>`; });
  // öö, päevad, kellaajad
  for (let i = c; i <= last; i++) {
    if (!isDay(spot, i)) g += `<rect x="${x(i) - PX / 2}" y="${top - 6}" width="${PX}" height="${H - top + 6}" class="mg-night"/>`;
    if (i > c && hourOf(i) === 0) g += `<line x1="${x(i) - PX / 2}" x2="${x(i) - PX / 2}" y1="2" y2="${H}" class="mg-day"/>`;
    if (i === c) g += `<text x="4" y="14" class="mg-dl">${relDay(i)} ${Number(dayKey(i).slice(8))}.</text>`;
    else if (hourOf(i) === 0 && (i - c) * PX > 60) g += `<text x="${x(i) - PX / 2 + 5}" y="14" class="mg-dl">${relDay(i)} ${Number(dayKey(i).slice(8))}.</text>`;
    if (hourOf(i) % 3 === 0) g += `<text x="${x(i)}" y="32" text-anchor="middle" class="mg-hr${isDay(spot, i) ? '' : ' n'}">${fmtH(i)}</text>`;
  }
  g += `<line x1="0" x2="${W}" y1="38" y2="38" class="mg-grid"/>`;
  axis += `<text x="42" y="32" text-anchor="end" class="mg-ax">kell</text>`;
  // tuul + puhang
  const [wa, wb] = Y.wind;
  let vmax = 5;
  for (let i = c; i <= last; i++) vmax = Math.max(vmax, conv(M.g[i] ?? M.w[i] ?? 0));
  const ymax = Math.ceil(vmax * 1.15 / 5) * 5;
  const yw = (ms) => wb - (conv(ms) / ymax) * (wb - wa);
  const pts = (arr) => { const o = []; for (let i = c; i <= last; i++) if (arr[i] != null) o.push([x(i), yw(arr[i])]); return o; };
  const line = (p) => p.map((q, k) => `${k ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('');
  const pw = pts(M.w), pg = pts(M.g);
  const stops = WIND_STOPS.map(([kn, col]) => `<stop offset="${Math.min(1, conv(kn / KN) / ymax).toFixed(3)}" stop-color="${col}"/>`).join('');
  g += `<defs><linearGradient id="mgw" gradientUnits="userSpaceOnUse" x1="0" y1="${wb}" x2="0" y2="${wa}">${stops}</linearGradient></defs>`;
  for (let v = 0; v <= ymax; v += ymax > 30 ? 10 : 5) { const yy = yw(toMs(v)); g += `<line x1="0" x2="${W}" y1="${yy}" y2="${yy}" class="mg-grid"/>`; if (v) axis += `<text x="42" y="${yy + 3}" text-anchor="end" class="mg-ax">${v}</text>`; }
  lab('wind', 'Tuul', S.unit === 'kn' ? 'kn' : 'm/s');
  if (pg.length && pw.length) g += `<path d="${line(pg)}L${line(pw.slice().reverse()).slice(1)}Z" class="mg-gust"/>`;
  if (pw.length) g += `<path d="${line(pw)}L${pw[pw.length - 1][0]},${wb}L${pw[0][0]},${wb}Z" fill="url(#mgw)" opacity=".9"/><path d="${line(pw)}" class="mg-wl"/>`;
  if (pg.length) g += `<path d="${line(pg)}" class="mg-gl"/>`;
  for (let i = c; i <= last; i++) if (hourOf(i) % 3 === 0) {
    if (M.w[i] != null) g += `<text x="${x(i)}" y="${Math.min(wb - 4, yw(M.w[i]) + 13)}" text-anchor="middle" class="mg-v mg-wv">${fw(M.w[i])}</text>`;
    if (M.g[i] != null) g += `<text x="${x(i)}" y="${yw(M.g[i]) - 5}" text-anchor="middle" class="mg-gv">${fw(M.g[i])}</text>`;
  }
  // suund
  const [da] = Y.dir;
  for (let i = c; i <= last; i++) if (hourOf(i) % 3 === 0 && M.d[i] != null) g += `<g transform="translate(${x(i)},${da + 15}) rotate(${Math.round(M.d[i] + 180)})"><path d="M0 9V-9M0 -9l-5 5M0 -9l5 5" class="mg-arr"/></g>`;
  lab('dir', 'Suund');
  // temperatuur
  const [ta, tb] = Y.temp;
  const tv = []; for (let i = c; i <= last; i++) if (M.t[i] != null) tv.push(M.t[i]);
  if (tv.length) {
    const tmin = Math.floor(Math.min(...tv) - 1), tmax = Math.ceil(Math.max(...tv) + 2), yt = (t) => tb - (t - tmin) / (tmax - tmin) * (tb - ta);
    const pt = []; for (let i = c; i <= last; i++) if (M.t[i] != null) pt.push([x(i), yt(M.t[i])]);
    g += `<path d="${line(pt)}" class="mg-tl"/>`;
    for (let i = c; i <= last; i++) if (M.t[i] != null && hourOf(i) % 3 === 0) g += `<text x="${x(i)}" y="${yt(M.t[i]) - 6}" text-anchor="middle" class="mg-v mg-tv">${Math.round(M.t[i])}°</text>`;
  }
  lab('temp', 'Temp', '°C');
  // vihm
  const [ra, rb] = Y.rain;
  const rmax = Math.max(2, ...Array.from({ length: N }, (_, k) => M.p[c + k] || 0));
  for (let i = c; i <= last; i++) {
    const p = M.p[i] || 0, th = (M.code && M.code[i] >= 95) || (!view.model && Object.values(spot.wx).some((m) => m.code && m.code[i] >= 95));
    if (p >= 0.1) {
      const h = Math.max(2, p / rmax * (rb - ra - 12));
      g += `<rect x="${x(i) - PX / 2 + 1.5}" y="${rb - h}" width="${PX - 3}" height="${h}" rx="2" class="mg-rain"/>`;
      if (p >= 0.5) g += `<text x="${x(i)}" y="${rb - h - 3}" text-anchor="middle" class="mg-rv">${fd(p)}</text>`;
    }
    if (th) g += `<text x="${x(i)}" y="${ra + 10}" text-anchor="middle" class="mg-th">⚡</text>`;
  }
  g += `<line x1="0" x2="${W}" y1="${rb}" y2="${rb}" class="mg-grid"/>`;
  lab('rain', 'Vihm', 'mm/h');
  // laine
  if (hasSea) {
    const [la, lb] = Y.wave;
    const hm = Math.max(1, ...sea.filter(Boolean).map((q) => q.h)) * 1.25;
    const pl = []; sea.forEach((q, k) => { if (q) pl.push([x(c + k), lb - q.h / hm * (lb - la)]); });
    if (pl.length) g += `<path d="${line(pl)}L${pl[pl.length - 1][0]},${lb}L${pl[0][0]},${lb}Z" class="mg-wave"/><path d="${line(pl)}" class="mg-wavel"/>`;
    sea.forEach((q, k) => { if (q && hourOf(c + k) % 3 === 0) g += `<text x="${x(c + k)}" y="${lb - q.h / hm * (lb - la) - 5}" text-anchor="middle" class="mg-v">${fd(q.h)}</text>`; });
    lab('wave', 'Laine', 'm');
  }
  const legend = `<div class="mg-legend"><span><i class="lg-w"></i>Tuul</span><span><i class="lg-g"></i>Puhang</span><span><i class="lg-t"></i>Temperatuur</span><span><i class="lg-r"></i>Vihm</span>${hasSea ? '<span><i class="lg-s"></i>Laine</span>' : ''}<span><i class="lg-n"></i>Öö</span></div>`;
  return `<div class="mgwrap"><svg class="mg-axis" width="48" height="${H}" aria-hidden="true">${axis}</svg>
    <div class="mg" tabindex="0" aria-label="Ennustusgraafik"><svg width="${W}" height="${H}" role="img" aria-label="Tuul, puhang, suund, temperatuur ja vihm graafikuna">${g}</svg></div></div>${legend}`;
}

/* Väike spoti kaart: tuulejooned voolavad praeguse tuule suunas ja kiirusega. */
function spotMiniMap(spot, n) {
  const el = document.getElementById('smap');
  if (!el || !window.L) return;
  const m = L.map(el, { zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, touchZoom: false, boxZoom: false, keyboard: false, tap: false });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap', className: 'mono' }).addTo(m);
  m.setView([spot.lat, spot.lon], 12);
  L.marker([spot.lat, spot.lon], { icon: L.divIcon({ html: '<div class="sm-pin"></div>', className: '', iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false }).addTo(m);
  view.spotMap = m;
  addGeo(m, false).catch(() => {});
  const cv = document.getElementById('swind'), box = cv.parentElement;
  cv.width = box.clientWidth; cv.height = box.clientHeight;
  const ctx = cv.getContext('2d');
  if (n.d == null || n.w == null) return;
  // kiirus kasvab tuulega järsemalt kui lineaarselt: nõrk tuul hiilib, tugev tormab (umbes 12× vahe 2 ja 20 m/s vahel)
  const rad = n.d * RAD, sp = 0.15 + Math.pow(Math.min(n.w, 25) / 25, 1.3) * 4;
  const vx = -Math.sin(rad) * sp, vy = Math.cos(rad) * sp;             // tuul puhub suunast d -> d+180
  const P = Array.from({ length: Math.round(cv.width * cv.height / 900) }, () => ({ x: Math.random() * cv.width, y: Math.random() * cv.height, a: Math.random() * 60 }));
  let tick = 0;
  const loop = (now = 0) => {
    view.spotRaf = requestAnimationFrame(loop);
    if (document.hidden || now - tick < 30) return;
    tick = now;
    ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = 'rgba(0,0,0,.10)'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1 + Math.min(n.w, 20) / 20; ctx.beginPath();
    for (const q of P) {
      ctx.moveTo(q.x, q.y); q.x += vx; q.y += vy; ctx.lineTo(q.x, q.y); q.a++;
      if (q.x < -5 || q.x > cv.width + 5 || q.y < -5 || q.y > cv.height + 5 || q.a > 70) { q.x = Math.random() * cv.width; q.y = Math.random() * cv.height; q.a = 0; }
    }
    ctx.stroke();
  };
  loop();
}
function stopSpotMap() {
  if (view.spotRaf) cancelAnimationFrame(view.spotRaf);
  view.spotRaf = null;
  if (view.spotMap) { view.spotMap.remove(); view.spotMap = null; }
}

function renderSpot(name) {
  const spot = DATA.spots.find((s) => s.name === name);
  if (!spot) { location.hash = '#/'; return; }
  const c = cur();
  const n = nowOf(spot);
  const st = status(spot, n.w, n.d, c);
  const src = n.obs ? `${esc(spot.obs.station)} jaam · ${ago(spot.obs.time)}` : 'ennustus, mõõtmist pole';

  // Värviline ennustustabel: 48 h tunni kaupa, edasi 3 h kaupa kuni 7 päeva.
  const models = Object.keys(spot.wx);
  const ranked = spot.acc?.models || [];
  const order = [...ranked.map((r) => r.model).filter((m) => spot.wx[m]), ...models.filter((m) => !ranked.some((r) => r.model === m))];
  if (view.model && !spot.wx[view.model]) view.model = null;
  const M = view.model ? spot.wx[view.model] : spot.mean;
  const cols = [];
  for (let i = c; i < DATA.hours; i++) if (M.w[i] != null && (i < c + 48 || (i < c + 168 ? hourOf(i) % 3 === 0 : hourOf(i) % 6 === 0))) cols.push(i);
  const hasSea = spot.wave && cols.some((i) => seaMean(spot, i));
  const dayRow = [];
  for (const i of cols) {
    const last = dayRow[dayRow.length - 1];
    if (last && last.k === dayKey(i)) last.n++;
    else dayRow.push({ k: dayKey(i), n: 1, i });
  }
  const cn = (i) => [i !== cols[0] && dayKey(i) !== dayKey(cols[cols.indexOf(i) - 1]) ? 'sep' : '', isDay(spot, i) ? '' : 'nt'].filter(Boolean).join(' ');
  const cls = (i, more = '') => { const k = [cn(i), more].filter(Boolean).join(' '); return k ? ` class="${k}"` : ''; };
  const row = (label, f, extra = '') => `<tr${extra}><th scope="row">${label}</th>${cols.map((i) => {
    let out = f(i), more = '';
    const m = out.match(/^ class="([^"]*)"/);
    if (m) { more = m[1]; out = out.slice(m[0].length); }
    return `<td${cls(i, more)}${out}</td>`;
  }).join('')}</tr>`;
  const sportsOn = S.sports.filter((x) => x.on);
  const sportRow = (sp) => row(esc(sp.name), (i) => {
    const w = M.w[i];
    if (w == null) return '>';
    if (sp.wave && !waveOk(spot, i)) return '>';
    const fit = sp.gear.filter((g) => w >= g.min && w <= g.max).sort((x, y) => Math.abs(w - (x.min + x.max) / 2) - Math.abs(w - (y.min + y.max) / 2))[0];
    if (!fit) return sp.gear.length && w > Math.max(...sp.gear.map((g) => g.max)) ? ' class="gearc over" title="Liiga tugev">!' : '>';
    const dirOk = !(S.useDirs && spot.good_dirs.length && !inRanges(M.d[i], spot.good_dirs));
    return ` class="gearc ${dirOk ? 'ok' : 'bad'}" title="${esc(fit.name)}${dirOk ? '' : ' (vale suund)'}">${esc(fit.name.replace(/\s*m$/, ''))}`;
  }, ' class="sportrow"');
  const thunder = (i) => (view.model ? [M] : Object.values(spot.wx)).some((m) => m.code && m.code[i] >= 95);
  const mpick = `
    <div class="mpick" role="group" aria-label="Mudel">
      <button data-act="model" data-v="" aria-pressed="${!view.model}">Keskmine</button>
      ${order.map((m, k) => `<button data-act="model" data-v="${esc(m)}" aria-pressed="${view.model === m}">${esc(DATA.models[m]?.name || m)}${k === 0 && ranked.length && ranked[0].model === m && ranked[0].n >= 72 ? ' <i>täpseim</i>' : ''}</button>`).join('')}
    </div>`;
  const table = `
    <div class="wg" tabindex="0" aria-label="Ennustustabel">
      <table>
        <thead>
          <tr class="days"><th></th>${dayRow.map((d) => `<td colspan="${d.n}"${d.i !== cols[0] ? ' class="sep"' : ''}>${d.n >= 3 ? `${relDay(d.i)} <span>${Number(d.k.slice(8))}.</span>` : ''}</td>`).join('')}</tr>
          <tr class="hh"><th scope="row">Kell</th>${cols.map((i) => `<td${cls(i)}>${fmtH(i)}</td>`).join('')}</tr>
        </thead>
        <tbody>
          ${row(`Tuul <small>${S.unit === 'kn' ? 'kn' : 'm/s'}</small>`, (i) => ` style="${cellStyle(windC(M.w[i]))}"><b>${fw(M.w[i])}</b>`)}
          ${row('Puhang', (i) => ` style="${cellStyle(windC(M.g[i]))}">${fw(M.g[i])}`)}
          ${row('Suund', (i) => `>${arrow(M.d[i], 17, '#0E1A24')}`)}
          ${!FIT ? '' : sportsOn.length ? sportsOn.map(sportRow).join('') : row('Sobib', (i) => { const st2 = status(spot, M.w[i], M.d[i], i); return `><i class="fit" style="background:${st2 ? st2.bar : 'transparent'}"></i>`; })}
          ${hasSea ? row('Laine <small>m</small>', (i) => { const q = seaMean(spot, i); return ` style="${cellStyle(scale(WAVE_STOPS, q ? q.h : null))}">${q ? fd(q.h) : ''}`; }) : ''}
          ${hasSea ? row('Periood <small>s</small>', (i) => { const q = seaMean(spot, i); return `>${q && q.per ? Math.round(q.per) : ''}`; }) : ''}
          ${row('Temp <small>°C</small>', (i) => ` style="${cellStyle(scale(TEMP_STOPS, M.t[i]))}">${M.t[i] != null ? Math.round(M.t[i]) : ''}`)}
          ${row('Vihm <small>mm</small>', (i) => { const pr = M.p[i]; return thunder(i) ? ' class="thunder" title="Äikese oht">⚡' : pr >= 0.1 ? ` style="${cellStyle(scale(RAIN_STOPS, pr))}">${fd(pr)}` : '>'; })}
        </tbody>
      </table>
    </div>`;

  const days = [];
  const seen = new Set();
  for (let i = c; i < DATA.hours && days.length < 14; i++) {
    const k = dayKey(i);
    if (seen.has(k)) continue;
    seen.add(k);
    const idx = [];
    for (let j = i; j < DATA.hours && dayKey(j) === k; j++) if (isDay(spot, j) && spot.mean.w[j] != null) idx.push(j);
    if (!idx.length) continue;
    const ws = idx.map((j) => spot.mean.w[j]);
    const good = idx.filter(goodAt(spot));
    let ds;
    if (good.length) ds = ST.good;
    else if (Math.max(...ws) > range()[1]) ds = ST.strong;
    else if (idx.some((j) => (status(spot, spot.mean.w[j], spot.mean.d[j], j) || {}).key === 'dir')) ds = ST.dir;
    else ds = ST.weak;
    const lo = Math.min(...ws), hi = Math.max(...ws);
    days.push(`<div class="li"><div class="d">${relDay(i)}</div><div class="r"><span class="wc" style="${cellStyle(windC(lo))}">${fw(lo)}</span><span class="wc" style="${cellStyle(windC(hi))}">${fw(hi)}</span><span class="ddir" role="img" aria-label="Tuul ${dirFrom(spot.mean.d[idx[idx.length >> 1]])}" title="Tuul ${dirFrom(spot.mean.d[idx[idx.length >> 1]])}">${arrow(spot.mean.d[idx[idx.length >> 1]], 18, '#0E1A24')}</span>${pill(ds)}</div></div>`);
  }

  let waveLine = '';
  if (spot.wave && seaMean(spot, c)) {
    const ww = windows(spot, c, c + 72, (i) => waveOk(spot, i))[0];
    waveLine = `<div class="note-wave">${ww ? `Lainesõit: <b>${relDay(ww.s).toLowerCase()} kell ${span(ww)}</b>` : 'Lähipäevil lainesõiduks ei paista.'}</div>`;
  }

  // kui täpne ennustus on olnud (minevik)
  let acc = '';
  const A = spot.acc;
  if (A && A.mean && A.mean.n >= 72) {
    const less = (b) => (Math.abs(conv(b)) < 0.3 ? 'ei kaldu kummalegi poole' : `keskmiselt ${fd(Math.abs(conv(b)))} ${b < 0 ? 'liiga vähe' : 'liiga palju'}`);
    acc = `<details class="more" ${view.accOpen ? 'open' : ''} data-act="accdetails">
      <summary>Kui täpne ennustus on olnud</summary>
      <p class="acc-t">Viimased 7 päeva</p>
      ${chart(spot, true)}
      <p class="acc-t">Mudelite viga viimase ${A.days} päeva jooksul</p>
      ${A.models.map((r) => `<div class="li"><div class="d">${esc(DATA.models[r.model]?.name || r.model)}<div class="dd">${less(r.bias)}</div></div><div class="r">± ${fd(conv(r.mae))} ${U()}</div></div>`).join('')}
      <p class="small">Võrdleme päev varem tehtud ennustust ${esc(A.station)} jaamas mõõdetud tuulega${A.km != null ? ` (spotist ${A.km < 1 ? 'alla 1' : Math.round(A.km)} km)` : ''}. Väiksem number on täpsem.</p>
    </details>`;
  }

  const mbtns = Object.keys(spot.wx).map((m) => `<button data-act="hl" data-v="${esc(m)}" aria-pressed="${view.hl === m}">${esc(DATA.models[m]?.name || m)}</button>`).join('');
  const water = spot.obs?.water ?? (spot.water ? spot.water[c] : null);
  const air = spot.obs?.t ?? spot.mean.t[c];

  app.innerHTML = `
    <div class="navrow">
      <a href="#/">‹ Tagasi</a>
      <h1>${esc(spot.name)}</h1>
      <div style="min-width:80px;display:flex;justify-content:flex-end"><button class="iconbtn" data-act="fav" data-v="${esc(spot.name)}" aria-pressed="${isFav(spot.name)}" aria-label="${isFav(spot.name) ? 'Eemalda lemmikutest' : 'Lisa lemmikuks'}">${star(isFav(spot.name), 22)}</button></div>
    </div>

    <section class="card nowcard g" style="--wc:${windC(n.w).bg};background:${windC(n.w).bg};color:${windC(n.w).fg}">
      <div class="col" style="gap:6px">
        <div class="lbl">Tuul praegu</div>
        <div style="display:flex;align-items:baseline;gap:8px"><div class="big sg" title="Tuul–puhang">${fw(n.w)}${n.g != null && fw(n.g) !== fw(n.w) ? `<i class="dash">–</i>${fw(n.g)}` : ''}</div><div style="font-size:16px;font-weight:500">${U()}</div></div>
        ${n.d != null ? `<div style="font-size:14px">Tuul ${dirFrom(n.d)}</div>` : ''}
        <div class="tags">${pill(st)}<span class="chip">${src}</span></div>
      </div>
      <div class="compwrap">
        <div class="compass" aria-hidden="true"><span class="n">P</span><span class="s">L</span><span class="w">LÄ</span><span class="e">I</span>${arrow(n.d, 48, windC(n.w).fg)}</div>
        ${n.d != null ? `<div class="deg">${Math.round(n.d) % 360}°</div>` : ''}
      </div>
    </section>

    <button class="spotmap" id="spotmap" style="--mc:rgb(${colorFor('wind', (n.w || 0) * KN)})" data-act="openmap" data-v="${esc(spot.name)}" aria-label="Ava suur kaart: ${esc(spot.name)}">
      <div id="smap"></div><canvas id="swind" aria-hidden="true"></canvas>
      <span class="smlbl">${n.d != null ? `${arrow(n.d, 12, '#fff')} ${dirFrom(n.d)} · ` : ''}${fw(n.w)}${n.g != null ? `–${fw(n.g)}` : ''} ${U()}</span>
    </button>

    <div class="blk">
      <div class="sec"><h2>Ennustus</h2>
        <div class="seg vsw" role="group" aria-label="Vaade"><button data-act="fcview" data-v="table" aria-pressed="${view.fcView !== 'chart'}">Tabel</button><button data-act="fcview" data-v="chart" aria-pressed="${view.fcView === 'chart'}">Graafik</button></div></div>
      ${mpick}
      ${view.fcView === 'chart' ? meteogram(spot, M, c) : table}
      ${FIT ? waveLine : ''}
      ${view.fcView === 'chart' ? '' : `<div class="key">${FIT ? '<span><i style="background:#60A5FA"></i>Sobiv puri / varustus</span>' : ''}<span><i style="background:#E4E9EE"></i>Öö</span>${FIT ? `<span><i style="background:#F97316"></i>Liiga tugev</span>${spot.good_dirs.length && S.useDirs ? '<span><i style="background:#C5CED7"></i>Vale suund</span>' : ''}` : ''}</div>`}
    </div>

    <div class="blk">
      <h2>Järgmised päevad</h2>
      <div class="list">${days.join('')}</div>
    </div>


    <details class="more" ${view.open ? 'open' : ''} data-act="details">
      <summary>Kõik mudelid</summary>
      <div class="seg" role="group" aria-label="Periood" style="margin:4px 0 8px">
        <button data-act="range" data-v="48" aria-pressed="${view.range === 48}">2 päeva</button>
        <button data-act="range" data-v="168" aria-pressed="${view.range === 168}">7 päeva</button>
      </div>
      ${chart(spot)}
      <div class="mlist">${mbtns}</div>
      <div class="li"><div class="d">Õhk / vesi</div><div class="r">${air != null ? fd(air) + ' °C' : '–'} / ${water != null ? fd(water) + ' °C' : '–'}</div></div>
    </details>

    ${acc}
    ${spot.custom ? `<div class="custom-note">Sinu lisatud spot · ennustus Open-Meteost (${spot.lat}, ${spot.lon}) · mõõtejaama pole<button class="lt-btn" data-act="delspot" data-v="${esc(spot.name)}">Eemalda spot</button></div>` : ''}`;
  const mp = app.querySelector('.mpick'), sel = mp && mp.querySelector('[aria-pressed="true"]');
  spotMiniMap(spot, n);
  if (sel) mp.scrollLeft = sel.offsetLeft - mp.offsetLeft - 20;
}

/* ---------- 2 · Kaart: kihid, mudelid, ajatelg, puudutus ---------- */
// Värviskaalad oma ühikus (tuul sõlmedes, temp °C, vihm mm/h, laine m).
const LAYERS = {
  wind: { name: 'Tuul', key: 'w', stops: [[0, [98, 113, 183]], [4, [57, 97, 159]], [8, [74, 148, 169]], [12, [77, 141, 123]], [16, [83, 165, 83]], [20, [53, 159, 53]], [24, [167, 157, 81]], [28, [159, 127, 58]], [32, [161, 108, 92]], [40, [129, 58, 78]]], dom: [0, 40] },
  gust: { name: 'Puhangud', key: 'g', dom: [0, 40] },
  rain: { name: 'Vihm', key: 'p', stops: [[0.1, [120, 170, 230]], [1, [60, 120, 220]], [3, [40, 80, 200]], [6, [150, 60, 200]], [10, [220, 60, 140]], [20, [230, 40, 40]]], dom: [0, 10] },
  temp: { name: 'Temp', key: 't', stops: [[-20, [115, 70, 170]], [-10, [80, 110, 200]], [-5, [95, 150, 210]], [0, [140, 190, 215]], [5, [110, 175, 150]], [10, [165, 190, 90]], [15, [220, 190, 80]], [20, [225, 140, 60]], [25, [200, 80, 60]], [30, [150, 40, 60]]], dom: [-15, 25] },
  wave: { name: 'Lained', key: 'h', stops: [[0, [190, 215, 240]], [0.25, [150, 190, 230]], [0.5, [100, 160, 220]], [1, [60, 120, 210]], [1.5, [70, 80, 200]], [2, [130, 60, 190]], [3, [200, 50, 150]], [4, [230, 60, 60]]], dom: [0, 3] },
};
LAYERS.gust.stops = LAYERS.wind.stops;
LAYERS.wind.dom = LAYERS.gust.dom = [0, 40];
const LAYER_ICONS = {
  wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8"/>',
  gust: '<path d="M3 7h9a2.5 2.5 0 1 0-2.5-2.5M3 11h14M3 15h10a2.5 2.5 0 1 1-2.5 2.5"/><path d="M19 9l2 2-2 2"/>',
  rain: '<path d="M7 15a5 5 0 1 1 9.6-2H17a3.5 3.5 0 0 1 0 7H7a3.5 3.5 0 0 1 0-7z" transform="translate(0 -4)"/><path d="M9 19l-1 2M13 19l-1 2M17 19l-1 2"/>',
  temp: '<path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0z"/><path d="M12 9v7"/>',
  wave: '<path d="M2 15c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2M2 19c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2M6 10c0-3 3-5 6-5 2 0 3 1 3 2"/>',
};
const MAP_MODELS = { best: ['Auto', null], ecmwf: ['ECMWF', 'ecmwf_ifs'], icon: ['ICON-EU', 'icon_eu'], gfs: ['GFS', 'gfs_global'] };

function colorFor(layer, v) {
  const st = LAYERS[layer].stops;
  if (v <= st[0][0]) return st[0][1];
  for (let i = 1; i < st.length; i++) if (v <= st[i][0]) {
    const [a, ca] = st[i - 1], [b, cb] = st[i], t = (v - a) / (b - a);
    return [0, 1, 2].map((k) => Math.round(ca[k] + (cb[k] - ca[k]) * t));
  }
  return st[st.length - 1][1];
}
// väärtus kihi omas ühikus (tuul m/s -> sõlmed värvi jaoks tehakse eraldi)
function fmtLayer(layer, v) {
  if (v == null) return '–';
  if (layer === 'wind' || layer === 'gust') return `${fw(v)} <small>${S.unit === 'kn' ? 'kn' : 'm/s'}</small>`;
  if (layer === 'temp') return `${Math.round(v)}°`;
  if (layer === 'rain') return `${v < 0.1 ? '0' : fd(v)} <small>mm</small>`;
  return `${fd(v)} <small>m</small>`;
}

const grids = {};
let map = null, raf = null;
async function loadGrid(name) {
  const old = grids[name];
  if (old && Date.now() - old.fetched < 30 * 60e3) return old;
  const r = await fetch(`grid-${name}.json`, { cache: 'no-cache' });
  if (!r.ok) throw new Error(r.status === 404 ? 'kaardi faili pole, käivita mapgrid.py' : `kaart ${r.status}`);
  const j = await r.json();
  const g = { fetched: Date.now(), start: Date.parse(j.start), grid: j.grid, generated: j.generated };
  const T = (j.w || j.h).length;
  g.T = T;
  const sc = (arr) => arr.map((row) => row.map((x) => (x == null ? null : x / 10)));
  if (j.w) {
    g.w = sc(j.w); g.g = sc(j.g); g.t = sc(j.t); g.p = sc(j.p); g.d = j.d;
    g.u = g.w.map((row, t) => row.map((s, k) => (s == null || g.d[t][k] == null ? 0 : -s * Math.sin(g.d[t][k] * RAD))));
    g.v = g.w.map((row, t) => row.map((s, k) => (s == null || g.d[t][k] == null ? 0 : -s * Math.cos(g.d[t][k] * RAD))));
    let last = T - 1;
    while (last > 0 && g.w[last].every((x) => x == null)) last--;
    g.last = last;
  } else g.h = sc(j.h);
  grids[name] = g;
  return g;
}
/** Bilineaarne väärtus; puuduvad nurgad (nt laine maismaal) jäetakse välja. */
function sampleG(g, field, t, lat, lon, fill = false) {
  const G = g.grid, f = g[field] && g[field][t];
  if (!f) return null;
  const fx = (lon - G.lon0) / G.dlon, fy = (lat - G.lat0) / G.dlat;
  if (fx < -0.5 || fy < -0.5 || fx > G.nlon - 0.5 || fy > G.nlat - 0.5) return null;
  const cx = Math.max(0, Math.min(G.nlon - 1.001, fx)), cy = Math.max(0, Math.min(G.nlat - 1.001, fy));
  const i = Math.floor(cx), j = Math.floor(cy), a = cx - i, b = cy - j, N = G.nlon;
  const pts = [[f[j * N + i], (1 - a) * (1 - b)], [f[j * N + i + 1], a * (1 - b)], [f[(j + 1) * N + i], (1 - a) * b], [f[(j + 1) * N + i + 1], a * b]];
  let s = 0, wsum = 0;
  for (const [v, w] of pts) if (v != null) { s += v * w; wsum += w; }
  if (wsum > (fill ? 0 : 0.15)) return s / wsum;
  if (!fill) return null;
  // ranniku lähedal (mere ruudustikus maismaa): lähimate merepunktide keskmine
  for (let r = 1; r <= 2; r++) {
    let n = 0, sum = 0;
    for (let dj = -r; dj <= r + 1; dj++) for (let di = -r; di <= r + 1; di++) {
      const jj = j + dj, ii = i + di;
      if (jj < 0 || ii < 0 || jj >= G.nlat || ii >= G.nlon) continue;
      const v = f[jj * N + ii];
      if (v != null) { sum += v; n++; }
    }
    if (n) return sum / n;
  }
  return null;
}
function gT(g) {
  if (!g) return 0;
  const key = view.mapHour + ':' + DATA.start;
  if (g._k !== key) { g._k = key; g._t = Math.max(0, Math.min(g.T - 1, Math.round((Date.parse(DATA.start) + (cur() + view.mapHour) * 3600e3 - g.start) / 3600e3))); }
  return g._t;
}
const layerGrid = () => (view.mapLayer === 'wave' ? grids.sea : grids[view.mapModel]);
const wideGrid = (wave) => (wave ? grids.seawide : grids.wide);
/** Eesti tihe ruudustik, väljaspool seda Läänemere lai ruudustik. */
function samp(g, wide, field, lat, lon, fill = false) {
  const v = g ? sampleG(g, field, gT(g), lat, lon, fill) : null;
  if (v == null) return wide ? sampleG(wide, field, gT(wide), lat, lon, fill) : null;
  if (!wide) return v;
  // tiheda ruudustiku serval läheb väärtus sujuvalt laiaks üle (0,8 kraadi), muidu jääks kaardile sirge värviserv
  const G = g.grid, e = Math.min(lat - G.lat0, G.lat0 + (G.nlat - 1) * G.dlat - lat, (lon - G.lon0) / 2, (G.lon0 + (G.nlon - 1) * G.dlon - lon) / 2);
  if (e >= 0.8) return v;
  const o = sampleG(wide, field, gT(wide), lat, lon, fill), k = Math.max(0, e / 0.8);
  return o == null ? v : v * k + o * (1 - k);
}

function spotVal(s, layer, i) {
  const mk = MAP_MODELS[view.mapModel][1];
  const src = (mk && s.wx[mk]) || s.mean;
  const live = view.mapHour === 0 && s.obs && !mk;
  if (layer === 'wind') return { v: live ? s.obs.w : src.w[i], d: live ? s.obs.d : src.d[i] };
  if (layer === 'gust') return { v: live ? s.obs.g : src.g[i], d: src.d[i] };
  if (layer === 'temp') return { v: live && s.obs.t != null ? s.obs.t : src.t[i], d: src.d[i] };
  if (layer === 'rain') return { v: src.p[i], d: src.d[i] };
  const q = seaMean(s, i);
  return { v: q ? q.h : null, d: q ? q.dir : null };
}

/* Aluskaart: rannajoon, järved, suuremad teed ja linnad failist rand.json (vt tools/rannajoon.py). */
let geoP = null;
function loadGeo() {
  geoP = geoP || fetch('rand.json?v=3').then((r) => { if (!r.ok) throw new Error('rand ' + r.status); return r.json(); }).then((j) => {
    const dec = (rs) => rs.map((q) => { const o = []; let x = 0, y = 0; for (let i = 0; i < q.length; i += 2) { x += q[i]; y += q[i + 1]; o.push([y / 1e4, x / 1e4]); } return o; });
    // rõnga lõigud, mis jooksevad mööda andmete lõikekohta, ei ole rannajoon
    const lines = (rs) => rs.flatMap((ring) => {
      const out = []; let cur = [ring[0]];
      for (let i = 1; i < ring.length; i++) {
        const a = ring[i - 1], b = ring[i];
        if ((a[0] === b[0] && j.edges.lat.includes(a[0])) || (a[1] === b[1] && j.edges.lon.includes(a[1]))) { if (cur.length > 1) out.push(cur); cur = [b]; } else cur.push(b);
      }
      if (cur.length > 1) out.push(cur);
      return out;
    });
    const land = [...dec(j.land), ...dec(j.wide)], lakes = [...dec(j.lakes), ...dec(j.widelakes)];
    // kaugelt vaates jäävad pisisaared ja väikesed järved välja (muidu on rannik üks tume segadus)
    const big = (ls, deg) => ls.filter((l) => { let a = 99, b = -99, c = 99, d = -99; for (const [y, x] of l) { a = Math.min(a, y); b = Math.max(b, y); c = Math.min(c, x); d = Math.max(d, x); } return Math.max(b - a, (d - c) / 2) > deg; });
    const coast = lines(land), shores = lines(lakes);
    return { seams: dec(j.seams), land, lakes, coast, shores, coastBig: big(coast, 0.05), shoresBig: big(shores, 0.18), roads: dec(j.roads), roads2: dec(j.roads2) };
  }).catch((e) => { geoP = null; throw e; });
  return geoP;
}
const PLACES = [['Tallinn', 59.437, 24.745, 0], ['Helsinki', 60.170, 24.941, 0], ['Tartu', 58.378, 26.729, 0], ['Pärnu', 58.386, 24.500, 0], ['Riia', 56.949, 24.105, 0], ['Stockholm', 59.329, 18.069, 0], ['Turu', 60.452, 22.267, 0], ['Peterburi', 59.939, 30.316, 0],
  ['Narva', 59.377, 28.190, 7], ['Haapsalu', 58.943, 23.541, 7], ['Kuressaare', 58.253, 22.485, 7], ['Kärdla', 58.998, 22.749, 7], ['Viljandi', 58.364, 25.590, 7], ['Rakvere', 59.346, 26.356, 7], ['Võru', 57.834, 27.019, 7], ['Valga', 57.777, 26.047, 7],
  ['Paldiski', 59.357, 24.053, 8], ['Paide', 58.886, 25.557, 8], ['Rapla', 59.008, 24.793, 8], ['Loksa', 59.582, 25.722, 8], ['Kunda', 59.500, 26.540, 8], ['Virtsu', 58.575, 23.512, 8], ['Häädemeeste', 58.078, 24.497, 8], ['Orissaare', 58.561, 23.083, 8],
  ['Keila', 59.304, 24.414, 9], ['Maardu', 59.477, 25.025, 9], ['Saue', 59.323, 24.551, 9], ['Kehra', 59.336, 25.331, 9], ['Käina', 58.829, 22.782, 9], ['Lihula', 58.691, 23.844, 9]];
/** Joonistab maa, teed ja rannajoone kaardile m. full = ka teed ja linnanimed. */
function addGeo(m, full = true) {
  if (!m.getPane('land')) for (const [n, z] of [['land', 160], ['coast', 210], ['places', 220]]) { const p = m.createPane(n); p.style.zIndex = z; p.style.pointerEvents = 'none'; }
  return loadGeo().then((G) => {
    if (!m.getPane('coast')) return null;
    const dark = isDark(), opt = (pane) => ({ renderer: L.canvas({ pane, padding: 0.4 }), interactive: false });
    const lo = opt('land'), co = opt('coast'), out = {};
    if (full) {
      const fill = { ...lo, stroke: false, fillRule: 'evenodd' };
      // lainete kihil on maa kinni kaetud, mujal ainult õrn toon
      out.land = L.polygon([...G.land, ...G.lakes], fill); out.solid = L.polygon([...G.land], fill);
      out.seams = L.polyline(G.seams, { ...lo, lineCap: 'butt' }).addTo(m);
      const rc = dark ? '#9AA7B4' : '#6B7178';
      L.polyline(G.roads, { ...co, color: rc, weight: 1, opacity: 0.6 }).addTo(m);
      out.roads2 = L.polyline(G.roads2, { ...co, color: rc, weight: 0.8, opacity: 0.45 });
      out.labels = L.layerGroup().addTo(m);
    }
    const shore = L.polyline([], { ...co, color: dark ? '#8FB4E8' : '#2B5C9E', weight: 1, opacity: 0.9 }).addTo(m);
    const coast = L.polyline([], { ...co, color: dark ? '#E8EEF4' : '#0B1B3A', weight: 1.4, opacity: dark ? 0.85 : 1 }).addTo(m);
    let far = null;
    out.update = () => {
      const z = m.getZoom();
      if (far !== z < 8) { far = z < 8; coast.setLatLngs(far ? G.coastBig : G.coast); shore.setLatLngs(far ? G.shoresBig : G.shores); }
      coast.setStyle({ weight: z < 7 ? 0.8 : z < 9 ? 1.2 : 1.6 }); shore.setStyle({ weight: z < 8 ? 0.7 : 1.1 });
      if (!full) return;
      const wave = view.mapLayer === 'wave';
      for (const [l, on] of [[out.land, !wave], [out.solid, wave], [out.roads2, z >= 8]]) if (on !== m.hasLayer(l)) on ? l.addTo(m) : l.remove();
      (wave ? out.solid : out.land).setStyle(wave ? { fillColor: dark ? '#1B2027' : '#F1F2F2', fillOpacity: 1 } : { fillColor: dark ? '#000' : '#26323D', fillOpacity: dark ? 0.32 : 0.09 });
      out.seams.setStyle(wave ? { color: dark ? '#1B2027' : '#F1F2F2', weight: 2, opacity: 1 } : { color: dark ? '#000' : '#26323D', weight: 1, opacity: dark ? 0.12 : 0.04 });
      out.labels.clearLayers();
      for (const [n, la, lon, mz] of PLACES) if (z >= mz && z >= 5.5) L.marker([la, lon], { pane: 'places', interactive: false, keyboard: false, icon: L.divIcon({ html: `<span class="plc${mz ? '' : ' big'}">${n}</span>`, className: '', iconSize: [0, 0] }) }).addTo(out.labels);
    };
    out.update();
    return out;
  });
}

function renderMap() {
  app.classList.add('full');
  const c = cur();
  view.mapModel = view.mapModel || 'best';
  const lay = Object.keys(LAYERS).map((k) => `
    <button data-act="layer" data-v="${k}" aria-pressed="${view.mapLayer === k}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${LAYER_ICONS[k]}</svg><span>${LAYERS[k].name}</span></button>`).join('');
  app.innerHTML = `
    <div class="mapwrap" data-layer="${view.mapLayer}">
      <div id="map" aria-label="Ilmakaart"></div>
      <div class="maptop">
        <label class="search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#56636F" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>
          <input id="q" list="spotlist" aria-label="Otsi spotti" placeholder="Otsi spotti" autocomplete="off">
          <datalist id="spotlist">${DATA.spots.map((s) => `<option value="${esc(s.name)}">`).join('')}</datalist></label>
        <label class="mmodel"><span class="sr">Mudel</span>
          <select id="mmodel" aria-label="Ilmamudel">${Object.entries(MAP_MODELS).map(([k, [n]]) => `<option value="${k}" ${k === view.mapModel ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      </div>
      <div class="mlayers" role="group" aria-label="Kaardikiht">${lay}</div>
      <div class="mnote" id="mnote" hidden></div>
      <div class="mapbottom">
        <div id="sheet"></div>
        <div class="tl">
          <div class="tlrow">
            <div class="tnow" id="tbub"></div>
            <div class="legend" id="legend"></div>
          </div>
          <div class="tlrow">
            <button class="play" data-act="play" id="playbtn" aria-label="Mängi tunnid läbi">▶</button>
            <div class="track" id="track" role="slider" tabindex="0" aria-label="Ennustuse aeg" aria-valuemin="0">
              <div class="tdays" id="tdays"></div>
              <div class="rail"><div class="fill" id="tfill"></div></div>
              <div class="thumb" id="thumb"></div>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  if (!window.L) { document.getElementById('map').innerHTML = '<p class="error">Kaarti ei õnnestunud laadida.</p>'; return; }
  map = L.map('map', { zoomControl: false, attributionControl: true, minZoom: 5, maxZoom: 12, maxBounds: [[52.5, 7.5], [66.8, 32.5]], maxBoundsViscosity: 0.8 });
  const mkPane = (name, z) => { const p = map.createPane(name); p.style.zIndex = z; p.style.pointerEvents = 'none'; return p; };
  const field = L.DomUtil.create('canvas', 'wcanvas', mkPane('field', 150));
  const parts = L.DomUtil.create('canvas', 'wcanvas', mkPane('parts', 450));
  // tänavakaart tuleb nähtavale alles päris lähedal; kaugemal piisab oma aluskaardist
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { className: 'mono', minZoom: 11 }).addTo(map);
  map.attributionControl.setPrefix(false).addAttribution('© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>');
  if (matchMedia('(hover: hover)').matches) L.control.zoom({ position: 'topleft', zoomInTitle: 'Suurenda', zoomOutTitle: 'Vähenda' }).addTo(map);
  let geo = null;
  const thisMap = map;
  addGeo(map).then((g) => { if (map === thisMap) geo = g; }).catch(() => {});
  map.invalidateSize();
  const fs = view.focusSpot && DATA.spots.find((x) => x.name === view.focusSpot);
  if (fs) { map.setView([fs.lat, fs.lon], 10); view.focusSpot = null; }
  else map.fitBounds(DATA.spots.map((s) => [s.lat, s.lon]), { paddingTopLeft: [30, 120], paddingBottomRight: [70, 170], maxZoom: 8 });
  const place = () => { const p = map.containerPointToLayerPoint([0, 0]); L.DomUtil.setPosition(field, p); L.DomUtil.setPosition(parts, p); };
  const pctx = parts.getContext('2d');
  let P = [];
  const size = () => {
    const el = document.getElementById('map');
    for (const cv of [field, parts]) { cv.width = el.clientWidth; cv.height = el.clientHeight; cv.style.width = el.clientWidth + 'px'; cv.style.height = el.clientHeight + 'px'; }
    P = Array.from({ length: Math.round(parts.width * parts.height / 380) }, () => ({ x: Math.random() * parts.width, y: Math.random() * parts.height, a: Math.random() * 80 }));
  };
  const drawField = () => {
    const g = layerGrid(), layer = view.mapLayer, ctx = field.getContext('2d');
    ctx.clearRect(0, 0, field.width, field.height);
    const isWave = layer === 'wave', gw = wideGrid(isWave);
    if (!g && !gw) return;
    const key = LAYERS[layer].key, cell = 5;
    const w = Math.ceil(field.width / cell), h = Math.ceil(field.height / cell);
    const o = document.createElement('canvas'); o.width = w; o.height = h;
    const oc = o.getContext('2d'), img = oc.createImageData(w, h);
    let drawn = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const ll = map.containerPointToLatLng([x * cell + cell / 2, y * cell + cell / 2]);
      let v = samp(g, gw, key, ll.lat, ll.lng, isWave);
      if (v == null) continue;
      let alpha = 235;
      if (layer === 'wind' || layer === 'gust') v *= KN;
      if (layer === 'rain') { if (v < 0.1) continue; alpha = Math.min(230, 110 + v * 60); }
      drawn++;
      const rgb = colorFor(layer, v), p = (y * w + x) * 4;
      img.data[p] = rgb[0]; img.data[p + 1] = rgb[1]; img.data[p + 2] = rgb[2]; img.data[p + 3] = alpha;
    }
    oc.putImageData(img, 0, 0);
    const note = document.getElementById('mnote');
    if (note) { const empty = drawn === 0; note.hidden = !empty; note.textContent = empty ? (layer === 'rain' ? 'Sel ajal vihma ei ole' : 'Selle kohta andmeid pole') : ''; }
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(o, 0, 0, w * cell, h * cell);
    pctx.clearRect(0, 0, parts.width, parts.height);
  };
  const light = !isDark();
  let tick = 0;
  const loop = (now = 0) => {
    raf = requestAnimationFrame(loop);
    if (now - tick < 30) return;                 // u 30 sammu sekundis igal ekraanil (muidu on 120 Hz telefonis topelt kiirus)
    tick = now;
    const g = grids[view.mapModel];
    if (!g || !g.u || document.hidden) return;
    const W = parts.width, H = parts.height;
    if (view.mapLayer !== 'wind' && view.mapLayer !== 'gust') { if (!pctx.cleared) { pctx.clearRect(0, 0, W, H); pctx.cleared = true; } return; }
    pctx.cleared = false;
    pctx.globalCompositeOperation = 'destination-out';
    pctx.fillStyle = 'rgba(0,0,0,0.08)'; pctx.fillRect(0, 0, W, H);
    pctx.globalCompositeOperation = 'source-over';
    pctx.strokeStyle = light ? 'rgba(16,52,78,0.62)' : 'rgba(255,255,255,0.9)';
    pctx.lineWidth = 1.1; pctx.beginPath();
    // sisse suumides kiireneb vähem (muidu lähedalt vaadates tormavad jooned liiga kiiresti)
    const k = 0.055 * Math.pow(1.1, map.getZoom() - 7);
    for (const q of P) {
      const ll = map.containerPointToLatLng([q.x, q.y]);
      const u = samp(g, grids.wide, 'u', ll.lat, ll.lng), v = samp(g, grids.wide, 'v', ll.lat, ll.lng);
      if (u == null) { q.a = 999; } else { pctx.moveTo(q.x, q.y); q.x += u * k; q.y -= v * k; pctx.lineTo(q.x, q.y); q.a++; }
      if (q.x < 0 || q.x > W || q.y < 0 || q.y > H || q.a > 50 + (q.x % 40)) { q.x = Math.random() * W; q.y = Math.random() * H; q.a = 0; }
    }
    pctx.stroke();
  };
  const show = () => { place(); drawField(); field.style.opacity = 1; parts.style.opacity = 1; };
  map.on('zoomstart', () => { field.style.opacity = 0; parts.style.opacity = 0; });
  map.on('movestart', () => { parts.style.opacity = 0; });
  map.on('moveend zoomend', show);
  map.on('zoomend', () => geo && geo.update());
  map.on('resize', () => { size(); show(); });

  // spotid ja puudutuspunkt
  const layer = L.layerGroup().addTo(map);
  const drawPins = () => {
    const i = c + view.mapHour;
    layer.clearLayers();
    for (const s of DATA.spots) {
      const { v, d } = spotVal(s, view.mapLayer, i);
      const sel = s.name === view.mapSpot, windy = view.mapLayer === 'wind' || view.mapLayer === 'gust';
      // valitud spotil vahemik tuul–puhang, teistel üks number (muidu katavad sildid üksteist)
      let num = fw(v);
      if (sel && windy) {
        const w = spotVal(s, 'wind', i).v, gu = spotVal(s, 'gust', i).v;
        if (w != null) num = `${fw(w)}${gu != null && fw(gu) !== fw(w) ? `–${fw(gu)}` : ''} <small>${U()}</small>${d != null ? ` <small>${Math.round(d) % 360}°</small>` : ''}`;
      }
      const html = `<div class="pin${sel ? ' sel' : ''}"><div class="lab">${windy ? arrow(d, 12, '#0E1A24') : ''}${windy ? num : fmtLayer(view.mapLayer, v).replace(/ <small>.*<\/small>/, '')}</div><div class="dot"></div></div>`;
      L.marker([s.lat, s.lon], { icon: L.divIcon({ html, className: '', iconSize: [sel ? 160 : 60, 44], iconAnchor: [sel ? 80 : 30, 44] }), title: s.name, keyboard: true, zIndexOffset: sel ? 1000 : 0 })
        .on('click', (e) => { L.DomEvent.stopPropagation(e); view.mapSpot = s.name; view.pick = null; drawPins(); drawSheet(); })
        .addTo(layer);
    }
    if (view.pick) {
      const { lat, lng } = view.pick, wave = view.mapLayer === 'wave';
      const v = samp(layerGrid(), wideGrid(wave), LAYERS[view.mapLayer].key, lat, lng);
      const wg = grids[view.mapModel];
      const wv = samp(wg, grids.wide, 'w', lat, lng);
      const u = samp(wg, grids.wide, 'u', lat, lng), vv = samp(wg, grids.wide, 'v', lat, lng);
      const dir = u == null ? null : (Math.atan2(-u, -vv) / RAD + 360) % 360;
      const extra = view.mapLayer === 'wind' || view.mapLayer === 'gust' ? '' : `<em>${arrow(dir, 11, '#0E1A24')} ${fw(wv)}</em>`;
      // tuule ja puhangute kihil kohe vahemik tuul–puhang, nagu spotikaartidel
      const windy = view.mapLayer === 'wind' || view.mapLayer === 'gust', gg = samp(wg, grids.wide, 'g', lat, lng);
      const val = windy && wv != null && gg != null ? `${fw(wv)}${fw(gg) !== fw(wv) ? `–${fw(gg)}` : ''} <small>${U()}</small>` : fmtLayer(view.mapLayer, v);
      const html = `<div class="pick"><div class="pb">${view.mapLayer === 'wind' || view.mapLayer === 'gust' ? arrow(dir, 13, '#0E1A24') : ''}<b>${val}</b>${extra}<i>${dir == null ? '' : `${Math.round(dir) % 360}° · `}${MAP_MODELS[view.mapModel][0]}</i></div><div class="pdot"></div></div>`;
      L.marker([lat, lng], { icon: L.divIcon({ html, className: '', iconSize: [140, 68], iconAnchor: [70, 68] }), interactive: false, zIndexOffset: 2000 }).addTo(layer);
    }
  };
  map.on('click', (e) => { view.pick = e.latlng; view.mapSpot = null; drawPins(); drawSheet(); });

  const drawSheet = () => {
    const s = DATA.spots.find((x) => x.name === view.mapSpot), el = document.getElementById('sheet');
    if (!s && view.pick) {
      el.innerHTML = `
        <div class="sheet">
          <div class="row"><div class="nm">Valitud koht</div><button class="x" data-act="closepick" aria-label="Sulge">×</button></div>
          <div style="font-size:13px;color:var(--muted);font-family:var(--mono)">${view.pick.lat.toFixed(4)}, ${view.pick.lng.toFixed(4)}</div>
          <button class="dk-btn" data-act="addspot">+ Lisa spotiks</button>
        </div>`;
      return;
    }
    if (!s) { el.innerHTML = ''; return; }
    const i = c + view.mapHour, wv = spotVal(s, 'wind', i), gv = spotVal(s, 'gust', i);
    const st = status(s, wv.v, wv.d, i);
    el.innerHTML = `
      <div class="sheet">
        <div class="row"><div class="nm sg">${esc(s.name)}</div><div style="display:flex;gap:8px;align-items:center">${pill(st)}<button class="x" data-act="closesheet" aria-label="Sulge">×</button></div></div>
        <div style="font-size:15px">${arrow(wv.d, 13, '#0E1A24')} <b>${fw(wv.v)}${gv.v != null && fw(gv.v) !== fw(wv.v) ? `–${fw(gv.v)}` : ''} ${U()}</b> · ${dirFrom(wv.d)}${wv.d != null ? ` · ${Math.round(wv.d) % 360}°` : ''}</div>
        <a class="dk" href="#/spot/${encodeURIComponent(s.name)}">Ava ennustus</a>
      </div>`;
  };

  // ajatelg
  const track = document.getElementById('track');
  const maxH = () => {
    const g = grids[view.mapModel] || grids.best;
    if (!g) return 72;
    const off = Math.round((Date.parse(DATA.start) + c * 3600e3 - g.start) / 3600e3);
    return Math.max(1, Math.min((g.last ?? g.T - 1) - off, DATA.hours - 1 - c));
  };
  const drawDays = () => {
    const M = maxH(), out = [];
    let a = 0;
    for (let h = 1; h <= M + 1; h++) {
      if (h === M + 1 || dayKey(c + h) !== dayKey(c + a)) {
        const wd = new Date(dayKey(c + a) + 'T12:00:00').getDay();
        const wpx = (h - a) / M * 100;
        out.push(`<span style="left:${a / M * 100}%;width:${wpx}%">${wpx > 9 ? (a === 0 ? 'Täna' : `${WD[wd]} ${Number(dayKey(c + a).slice(8))}`) : ''}</span>`);
        a = h;
      }
    }
    document.getElementById('tdays').innerHTML = out.join('');
  };
  const drawTime = () => {
    const M = maxH(), h = Math.min(view.mapHour, M), pct = h / M * 100;
    document.getElementById('tfill').style.width = pct + '%';
    document.getElementById('thumb').style.left = pct + '%';
    document.getElementById('tbub').innerHTML = `${h === 0 ? 'Praegu' : relDay(c + h)} <b>${fmtH(c + h)}:00</b>`;
    track.setAttribute('aria-valuemax', M); track.setAttribute('aria-valuenow', h);
    track.setAttribute('aria-valuetext', `${relDay(c + h)} kell ${fmtH(c + h)}`);
    const [lo, hi] = LAYERS[view.mapLayer].dom;
    const grad = Array.from({ length: 11 }, (_, k) => `rgb(${colorFor(view.mapLayer, lo + (hi - lo) * k / 10)}) ${k * 10}%`).join(',');
    const isW = view.mapLayer === 'wind' || view.mapLayer === 'gust';
    // [näidatav väärtus, väärtus skaala ühikus]
    const ticks = isW ? (S.unit === 'kn' ? [0, 10, 20, 30, 40].map((v) => [v, v]) : [0, 5, 10, 15, 20].map((v) => [v, v * KN]))
      : { temp: [-15, -5, 5, 15, 25], rain: [0, 1, 3, 6, 10], wave: [0, 0.5, 1, 2, 3] }[view.mapLayer].map((v) => [view.mapLayer === 'wave' ? fd(v) : v, v]);
    const unit = isW ? (S.unit === 'kn' ? 'kn' : 'm/s') : { temp: '°C', rain: 'mm/h', wave: 'm' }[view.mapLayer];
    document.getElementById('legend').innerHTML = `<div class="bar" style="background:linear-gradient(90deg,${grad})"></div><div class="lab">${ticks.map(([t, v]) => `<span style="left:${Math.min(100, (v - lo) / (hi - lo) * 100)}%">${t}</span>`).join('')}<b>${unit}</b></div>`;
  };
  let pending = false;
  const setHour = (h) => {
    h = Math.max(0, Math.min(maxH(), Math.round(h)));
    if (h === view.mapHour) return;
    view.mapHour = h; drawTime();
    if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; drawField(); drawPins(); drawSheet(); }); }
  };
  const fromX = (x) => { const r = track.getBoundingClientRect(); return (x - r.left) / r.width * maxH(); };
  track.addEventListener('pointerdown', (e) => { track.setPointerCapture(e.pointerId); stopPlay(); setHour(fromX(e.clientX)); });
  track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture(e.pointerId)) setHour(fromX(e.clientX)); });
  track.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1, PageUp: 24, PageDown: -24 }[e.key];
    if (d) { e.preventDefault(); setHour(view.mapHour + d); }
  });
  const stopPlay = () => { clearInterval(view.playT); view.playing = false; document.getElementById('playbtn').textContent = '▶'; };
  view.togglePlay = () => {
    if (view.playing) return stopPlay();
    view.playing = true; document.getElementById('playbtn').textContent = '❚❚';
    view.playT = setInterval(() => setHour(view.mapHour >= maxH() ? 0 : view.mapHour + 1), 450);
  };

  view.mapRefresh = () => { document.querySelector('.mapwrap')?.setAttribute('data-layer', view.mapLayer); if (geo) geo.update(); drawTime(); drawPins(); drawSheet(); show(); };
  document.getElementById('q').addEventListener('change', (e) => {
    const s = DATA.spots.find((x) => x.name.toLowerCase() === e.target.value.trim().toLowerCase());
    if (s) { view.mapSpot = s.name; view.pick = null; map.flyTo([s.lat, s.lon], 10); drawPins(); drawSheet(); e.target.value = ''; e.target.blur(); }
  });
  const loadAll = () => Promise.all([loadGrid(view.mapModel), loadGrid('sea').catch(() => null), loadGrid('wide').catch(() => null), loadGrid('seawide').catch(() => null)])
    .then(() => { if (!map || !document.getElementById('tdays')) return; drawDays(); view.mapRefresh(); })
    .catch((e) => { const sh = document.getElementById('sheet'); if (sh) sh.innerHTML = `<div class="sheet" style="font-size:13px">Kaarti ei õnnestunud laadida (${esc(e.message)}).</div>`; });
  document.getElementById('mmodel').addEventListener('change', (e) => { view.mapModel = e.target.value; loadAll(); });

  size(); drawTime(); drawPins(); drawSheet();
  loop();
  loadAll();
}
function stopMap() {
  clearInterval(view.playT); view.playing = false;
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  if (map) { map.remove(); map = null; }
  app.classList.remove('full');
}

/* ---------- 4 · Alarmid ---------- */
/* Alarm: tuul vähemalt/kuni, suund 16 sektorina (22,5° kaupa), kellaaeg ja nädalapäevad. */
const D16 = ['P', 'PKi', 'Ki', 'IKi', 'I', 'IKa', 'Ka', 'LKa', 'L', 'LEd', 'Ed', 'LäEd', 'Lä', 'LäLo', 'Lo', 'PLo'];
const WDN = ['E', 'T', 'K', 'N', 'R', 'L', 'P'];               // esmaspäev = 0
const sec16 = (d) => Math.round((((d % 360) + 360) % 360) / 22.5) % 16;
const alarmDirs = (a) => a.dirs16 || (a.dirs || []).flatMap((k) => [(2 * k + 15) % 16, 2 * k, (2 * k + 1) % 16]);
const wdOf = (i) => (new Date(dayKey(i) + 'T12:00:00').getDay() + 6) % 7;
function alarmHits(a) {
  const spot = DATA.spots.find((s) => s.name === a.spot);
  if (!spot) return [];
  const c = cur(), dirs = alarmDirs(a), from = a.from ?? 8, to = a.to ?? 20, days = a.days || [0, 1, 2, 3, 4, 5, 6];
  const ok = (i) => {
    const w = spot.mean.w[i], d = spot.mean.d[i], h = hourOf(i);
    return w != null && w >= a.min && (!a.max || w <= a.max) && (!dirs.length || (d != null && dirs.includes(sec16(d))))
      && h >= from && h < to && days.includes(wdOf(i));
  };
  const out = []; let r = null;
  for (let i = c; i < Math.min(c + 168, DATA.hours); i++) {
    if (ok(i)) { if (!r) r = { s: i, e: i, w: [], d: [] }; r.e = i; r.w.push(spot.mean.w[i]); r.d.push(spot.mean.d[i]); }
    else if (r) { out.push(r); r = null; }
  }
  if (r) out.push(r);
  return out.map((x) => ({ ...x, minW: Math.min(...x.w), maxW: Math.max(...x.w), dir: x.d[x.d.length >> 1] }));
}
function dirSummary(dirs) {
  if (!dirs.length || dirs.length === 16) return 'kõik suunad';
  const set = new Set(dirs), runs = [];
  let start = [...Array(16).keys()].find((k) => set.has(k) && !set.has((k + 15) % 16));
  if (start == null) return 'kõik suunad';
  for (let n = 0, k = start; n < 16; n++, k = (k + 1) % 16) {
    if (set.has(k) && !set.has((k + 15) % 16)) runs.push([k, k]);
    if (set.has(k)) runs[runs.length - 1][1] = k;
  }
  return runs.map(([x, y]) => `${Math.round((x * 22.5 - 11.25 + 360) % 360)}°–${Math.round(y * 22.5 + 11.25) % 360}°`).join(', ');
}
function compassPicker(dirs) {
  const R = 100, r0 = 34, cx = 110, cy = 110, set = new Set(dirs);
  const pt = (ang, rad) => [cx + rad * Math.sin(ang * RAD), cy - rad * Math.cos(ang * RAD)];
  let g = '';
  for (let k = 0; k < 16; k++) {
    const a0 = k * 22.5 - 11.25, a1 = a0 + 22.5, [x0, y0] = pt(a0, R), [x1, y1] = pt(a1, R), [x2, y2] = pt(a1, r0), [x3, y3] = pt(a0, r0);
    const [lx, ly] = pt(k * 22.5, (R + r0) / 2 + 2);
    g += `<g class="cp-s${set.has(k) ? ' on' : ''}" data-act="dir16" data-v="${k}" role="button" aria-pressed="${set.has(k)}" aria-label="${D16[k]} ${k * 22.5}°" tabindex="0">
      <path d="M${x0.toFixed(1)},${y0.toFixed(1)} A${R},${R} 0 0 1 ${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)} A${r0},${r0} 0 0 0 ${x3.toFixed(1)},${y3.toFixed(1)}Z"/>
      <text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}" text-anchor="middle">${D16[k]}</text></g>`;
  }
  return `<svg class="cpick" viewBox="0 0 220 220" width="220" height="220">${g}<text x="${cx}" y="${cy + 4}" text-anchor="middle" class="cp-c">${set.size ? `${set.size}/16` : 'kõik'}</text></svg>`;
}
const hourOpts = (sel, max = 24, min = 0) => Array.from({ length: max - min + 1 }, (_, k) => k + min).map((h) => `<option value="${h}" ${h === sel ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
function notifyText(n) {
  if (!n) return 'eelmisel õhtul 20:00';
  const p = [];
  if (n.eve) p.push(`eelmisel õhtul ${String(n.eveAt).padStart(2, '0')}:00`);
  if (n.morn) p.push(`samal hommikul ${String(n.mornAt).padStart(2, '0')}:00`);
  return p.length ? p.join(' ja ') : 'teavitust ei saadeta';
}
function daysText(days) {
  if (!days || days.length === 7) return 'iga päev';
  const s = [...days].sort();
  if (s.join() === '0,1,2,3,4') return 'E–R';
  if (s.join() === '5,6') return 'L–P';
  return s.map((d) => WDN[d]).join(', ');
}
const INFO = {
  dir: 'Tuule suund, kust tuul puhub. Puuduta kompassil sektoreid, mis sinu spotil sobivad. Kui midagi pole valitud, sobivad kõik suunad.',
  time: 'Kellaaeg, millal sa saad sõita. Alarm täitub ainult siis, kui sobiv tuul on selles vahemikus. Näiteks 16–20 = pärast tööd.',
  days: 'Päevad, mil sa saad sõita. Alarm täitub ainult valitud päevadel. Näiteks ainult L ja P = nädalavahetuse alarm, E–R = tööpäevad.',
  notify: 'Millal sõnum tuleb: eelmisel õhtul, et saaksid plaani teha, ja/või samal hommikul, kui ennustus on kindlam.',
};
const info = (k) => `<button class="info" data-act="info" data-v="${k}" aria-expanded="${view.info === k}" aria-label="Mis see on?">i</button>`;
const infoText = (k) => (view.info === k ? `<p class="infotext">${INFO[k]}</p>` : '');
function renderAlerts() {
  if (!view.newAlarm) view.newAlarm = { spot: DATA.spots[0].name, min: 7, max: 0, dirs16: [], from: 9, to: 18, days: [0, 1, 2, 3, 4, 5, 6], notify: { eve: true, eveAt: 20, morn: false, mornAt: 8 } };
  const na = view.newAlarm;
  let hit = null;
  for (const a of S.alarms) if (a.on) { const h = alarmHits(a)[0]; if (h && (!hit || h.s < hit.h.s)) hit = { a, h }; }
  const toast = hit ? `
    <div class="toast">
      <div class="ic">${arrow(hit.h.dir, 20, '#FDBA74')}</div>
      <div class="col" style="gap:2px;flex-grow:1">
        <div class="h"><span>Alarm täitub</span><span>${relDay(hit.h.s)}</span></div>
        <div class="t">${esc(hit.a.spot)} kell ${fmtH(hit.h.s)}–${fmtH(hit.h.e + 1)}: ${fw(hit.h.minW)}–${fw(hit.h.maxW)} ${U()}</div>
      </div>
    </div>` : '';
  const list = S.alarms.map((a, k) => {
    const hits = alarmHits(a);
    return `
      <div class="alarm">
        <div class="col" style="gap:2px">
          <div class="s">${esc(a.spot)}</div>
          <div class="r">${fw(a.min)}${a.max ? `–${fw(a.max)}` : '+'} ${U()} · ${dirSummary(alarmDirs(a))}</div>
          <div class="r">kell ${String(a.from ?? 8).padStart(2, '0')}–${String(a.to ?? 20).padStart(2, '0')} · ${daysText(a.days)}</div>
          <div class="r">🔔 ${notifyText(a.notify)}</div>
          <div class="c">${hits.length ? `Järgmine: ${relDay(hits[0].s).toLowerCase()} kell ${fmtH(hits[0].s)}` : 'Lähema 7 päeva jooksul ei täitu'}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="del" data-act="delalarm" data-v="${k}" aria-label="Kustuta alarm ${esc(a.spot)}">×</button>
          <button class="switch" role="switch" data-act="alarmtoggle" data-v="${k}" aria-checked="${a.on}" aria-label="Alarm ${esc(a.spot)}"><span></span></button>
        </div>
      </div>`;
  }).join('');
  const step = (act, val, lbl) => `<div class="stepper"><button data-act="${act}" data-v="-1" aria-label="${lbl} vähem">−</button><div class="v">${val}</div><button data-act="${act}" data-v="1" aria-label="${lbl} rohkem">+</button></div>`;
  app.innerHTML = `
    <h1 class="page-title" style="margin-top:4px">Alarmid</h1>
    ${toast}
    <div class="col" style="gap:8px">${list || '<p class="small" style="margin:0">Alarme veel pole.</p>'}</div>
    <section class="form">
      <h3>Uus alarm</h3>
      <div class="field" style="min-height:0"><label class="flbl" for="aspot">Spot</label>
        <select id="aspot" class="select">${DATA.spots.map((sp) => `<option ${sp.name === na.spot ? 'selected' : ''}>${esc(sp.name)}</option>`).join('')}</select></div>
      <div class="field" style="min-height:0"><span class="flbl">Tuul vähemalt</span>${step('amin', `${fw(na.min)} <small>${U()}</small>`, 'Alampiir')}</div>
      <div class="field" style="min-height:0"><span class="flbl">Tuul kuni</span>${step('amax', na.max ? `${fw(na.max)} <small>${U()}</small>` : '<small>piiranguta</small>', 'Ülempiir')}</div>
      <div class="col" style="gap:6px;align-items:center">
        <div class="field" style="min-height:0;width:100%"><span class="flbl">Tuule suund ${info('dir')}</span><span class="dsum">${dirSummary(na.dirs16)}</span></div>
        ${infoText('dir')}
        ${compassPicker(na.dirs16)}
        <div class="cp-q"><button class="lt-btn" data-act="dirall">Kõik suunad</button></div>
      </div>
      <div class="field" style="min-height:0"><span class="flbl">Kellaaeg ${info('time')}</span>
        <span class="hrs"><select id="afrom" class="select" aria-label="Alates">${hourOpts(na.from, 23)}</select>–<select id="ato" class="select" aria-label="Kuni">${hourOpts(na.to, 24, 1)}</select></span></div>
      ${infoText('time')}
      <div class="col" style="gap:8px"><span class="flbl">Päevad ${info('days')}</span>${infoText('days')}
        <div class="wdays">${WDN.map((d, k) => `<button data-act="aday" data-v="${k}" aria-pressed="${na.days.includes(k)}">${d}</button>`).join('')}</div></div>
      <div class="col" style="gap:8px"><span class="flbl">Millal teavitada ${info('notify')}</span>${infoText('notify')}
        <div class="nrow"><button class="ntog" data-act="ntog" data-v="eve" aria-pressed="${na.notify.eve}">Eelmisel õhtul</button><select id="neve" class="select" aria-label="Õhtune kellaaeg" ${na.notify.eve ? '' : 'disabled'}>${hourOpts(na.notify.eveAt, 23, 12)}</select></div>
        <div class="nrow"><button class="ntog" data-act="ntog" data-v="morn" aria-pressed="${na.notify.morn}">Samal hommikul</button><select id="nmorn" class="select" aria-label="Hommikune kellaaeg" ${na.notify.morn ? '' : 'disabled'}>${hourOpts(na.notify.mornAt, 12, 5)}</select></div>
      </div>
      <button class="dk-btn" data-act="savealarm">Salvesta alarm</button>
    </section>
    <p class="small">Teavitused telefonile lisanduvad, kui äpp on veebis.</p>`;
  document.getElementById('aspot').addEventListener('change', (e) => { na.spot = e.target.value; });
  document.getElementById('neve').addEventListener('change', (e) => { na.notify.eveAt = +e.target.value; });
  document.getElementById('nmorn').addEventListener('change', (e) => { na.notify.mornAt = +e.target.value; });
  document.getElementById('afrom').addEventListener('change', (e) => { na.from = +e.target.value; if (na.to <= na.from) na.to = na.from + 1; route(); });
  document.getElementById('ato').addEventListener('change', (e) => { na.to = +e.target.value; if (na.to <= na.from) na.from = na.to - 1; route(); });
}

/* ---------- Profiil (seaded) ---------- */
function renderProfile() {
  const u = U();
  const groups = [...new Set(S.sports.map((s) => s.group))];
  const sports = groups.map((grp) => `<div class="grp">${esc(grp)}</div>` + S.sports.map((sp, si) => sp.group !== grp ? '' : `
    <div class="sport">
      <div class="field"><span class="flbl"><b>${esc(sp.name)}</b>${sp.wave ? ' <span class="chip">vajab lainet</span>' : ''}</span>
        <button class="switch" role="switch" data-act="sport" data-v="${si}" aria-checked="${sp.on}" aria-label="${esc(sp.name)}"><span></span></button></div>
      ${sp.on ? `<div class="gear h"><span>Varustus</span><span>Alates</span><span>Kuni</span><span></span></div>
        ${sp.gear.map((g, k) => `<div class="gear">
          <input aria-label="${esc(sp.name)} varustus" data-s="${si}" data-g="${k}" data-f="name" value="${esc(g.name)}">
          <input aria-label="${esc(sp.name)} ${esc(g.name)} alates" data-s="${si}" data-g="${k}" data-f="min" type="number" inputmode="decimal" value="${Math.round(conv(g.min))}">
          <input aria-label="${esc(sp.name)} ${esc(g.name)} kuni" data-s="${si}" data-g="${k}" data-f="max" type="number" inputmode="decimal" value="${Math.round(conv(g.max))}">
          <button class="del" data-act="delgear" data-s="${si}" data-v="${k}" aria-label="Kustuta ${esc(sp.name)} ${esc(g.name)}">×</button></div>`).join('')}
        ${sp.gear.some((g) => g.min * KN < 5) ? `<p class="warn">Mõne varustuse alampiir on väga madal (${sp.gear.filter((g) => g.min * KN < 5).map((g) => `${esc(g.name)}: ${Math.round(conv(g.min))}`).join(', ')} ${u}). Siis loeb äpp sobivaks ka peaaegu tuulevaikse ilma.</p>` : ''}
        <button class="lt-btn" data-act="addgear" data-v="${si}" style="margin-bottom:6px">+ Lisa varustus</button>` : ''}
    </div>`).join('')).join('');
  const favs = DATA.spots.map((s) => `<div class="field"><span class="flbl">${esc(s.name)}</span><button class="switch" role="switch" data-act="fav" data-v="${esc(s.name)}" aria-checked="${isFav(s.name)}" aria-label="${esc(s.name)} lemmik"><span></span></button></div>`).join('');
  app.innerHTML = `
    <h1 class="page-title" style="margin-top:4px">Profiil</h1>
    <section class="form">
      <h3>Teema</h3>
      <div class="seg" role="group" aria-label="Teema">${[['auto', 'Auto'], ['light', 'Hele'], ['dark', 'Tume']].map(([k, l]) => `<button data-act="theme" data-v="${k}" aria-pressed="${(S.theme || 'auto') === k}">${l}</button>`).join('')}</div>
    </section>
    <section class="form">
      <h3>Tuule värvid</h3>
      <div class="seg" role="group" aria-label="Tuule värvid">${[['classic', 'Klassikaline'], ['vivid', 'Erk'], ['soft', 'Pehme']].map(([k, l]) => `<button data-act="palette" data-v="${k}" aria-pressed="${(S.palette || 'classic') === k}">${l}</button>`).join('')}</div>
      <div class="palbar" style="background:linear-gradient(90deg,${WIND_STOPS.map(([kn, h]) => `${h} ${Math.min(100, Math.round(kn / 44 * 100))}%`).join(',')})"></div>
    </section>
    <section class="form">
      <h3>Ühik</h3>
      <div class="seg" role="group" aria-label="Tuule ühik"><button data-act="unit" data-v="kn" aria-pressed="${S.unit === 'kn'}">sõlmed</button><button data-act="unit" data-v="ms" aria-pressed="${S.unit === 'ms'}">m/s</button></div>
    </section>
    ${FIT ? `<section class="form" style="gap:4px">
      <h3>Minu alad ja varustus</h3>
      <p class="small" style="margin:4px 0 0">Tuulevahemik ${u === 'sõlme' ? 'sõlmedes' : 'm/s'}. Algväärtused on üldised, muuda need oma kaalu ja varustuse järgi.</p>
      ${sports}
    </section>` : ''}
    <section class="form" style="gap:0">
      <h3 style="margin-bottom:6px">Lemmikspotid</h3>
      ${favs}
    </section>
    ${FIT ? `<section class="form" style="gap:0">
      <h3 style="margin-bottom:6px">Tingimused</h3>
      <div class="field"><span class="flbl">Arvesta spoti sobivat tuulesuunda</span><button class="switch" role="switch" data-act="usedirs" aria-checked="${S.useDirs}" aria-label="Arvesta tuulesuunda"><span></span></button></div>
      <div class="field"><label class="flbl" for="wmin">Lainesõit: laine vähemalt (m)</label><input id="wmin" class="num" type="number" step="0.1" inputmode="decimal" value="${S.waveMin}"></div>
      <div class="field"><label class="flbl" for="pmin">Lainesõit: periood vähemalt (s)</label><input id="pmin" class="num" type="number" step="0.5" inputmode="decimal" value="${S.perMin}"></div>
      ${S.waveMin < 0.4 || S.perMin < 3 ? '<p class="warn">Laine alampiir on väga madal. Siis loeb äpp lainesõiduks sobivaks ka peaaegu sileda mere. Tavaliselt: laine vähemalt 0,8 m ja periood 4 s.</p>' : ''}
    </section>` : ''}
    <p class="small">Andmed uuendatud ${ago(DATA.generated)}. Seaded on salvestatud selles brauseris.</p>
    <p class="small">Ennustus: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0). Mõõtmised: <a href="https://www.ilmateenistus.ee/" target="_blank" rel="noopener">Keskkonnaagentuur, Ilmateenistus</a>. Kaart: © OpenStreetMapi kaastöölised. Merele minnes otsusta ise: ennustus võib eksida.</p>`;
  app.querySelectorAll('input[data-g]').forEach((inp) => inp.addEventListener('change', () => {
    const g = S.sports[+inp.dataset.s].gear[+inp.dataset.g];
    if (inp.dataset.f === 'name') g.name = inp.value.trim() || 'varustus';
    else { const v = Number(String(inp.value).replace(',', '.')); if (!Number.isNaN(v) && v >= 0) g[inp.dataset.f] = toMs(v); if (g.min > g.max) [g.min, g.max] = [g.max, g.min]; }
    save();
    if (inp.dataset.f !== 'name') route();
  }));
  for (const [id, key] of [['wmin', 'waveMin'], ['pmin', 'perMin']]) document.getElementById(id)?.addEventListener('change', (e) => {
    const v = Number(String(e.target.value).replace(',', '.')); if (!Number.isNaN(v) && v >= 0) { S[key] = v; save(); route(); }
  });
}

/* ---------- marsruut ja klikid ---------- */
function route() {
  if (!DATA) return;
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  let tab = 'spots';
  stopMap();
  stopSpotMap();
  if (h.startsWith('spot/')) renderSpot(h.slice(5));
  else if (h === 'kaart') { tab = 'map'; renderMap(); }
  else if (h === 'alarmid') { tab = 'alerts'; renderAlerts(); }
  else if (h === 'profiil') { tab = 'profile'; renderProfile(); }
  else renderSpots();
  document.querySelectorAll('.tabs a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
}
app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'DETAILS') return;
  const v = b.dataset.v, act = b.dataset.act;
  const rerender = () => { save(); route(); };
  switch (act) {
    case 'unit': S.unit = v; rerender(); break;
    case 'theme': S.theme = v; applyTheme(); rerender(); break;
    case 'palette': S.palette = v; applyPalette(); rerender(); break;
    case 'fav': S.favs = isFav(v) ? S.favs.filter((x) => x !== v) : [...S.favs, v]; rerender(); break;
    case 'range': view.range = +v; view.open = true; route(); break;
    case 'openmap': view.mapSpot = v; view.focusSpot = v; view.pick = null; location.hash = '#/kaart'; break;
    case 'fcview': { const sx = document.querySelector('.wg, .mg')?.scrollLeft; view.fcView = v; route(); const w2 = document.querySelector('.wg, .mg'); if (w2 && sx) w2.scrollLeft = sx; } break;
    case 'model': view.model = v || null; { const sx = document.querySelector('.wg, .mg')?.scrollLeft; route(); const w2 = document.querySelector('.wg, .mg'); if (w2 && sx) w2.scrollLeft = sx; } break;
    case 'hl': view.hl = view.hl === v ? null : v; view.open = true; route(); break;
    case 'layer': view.mapLayer = v; document.querySelectorAll('[data-act="layer"]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.v === v)); view.mapRefresh(); break;
    case 'play': view.togglePlay(); break;
    case 'closesheet': view.mapSpot = null; view.mapRefresh(); break;
    case 'closepick': view.pick = null; view.mapRefresh(); break;
    case 'addspot': if (view.pick) addSpotAt(view.pick.lat, view.pick.lng).then((nm) => { if (nm) { view.pick = null; view.mapSpot = nm; stopMap(); route(); } }); break;
    case 'delspot': if (window.confirm(`Eemaldan spoti "${v}"?`)) { S.custom = S.custom.filter((c) => c.name !== v); S.favs = S.favs.filter((x) => x !== v); save(); DATA.spots = DATA.spots.filter((x) => x.name !== v); location.hash = '#/'; } break;
    case 'sport': S.sports[+v].on = !S.sports[+v].on; rerender(); break;
    case 'addgear': { const sp = S.sports[+v], l = sp.gear[sp.gear.length - 1]; sp.gear.push(l ? { name: 'uus', min: l.max - 2 / KN, max: l.max + 6 / KN } : { name: 'uus', min: 12 / KN, max: 20 / KN }); rerender(); break; }
    case 'delgear': S.sports[+b.dataset.s].gear.splice(+v, 1); rerender(); break;
    case 'usedirs': S.useDirs = !S.useDirs; rerender(); break;
    case 'amin': view.newAlarm.min = Math.max(0, toMs(Math.round(conv(view.newAlarm.min)) + +v)); if (view.newAlarm.max && view.newAlarm.max < view.newAlarm.min) view.newAlarm.max = view.newAlarm.min; route(); break;
    case 'amax': { const na = view.newAlarm, lo = Math.round(conv(na.min)); let hi = na.max ? Math.round(conv(na.max)) : null; if (hi == null) { if (+v > 0) hi = lo + 1; } else { hi += +v; if (hi <= lo) hi = null; } na.max = hi == null ? 0 : toMs(hi); route(); break; }
    case 'dir16': { const d = view.newAlarm.dirs16, k = +v; view.newAlarm.dirs16 = d.includes(k) ? d.filter((x) => x !== k) : [...d, k]; route(); break; }
    case 'dirall': view.newAlarm.dirs16 = []; route(); break;
    case 'aday': { const d = view.newAlarm.days, k = +v; view.newAlarm.days = d.includes(k) ? (d.length > 1 ? d.filter((x) => x !== k) : d) : [...d, k]; route(); break; }
    case 'info': view.info = view.info === v ? null : v; { const y = window.scrollY; route(); window.scrollTo(0, y); } break;
    case 'ntog': { const n = view.newAlarm.notify; n[v] = !n[v]; route(); break; }
    case 'savealarm': S.alarms.push({ ...view.newAlarm, dirs16: [...view.newAlarm.dirs16], days: [...view.newAlarm.days], notify: { ...view.newAlarm.notify }, on: true }); view.newAlarm = null; rerender(); break;
    case 'alarmtoggle': S.alarms[+v].on = !S.alarms[+v].on; rerender(); break;
    case 'delalarm': S.alarms.splice(+v, 1); rerender(); break;
    default: break;
  }
});
app.addEventListener('toggle', (e) => { if (e.target.matches('details.more')) view[e.target.dataset.act === 'accdetails' ? 'accOpen' : 'open'] = e.target.open; }, true);
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); view.model = null; route(); });
let rt;
window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (location.hash.startsWith('#/spot/')) route(); }, 200); });

async function load() {
  try {
    const r = await fetch('data.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const first = !DATA;
    DATA = await r.json();
    // üle 3,5 h vana mõõtmine ei ole enam „praegu“: näitame siis ennustust
    for (const s of DATA.spots) if (s.obs && Date.now() - Date.parse(s.obs.time) > 3.5 * 3600e3) s.obs = null;
    DATA.models.best_match = { name: 'Open-Meteo', res: 'parim valik' };
    dayCache.clear();
    await addCustomSpots();
    if (first || !location.hash.startsWith('#/kaart')) route();
  } catch (e) {
    if (!DATA) app.innerHTML = `<p class="error">Ennustust ei õnnestunud laadida (${esc(e.message)}).</p>`;
  }
}
/* ---------- Kasutaja enda spotid (lisatud kaardilt) ----------
   Ennustus tuleb otse Open-Meteost selle punkti kohta; mõõtmisi ja täpsust pole. */
async function customSpot(c) {
  const key = `puhang-cs-${c.lat.toFixed(3)},${c.lon.toFixed(3)}`;
  let raw = null;
  try { const x = JSON.parse(localStorage.getItem(key) || 'null'); if (x && Date.now() - x.t < 3600e3) raw = x; } catch (e) { /* ignore */ }
  if (!raw) {
    const base = `latitude=${c.lat}&longitude=${c.lon}&past_hours=24&forecast_hours=168&timezone=GMT`;
    const wx = await fetch(`https://api.open-meteo.com/v1/forecast?${base}&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m,temperature_2m,precipitation,weather_code&wind_speed_unit=ms`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
    const sea = await fetch(`https://marine-api.open-meteo.com/v1/marine?${base}&hourly=wave_height,wave_period,wave_direction`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    raw = { t: Date.now(), wx: wx.hourly, sea: sea && sea.hourly };
    try { localStorage.setItem(key, JSON.stringify(raw)); } catch (e) { /* ignore */ }
  }
  const n = DATA.hours, idx = {};
  for (let i = 0; i < n; i++) idx[tAt(i).toISOString().slice(0, 13)] = i;
  const series = (h, map) => {
    const out = Object.fromEntries(Object.keys(map).map((k) => [k, Array(n).fill(null)]));
    h.time.forEach((t, j) => { const i = idx[t.slice(0, 13)]; if (i == null) return; for (const [k, v] of Object.entries(map)) out[k][i] = h[v][j] == null ? null : Math.round(h[v][j] * 10) / 10; });
    return out;
  };
  const m = series(raw.wx, { w: 'wind_speed_10m', g: 'wind_gusts_10m', d: 'wind_direction_10m', t: 'temperature_2m', p: 'precipitation', code: 'weather_code' });
  const sea = raw.sea ? series(raw.sea, { h: 'wave_height', per: 'wave_period', dir: 'wave_direction' }) : null;
  const hasSea = !!(sea && sea.h.some((v) => v != null && v > 0));
  const empty = () => Array(n).fill(null);
  return {
    name: c.name, lat: c.lat, lon: c.lon, custom: true, wave: hasSea, good_dirs: [], best_dirs: [], station: null,
    wx: { best_match: { run: null, ...m } }, mean: { ...m, n: m.w.map((v) => (v == null ? null : 1)) },
    sea: hasSea ? { best: sea } : {}, water: null, obs: null, obs_hist: { w: empty(), g: empty(), d: empty() }, acc: null,
  };
}
async function addCustomSpots() {
  DATA.spots = DATA.spots.filter((s) => !s.custom);
  for (const c of S.custom || []) {
    try { DATA.spots.push(await customSpot(c)); } catch (e) { console.warn('spot', c.name, e); }
  }
}
async function addSpotAt(lat, lon) {
  let name = (window.prompt('Spoti nimi', '') || '').trim();
  if (!name) return false;
  if (DATA.spots.some((s) => s.name.toLowerCase() === name.toLowerCase())) name += ' (minu)';
  S.custom = [...(S.custom || []), { name, lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 }];
  if (!S.favs.includes(name)) S.favs.push(name);
  save();
  await addCustomSpots();
  return name;
}

applyPalette();
applyTheme();
load();
setInterval(load, 15 * 60e3);
