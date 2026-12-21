// Network Anomaly Detection demo: scrolling anomaly score over normal traffic, with a
// fixed-FPR threshold. Attack buttons inject that attack's score curve from anomaly-data.json
// (the file's schema is documented in its "_readme" field), and raise a tiered alert.

import { C, MONO, h, button, fitCanvas, ticker, fakeIP } from './shared.js';

const ORDER = ['port_scan', 'ssh_bruteforce', 'exfiltration', 'dga', 'beaconing', 'dns_tunneling'];
const VISIBLE = 180;          // points on screen
const PPS = 10;               // points per second while playing

export async function mount(root, { reducedMotion }) {
    const res = await fetch(new URL('./anomaly-data.json', import.meta.url));
    if (!res.ok) throw new Error('anomaly-data.json not found');
    const data = await res.json();
    const { baseline, attacks, meta } = data;
    const thr = meta.threshold;
    const keys = [...ORDER.filter(k => attacks[k]), ...Object.keys(attacks).filter(k => !ORDER.includes(k))];

    // y range over all data
    const all = [...baseline, ...keys.flatMap(k => attacks[k].scores), thr];
    const yMin = Math.min(0, ...all);
    const yMax = Math.max(...all) * 1.08;

    const tierOf = (key, peak) => {
        const t = attacks[key].tier;
        if (t) return t.toLowerCase();
        const r = peak / thr;
        return r < 1.5 ? 'low' : r < 2.5 ? 'medium' : 'high';
    };

    /* ---------- DOM ---------- */
    const canvas = h('canvas', { class: 'demo-canvas anomaly-canvas', role: 'img', 'aria-label': 'Line chart of the anomaly score over time, with a dashed threshold line.' });
    const pauseBtn = button('Pause', () => (playing ? pause() : play()), 'demo-btn--ghost demo-btn--sm');
    const playOverlay = reducedMotion ? button('▶ Play', () => { playOverlay.remove(); play(); }, 'demo-play') : null;
    const empty = h('li', { class: 'alert-empty' }, 'No alerts yet. Inject an attack above.');
    const list = h('ol', { class: 'alert-list', 'aria-live': 'polite' }, empty);

    const attackBtns = keys.map(k => button(attacks[k].label, () => inject(k), 'demo-btn--chip'));

    root.append(h('div', { class: 'demo-anomaly' },
        h('div', { class: 'demo-toolbar' },
            h('span', { class: 'demo-label' }, 'Inject an attack:'),
            ...attackBtns),
        h('div', { class: 'demo-chart' }, canvas, playOverlay,
            h('div', { class: 'demo-chart-foot' },
                h('span', { class: 'demo-legend' },
                    h('i', { class: 'lg lg-normal' }), 'normal', h('i', { class: 'lg lg-anom' }), 'above threshold'),
                pauseBtn)),
        h('div', { class: 'demo-panel' },
            h('h3', { class: 'demo-h' }, 'Alerts'),
            list),
        h('p', { class: 'demo-caption' },
            `The model scores each ${meta.step_seconds || 60}-second window of Zeek traffic. The dashed line is set so only ${Math.round((meta.fpr || 0.05) * 100)}% of normal windows cross it, which is why normal traffic still pokes over it now and then. Attacks push the score well past it, and the alerter assigns a risk tier from how far.`),
    ));

    /* ---------- state ---------- */
    let series = [];          // { v, inj } inj = injection id or null
    let baseIdx = 0;
    let queue = [];
    let injCount = 0;
    const injections = new Map();   // id -> { key, peak, raised }
    let clockMin = 9 * 60;
    let playing = false;
    let acc = 0;
    let stop = null;

    const nextBase = () => baseline[baseIdx++ % baseline.length];
    for (let i = 0; i < VISIBLE; i++) series.push({ v: nextBase(), inj: null });

    function pushPoint(p) {
        series.push(p);
        if (series.length > VISIBLE) series.shift();
        clockMin += (meta.step_seconds || 60) / 60;
        if (p.inj != null) {
            const inj = injections.get(p.inj);
            inj.peak = Math.max(inj.peak, p.v);
            if (!inj.raised && p.v > thr) { inj.raised = true; inj.row = addAlert(inj); }
            if (inj.row) updateAlert(inj);
        }
    }

    function inject(key) {
        const id = ++injCount;
        injections.set(id, { key, peak: -Infinity, raised: false });
        const pts = attacks[key].scores.map(v => ({ v, inj: id }));
        if (playing) queue.push(...pts);
        else { pts.forEach(pushPoint); draw(); }
    }

    const fmtClock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;

    function addAlert(inj) {
        empty.remove();
        const a = attacks[inj.key];
        const tier = h('span', { class: 'tier' });
        const peak = h('span', { class: 'alert-peak' });
        const row = h('li', { class: 'alert-row' },
            tier,
            h('div', { class: 'alert-main' },
                h('p', { class: 'alert-title' }, h('strong', {}, a.label),
                    h('span', { class: 'alert-meta' }, ` · ${fmtClock(clockMin)} · src ${fakeIP()} → sensor-pi.lab.example · `), peak),
                h('p', { class: 'alert-text' }, a.explanation || 'Score exceeded the threshold.')));
        row.tier = tier; row.peak = peak;
        list.prepend(row);
        while (list.children.length > 6) list.lastElementChild.remove();
        return row;
    }
    function updateAlert(inj) {
        const t = tierOf(inj.key, inj.peak);
        inj.row.tier.className = `tier tier--${t}`;
        inj.row.tier.textContent = t[0].toUpperCase() + t.slice(1);
        inj.row.peak.textContent = `peak ${inj.peak.toFixed(3)}`;
    }

    /* ---------- drawing ---------- */
    const cv = fitCanvas(canvas, () => draw());
    function draw() {
        const { ctx, w, h: hgt } = cv;
        if (!w) return;
        const P = { l: 46, r: 14, t: 16, b: 24 };
        const W = w - P.l - P.r, H = hgt - P.t - P.b;
        const X = i => P.l + (i / (VISIBLE - 1)) * W;
        const Y = v => P.t + (1 - (v - yMin) / (yMax - yMin)) * H;

        ctx.clearRect(0, 0, w, hgt);
        ctx.fillStyle = C.panel;
        ctx.fillRect(0, 0, w, hgt);

        // grid + y labels
        ctx.font = `11px ${MONO}`;
        ctx.textBaseline = 'middle';
        for (let k = 0; k <= 4; k++) {
            const v = yMin + (k / 4) * (yMax - yMin);
            const y = Y(v);
            ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(P.l, y); ctx.lineTo(P.l + W, y); ctx.stroke();
            ctx.fillStyle = C.dim; ctx.textAlign = 'right';
            ctx.fillText(v.toFixed(2), P.l - 6, y);
        }

        // attack shading
        series.forEach((p, i) => {
            if (p.inj == null) return;
            ctx.fillStyle = 'rgba(255,77,77,0.07)';
            ctx.fillRect(X(i) - W / VISIBLE / 2, P.t, W / VISIBLE + 0.5, H);
        });

        // area
        ctx.beginPath();
        series.forEach((p, i) => (i ? ctx.lineTo(X(i), Y(p.v)) : ctx.moveTo(X(i), Y(p.v))));
        ctx.lineTo(X(series.length - 1), Y(yMin)); ctx.lineTo(X(0), Y(yMin)); ctx.closePath();
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fill();

        // line, red where above threshold
        ctx.lineWidth = 1.8;
        ctx.lineJoin = 'round';
        for (let i = 1; i < series.length; i++) {
            const a = series[i - 1], b = series[i];
            ctx.strokeStyle = (a.v > thr || b.v > thr) ? C.red : '#e8e8e8';
            ctx.beginPath(); ctx.moveTo(X(i - 1), Y(a.v)); ctx.lineTo(X(i), Y(b.v)); ctx.stroke();
        }

        // threshold
        const ty = Y(thr);
        ctx.setLineDash([6, 5]);
        ctx.strokeStyle = C.red; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(P.l, ty); ctx.lineTo(P.l + W, ty); ctx.stroke();
        ctx.setLineDash([]);
        const label = `${Math.round((meta.fpr || 0.05) * 100)}% false-positive threshold`;
        ctx.font = `600 11px ${MONO}`;
        ctx.textAlign = 'right'; ctx.textBaseline = 'bottom';
        const tw = ctx.measureText(label).width;
        ctx.fillStyle = 'rgba(22,22,22,0.85)';
        ctx.fillRect(P.l + W - tw - 8, ty - 18, tw + 8, 15);
        ctx.fillStyle = C.red;
        ctx.fillText(label, P.l + W - 4, ty - 5);

        // axis captions
        ctx.fillStyle = C.dim; ctx.font = `11px ${MONO}`;
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(meta.score_label || 'Anomaly score', P.l, P.t - 4 + 0);
        ctx.textAlign = 'right';
        ctx.fillText('time →', P.l + W, hgt - 6);
    }

    /* ---------- playback ---------- */
    function play() {
        if (playing) return;
        playing = true;
        playOverlay?.remove();
        pauseBtn.textContent = 'Pause';
        acc = 0;
        stop = ticker(dt => {
            acc += dt * PPS;
            let changed = false;
            while (acc >= 1) {
                acc -= 1;
                pushPoint(queue.length ? queue.shift() : { v: nextBase(), inj: null });
                changed = true;
            }
            if (changed) draw();
        });
    }
    function pause() {
        playing = false;
        pauseBtn.textContent = 'Play';
        stop?.();
        // flush any queued attack so its alert still appears
        if (queue.length) { queue.splice(0).forEach(pushPoint); draw(); }
    }

    if (reducedMotion) {
        // Static end state: one attack already injected, alert shown, waiting for Play.
        pauseBtn.textContent = 'Play';
        for (let i = 0; i < 40; i++) pushPoint({ v: nextBase(), inj: null });
        inject(keys[0]);
        for (let i = 0; i < 30; i++) pushPoint({ v: nextBase(), inj: null });
        draw();
    } else {
        play();
    }

    return () => { stop?.(); cv.destroy(); };
}

