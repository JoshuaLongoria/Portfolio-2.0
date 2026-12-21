// SIEM & Log Analysis demo: a generic, Sentinel-style workbook built from sample data.
// Failed-logon dots appear on a world map, a counter and "top source countries" chart update,
// and "Run query" fills the results table produced by the KQL shown in the panel.

import { C, MONO, h, button, copyButton, fitCanvas, ticker, fakeIP, liveStatus } from './shared.js';
import { dotMap } from './worldmap.js';

// [country, u, v, weight]: sample distribution only.
const SOURCES = [
    ['China', 0.75, 0.31, 9], ['Russia', 0.63, 0.19, 8], ['Netherlands', 0.513, 0.24, 6],
    ['Brazil', 0.33, 0.61, 5], ['Vietnam', 0.775, 0.43, 5], ['India', 0.69, 0.41, 4],
    ['United States', 0.2, 0.3, 4], ['Germany', 0.528, 0.25, 3], ['Indonesia', 0.8, 0.53, 3], ['Romania', 0.556, 0.265, 2],
];
const HONEYPOT = { u: 0.245, v: 0.33, label: 'honeypot-vm' };

const KQL = `Failed_Logins_CL
| where TimeGenerated > ago(24h)
| summarize FailedLogons = count(), LastSeen = max(TimeGenerated)
    by SourceIP, Country
| top 8 by FailedLogons desc`;

export async function mount(root, { reducedMotion }) {
    // Each country gets a small pool of fake (documentation-range) source IPs.
    const pools = new Map(SOURCES.map(([c]) => [c, Array.from({ length: 3 }, () => fakeIP())]));
    const totalW = SOURCES.reduce((s, x) => s + x[3], 0);
    const pickSource = () => {
        let r = Math.random() * totalW;
        for (const s of SOURCES) { if ((r -= s[3]) <= 0) return s; }
        return SOURCES[0];
    };

    const events = [];             // for the map: { u, v, t }
    const byIP = new Map();        // SourceIP -> { ip, country, count, last }
    const byCountry = new Map();
    let total = 0;
    let clock = 0;                 // seconds since 00:00 UTC (fake)
    let time = 0;

    function addEvent(animated = true) {
        const [country, u, v] = pickSource();
        const ip = pools.get(country)[Math.floor(Math.random() * 3)];
        clock += 7 + Math.random() * 40;
        total++;
        byCountry.set(country, (byCountry.get(country) || 0) + 1);
        const rec = byIP.get(ip) || { ip, country, count: 0, last: 0 };
        rec.count++; rec.last = clock;
        byIP.set(ip, rec);
        events.push({ u: u + (Math.random() - 0.5) * 0.03, v: v + (Math.random() - 0.5) * 0.03, t: animated ? time : -10 });
        if (events.length > 160) events.shift();
    }

    /* ---------- DOM ---------- */
    const canvas = h('canvas', { class: 'demo-canvas siem-map', role: 'img', 'aria-label': 'World map with dots where failed logons came from.' });
    const counter = h('span', { class: 'siem-count' }, '0');
    const bars = h('ol', { class: 'siem-bars' });
    const tbody = h('tbody', {}, h('tr', {}, h('td', { colspan: '4', class: 'siem-empty' }, 'Press "Run query" to see results.')));
    const status = liveStatus('');
    const pauseBtn = button('Pause feed', () => (stop ? pauseFeed() : startFeed()), 'demo-btn--ghost demo-btn--sm');
    const runBtn = button('▶ Run query', runQuery);
    const playOverlay = reducedMotion ? button('▶ Play', () => startFeed(), 'demo-play') : null;

    root.append(h('div', { class: 'demo-siem' },
        h('div', { class: 'siem-top' },
            h('div', { class: 'demo-chart siem-map-wrap' },
                h('p', { class: 'siem-kpi' }, h('span', { class: 'demo-label' }, 'Failed logons · 24h'), counter),
                canvas, playOverlay,
                h('div', { class: 'demo-chart-foot' },
                    h('span', { class: 'demo-legend' }, h('i', { class: 'lg lg-anom' }), 'failed logon', h('i', { class: 'lg lg-home' }), HONEYPOT.label),
                    pauseBtn)),
            h('div', { class: 'demo-panel' },
                h('h3', { class: 'demo-h' }, 'Top source countries'),
                bars)),
        h('div', { class: 'siem-bottom' },
            h('div', { class: 'demo-panel siem-query' },
                h('div', { class: 'demo-panel-head' }, h('h3', { class: 'demo-h' }, 'KQL'), copyButton(() => KQL)),
                h('pre', { class: 'demo-code', tabindex: '0' }, h('code', {}, KQL)),
                h('div', { class: 'demo-row' }, runBtn, status)),
            h('div', { class: 'demo-panel siem-results' },
                h('h3', { class: 'demo-h' }, 'Results'),
                h('div', { class: 'table-wrap' },
                    h('table', { class: 'demo-table' },
                        h('thead', {}, h('tr', {}, ['SourceIP', 'Country', 'FailedLogons', 'LastSeen (UTC)'].map(t => h('th', { scope: 'col' }, t)))),
                        tbody)))),
        h('p', { class: 'demo-caption' },
            'An internet-facing honeypot VM logs failed sign-ins, the KQL transform normalizes them into a Failed_Logins_CL table, and the workbook maps where they come from. All addresses here are from reserved documentation ranges.'),
    ));

    /* ---------- map ---------- */
    let layer = null;
    const cv = fitCanvas(canvas, s => { layer = dotMap(Math.round(s.w), Math.round(s.h), 7, 2.2, '#333333'); draw(); });

    function draw() {
        const { ctx, w, h: hh } = cv;
        if (!w || !layer) return;
        ctx.fillStyle = C.panel;
        ctx.fillRect(0, 0, w, hh);
        ctx.drawImage(layer.canvas, 0, 0, w, hh);
        const hx = HONEYPOT.u * w, hy = HONEYPOT.v * hh;
        for (const e of events) {
            const x = e.u * w, y = e.v * hh;
            const age = time - e.t;
            if (age < 1.6) {
                const k = age / 1.6;
                ctx.strokeStyle = `rgba(255,77,77,${0.3 * (1 - k)})`;
                ctx.lineWidth = 1;
                ctx.beginPath(); ctx.moveTo(x, y);
                ctx.quadraticCurveTo((x + hx) / 2, Math.min(y, hy) - 40, hx, hy); ctx.stroke();
                ctx.strokeStyle = `rgba(255,77,77,${1 - k})`;
                ctx.beginPath(); ctx.arc(x, y, 3 + k * 14, 0, Math.PI * 2); ctx.stroke();
            }
            ctx.fillStyle = age < 1.6 ? C.red : 'rgba(255,77,77,0.55)';
            ctx.beginPath(); ctx.arc(x, y, 2.6, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = C.white;
        ctx.beginPath(); ctx.arc(hx, hy, 4.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = C.white;
        ctx.beginPath(); ctx.arc(hx, hy, 9, 0, Math.PI * 2); ctx.stroke();
        ctx.font = `11px ${MONO}`; ctx.fillStyle = C.text; ctx.textAlign = 'left';
        ctx.fillText(HONEYPOT.label, hx + 13, hy + 4);
    }

    function renderStats() {
        counter.textContent = total.toLocaleString('en-US');
        const top = [...byCountry.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
        const max = top[0]?.[1] || 1;
        bars.replaceChildren(...top.map(([c, n]) => h('li', {},
            h('span', { class: 'bar-label' }, c),
            h('span', { class: 'bar-track' }, h('span', { class: 'bar-fill', style: `width:${(n / max) * 100}%` })),
            h('span', { class: 'bar-val' }, String(n)))));
    }

    /* ---------- query ---------- */
    const seq = { gen: 0 };
    const fmt = s => {
        const t = Math.floor(s) % 86400;
        return [t / 3600, (t / 60) % 60, t % 60].map(x => String(Math.floor(x)).padStart(2, '0')).join(':');
    };
    function runQuery() {
        const my = ++seq.gen;
        const rows = [...byIP.values()].sort((a, b) => b.count - a.count).slice(0, 8);
        tbody.replaceChildren();
        status.textContent = 'Running…';
        runBtn.disabled = true;
        const add = (i) => {
            if (my !== seq.gen) return;
            if (i >= rows.length) {
                status.textContent = `${rows.length} rows · sample data`;
                runBtn.disabled = false;
                return;
            }
            const r = rows[i];
            tbody.append(h('tr', { class: reducedMotion ? '' : 'row-in' },
                h('td', {}, r.ip), h('td', {}, r.country), h('td', { class: 'num' }, String(r.count)), h('td', {}, fmt(r.last))));
            if (reducedMotion) add(i + 1);
            else setTimeout(() => add(i + 1), 140);
        };
        setTimeout(() => add(0), reducedMotion ? 0 : 450);
    }

    /* ---------- feed ---------- */
    let stop = null, acc = 0;
    function startFeed() {
        if (stop) return;
        playOverlay?.remove();
        pauseBtn.textContent = 'Pause feed';
        stop = ticker(dt => {
            time += dt;
            acc += dt;
            if (acc > 0.32) { acc = 0; addEvent(); renderStats(); }
            draw();
        });
    }
    function pauseFeed() {
        stop?.(); stop = null;
        pauseBtn.textContent = 'Resume feed';
        draw();
    }

    // Seed some history so the map isn't empty.
    for (let i = 0; i < (reducedMotion ? 180 : 40); i++) addEvent(false);
    renderStats();
    if (reducedMotion) { pauseBtn.textContent = 'Resume feed'; runQuery(); draw(); }
    else startFeed();

    return () => { stop?.(); seq.gen++; cv.destroy(); };
}
