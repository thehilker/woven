// Sunlight background: the page goes from near-black at solar midnight
// to near-white at solar noon for the visitor's location.
// Loaded in <head> so the first paint already has the right shade.
(() => {
  const R = Math.PI / 180;
  const L_MIN = 0.13; // darkest background, OKLCH lightness
  const L_MAX = 0.97; // brightest background
  const FLIP = Math.cbrt(0.179); // text switches at relative luminance 0.179
  const BAND = 0.08; // near the flip, text goes pure white/black to keep 4.5:1
  const KC = { name: "Kansas City", lat: 39.1, lon: -94.58 };
  const KEY = "woven-location";
  const root = document.documentElement;

  const store = {
    get() {
      try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; }
    },
    set(v) {
      try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
    },
  };

  const saved = store.get();
  let loc = saved && Number.isFinite(saved.lat) && Number.isFinite(saved.lon) ? saved : { ...KC };
  let scrub = null; // minutes since local midnight while previewing, else null
  let ui = null;

  // NOAA approximation of solar elevation, plus the day's high and low.
  function sun(d, lat, lon) {
    const doy = (d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5;
    const g = (2 * Math.PI / 365) * (doy - 0.5);
    const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
      - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const dec = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g)
      - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g)
      - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const tst = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 + eq + 4 * lon;
    const ha = (tst / 4 - 180) * R;
    const la = lat * R;
    const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha)) / R;
    return { el, hi: 90 - Math.abs(lat - dec / R), lo: Math.abs(lat + dec / R) - 90 };
  }

  function lightness(s) {
    const t = Math.min(1, Math.max(0, (s.el - s.lo) / (s.hi - s.lo)));
    return L_MIN + (L_MAX - L_MIN) * t;
  }

  const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const at = (min) => { const d = new Date(); d.setHours(0, min, 0, 0); return d; };

  function grayHex(L) {
    const y = L ** 3;
    const s = y <= 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055;
    const h = Math.round(Math.min(1, Math.max(0, s)) * 255).toString(16).padStart(2, "0");
    return `#${h}${h}${h}`;
  }

  function paint() {
    const d = scrub === null ? new Date() : at(scrub);
    const s = sun(d, loc.lat, loc.lon);
    const L = lightness(s);
    const dark = L < FLIP;
    const near = Math.abs(L - FLIP) < BAND;
    root.style.setProperty("--paper", `oklch(${L.toFixed(3)} 0 0)`);
    const ink = dark ? (near ? "#ffffff" : "#eeece7") : (near ? "#000000" : "#1b1b19");
    root.style.setProperty("--ink", ink);
    root.dataset.sun = dark ? "dark" : "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = grayHex(L);
    if (ui) ui.update(d, s.el, ink);
  }

  function setLoc(next, persist) {
    loc = next;
    if (persist) store.set(next);
    if (ui) ui.setName(next.name);
    paint();
  }

  // Rough location from the visitor's IP. Skipped if they picked a place.
  async function locateByIP() {
    if (loc.user) return;
    try {
      const c = new AbortController();
      const timer = setTimeout(() => c.abort(), 3000);
      const r = await fetch("https://get.geojs.io/v1/ip/geo.json", { signal: c.signal });
      clearTimeout(timer);
      if (!r.ok) return;
      const g = await r.json();
      const lat = parseFloat(g.latitude);
      const lon = parseFloat(g.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      // Mobile carriers and VPNs often place people in a distant city.
      // Only trust the IP result if its time zone matches the device's.
      if (!sameZone(g.timezone, lon)) {
        if (loc.name !== KC.name) setLoc({ ...KC }, true);
        return;
      }
      setLoc({ name: g.city || "Your location", lat, lon, user: false }, true);
    } catch (e) {}
  }

  function sameZone(tz, lon) {
    try {
      const off = (opts) => new Intl.DateTimeFormat("en-US", { ...opts, timeZoneName: "longOffset" })
        .formatToParts(new Date()).find((p) => p.type === "timeZoneName").value;
      if (tz) return off({ timeZone: tz }) === off({});
    } catch (e) {}
    // Fallback: longitude within ~1 hour of the device's time zone center.
    const y = new Date().getFullYear();
    const std = Math.max(new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset());
    const diff = ((((lon + std / 4) % 360) + 540) % 360) - 180;
    return Math.abs(diff) <= 15;
  }

  async function geocode(q) {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
    const r = await fetch(url);
    if (!r.ok) return [];
    const j = await r.json();
    return (j.results || []).map((x) => ({
      name: x.name,
      detail: [x.admin1, x.country_code].filter(Boolean).join(", "),
      lat: x.latitude,
      lon: x.longitude,
    }));
  }

  // Slider handle icon: sun above the horizon, half sun in civil twilight, moon below.
  // Drawn in the current ink color so it reads on any background.
  const SHAPES = {
    day: "<circle cx='12' cy='12' r='4' stroke='none'/><path d='M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' fill='none'/>",
    dusk: "<path d='M7 17a5 5 0 0 1 10 0z' stroke='none'/><path d='M2 17h20M12 6v2M5.6 10.6l1.4 1.4M18.4 10.6L17 12' fill='none'/>",
    night: "<path d='M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z' stroke='none'/>",
  };
  const icon = (kind, color) => `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='${color}' stroke='${color}' stroke-width='2' stroke-linecap='round'>${SHAPES[kind]}</svg>`
  )}")`;

  function bindUI() {
    const $ = (id) => document.getElementById(id);
    const btn = $("loc-btn");
    const form = $("loc-form");
    const input = $("loc-input");
    const sugg = $("loc-sugg");
    const range = $("sun-scrub");
    const nowDot = $("sun-now");
    const time = $("sun-time");
    const track = range && range.parentElement;
    if (!btn || !form || !input || !sugg || !range || !nowDot || !time) return;

    let results = [];
    let seq = 0;
    let debounce = null;

    const pos = (min) => `calc(11px + (100% - 22px) * ${min / 1439})`;

    ui = {
      setName(name) { btn.textContent = name; input.value = name; },
      update(d, el, ink) {
        range.style.setProperty("--thumb-icon", icon(el > 0 ? "day" : el > -6 ? "dusk" : "night", ink));
        const n = nowMin();
        const m = scrub === null ? n : scrub;
        if (scrub === null) range.value = n;
        nowDot.style.left = pos(n);
        time.textContent = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
        time.style.left = pos(m);
        time.style.transform = `translateX(-${((m / 1439) * 100).toFixed(1)}%)`;
      },
    };

    // Location field
    const open = () => { btn.hidden = true; form.hidden = false; input.focus(); input.select(); };
    const close = () => { sugg.replaceChildren(); results = []; form.hidden = true; btn.hidden = false; };
    const commit = (r) => { setLoc({ name: r.name, lat: r.lat, lon: r.lon, user: true }, true); close(); };

    function coords(q) {
      const m = q.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      return m ? { name: q.trim(), lat: +m[1], lon: +m[2] } : null;
    }

    function show(list) {
      results = list;
      sugg.replaceChildren(...list.map((r, i) => {
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.i = i;
        b.textContent = r.name;
        if (r.detail) {
          const s = document.createElement("span");
          s.textContent = r.detail;
          b.append(" ", s);
        }
        li.append(b);
        return li;
      }));
    }

    input.addEventListener("input", () => {
      clearTimeout(debounce);
      const q = input.value.trim();
      if (q.length < 2 || coords(q)) { show([]); return; }
      debounce = setTimeout(async () => {
        const id = ++seq;
        try {
          const list = await geocode(q);
          if (id === seq && !form.hidden) show(list);
        } catch (e) {}
      }, 250);
    });

    const pick = (e) => {
      const b = e.target.closest("button");
      if (!b || form.hidden) return;
      e.preventDefault();
      commit(results[+b.dataset.i]);
    };
    sugg.addEventListener("pointerdown", pick);
    sugg.addEventListener("click", pick);

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const r = coords(input.value) || results[0];
      if (r) commit(r);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { input.value = loc.name; close(); btn.focus(); }
    });
    input.addEventListener("blur", () => setTimeout(() => {
      if (document.activeElement === input || form.hidden) return;
      const r = coords(input.value) || (input.value.trim() !== loc.name ? results[0] : null);
      if (r) commit(r);
      else { input.value = loc.name; close(); }
    }, 200));
    btn.addEventListener("click", open);

    // Time slider
    range.addEventListener("input", () => {
      scrub = +range.value;
      if (Math.abs(scrub - nowMin()) <= 5) scrub = null;
      paint();
    });

    // Time label shows only on hover over the handle, while dragging, or with keyboard focus.
    let grab = false, over = false, kb = false;
    const vis = () => time.classList.toggle("is-on", grab || over || kb);
    track.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = track.getBoundingClientRect();
      const hx = r.left + 11 + (r.width - 22) * (+range.value / 1439);
      over = Math.abs(e.clientX - hx) <= 14 && Math.abs(e.clientY - (r.top + r.height / 2)) <= 14;
      vis();
    });
    track.addEventListener("pointerleave", () => { over = false; vis(); });
    range.addEventListener("pointerdown", () => { grab = true; vis(); });
    for (const t of ["pointerup", "pointercancel"]) {
      addEventListener(t, () => { if (grab) { grab = false; vis(); } });
    }
    range.addEventListener("focus", () => { kb = range.matches(":focus-visible"); vis(); });
    range.addEventListener("blur", () => { kb = false; vis(); });

    ui.setName(loc.name);
    paint();
  }

  paint();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindUI);
  else bindUI();
  locateByIP();
  setInterval(() => { if (scrub === null) paint(); }, 30000);
})();
