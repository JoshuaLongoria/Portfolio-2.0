// Cyber-aerial research demo: a CONCEPT animation, not results. Top-down neighborhood where an
// unknown (red) drone approaches a home's privacy zone; cooperative (white) drones deploy to shield
// it. A "Lab log" tab lists the hands-on labs, each with a ~10 s replay in the same canvas.
// The drones are generic micro-quadcopters (Crazyflie-style X frame), drawn from scratch.

import { C, MONO, h, button, fitCanvas, ticker, liveStatus, clamp, lerp, ease } from './shared.js';

export const meta = { tag: 'Concept simulation of my research area, not results.' };

/* Edit the lab log here. icon: 'radio' | 'avoid' | 'decoy'; replay: which animation to play. */
const LABS = [
    { title: 'Lab 1 · Crazyflie 2.x + Crazyradio setup and first flight', desc: 'Set up the Crazyradio link to the Crazyflie 2.x, then a first flight: take off, hover, land.', icon: 'radio', replay: 'flight' },
    { title: 'Lab 2 · Obstacle avoidance', desc: 'The Crazyflie flies to a goal point and steers around obstacles in its way.', icon: 'avoid', replay: 'avoid' },
    { title: 'Lab 3 · Decoy waypoints', desc: 'The Crazyflie sets random points around the objective, so an observer sees a random point instead of the real objective.', icon: 'decoy', replay: 'decoy' },
];
const LAB_SECONDS = 10;

const W = 800, H = 400;
const ZONE = { x: 665, y: 118, r: 92 };
const BASE = { x: 130, y: 150 };
const HOUSES = [
    [20, 20, 80, 60], [140, 22, 80, 52],
    [300, 25, 90, 60], [420, 25, 90, 60], [300, 115, 90, 55], [420, 115, 90, 55],
    [20, 240, 80, 60], [130, 240, 90, 60], [20, 325, 80, 55], [130, 325, 90, 55],
    [300, 240, 90, 60], [420, 240, 90, 60], [300, 325, 90, 55], [420, 325, 90, 55],
    [600, 240, 80, 60], [700, 240, 80, 60], [600, 325, 80, 55], [700, 325, 80, 55],
];
const HOME = [622, 80, 86, 76];
const TREES = [[230, 100, 12], [560, 60, 14], [760, 40, 16], [770, 150, 12], [110, 210, 0], [235, 300, 10], [560, 300, 12], [760, 205, 0], [250, 160, 9]].filter(t => t[2]);
const MAL_PATH = [[20, 392], [300, 214], [520, 196]];

const ICONS = {
    radio: '<path d="M4 18h6v3H4z"/><path d="M7 18v-6"/><path d="M11 9a5 5 0 0 1 6 0M9 6a9 9 0 0 1 10 0"/>',
    avoid: '<rect x="9" y="4" width="6" height="8" rx="1"/><path d="M3 20c4 0 4-6 9-6s5 6 9 6"/>',
    decoy: '<circle cx="12" cy="12" r="2"/><path d="M5 5l2 2M7 5L5 7M17 5l2 2M19 5l-2 2M5 17l2 2M7 17l-2 2M17 17l2 2M19 17l-2 2"/>',
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export async function mount(root, { reducedMotion }) {
    /* ---------- DOM ---------- */
    const canvas = h('canvas', { class: 'demo-canvas drone-canvas', role: 'img', 'aria-label': 'Top-down concept animation of a neighborhood, an unknown drone and cooperative drones.' });
    const status = liveStatus('');
    const deployBtn = button('Deploy cooperative drones', () => deploy());
    const resetBtn = button('Reset', () => startScenario(), 'demo-btn--ghost');
    const playOverlay = reducedMotion ? button('▶ Play', () => { startScenario(); }, 'demo-play') : null;
    const phase = h('p', { class: 'drone-phase', 'aria-hidden': 'true' });

    const tabScenario = h('button', { type: 'button', role: 'tab', id: 'tab-sc', 'aria-controls': 'panel-sc', 'aria-selected': 'true', class: 'demo-tab' }, 'Scenario');
    const tabLabs = h('button', { type: 'button', role: 'tab', id: 'tab-labs', 'aria-controls': 'panel-labs', 'aria-selected': 'false', tabindex: '-1', class: 'demo-tab' }, 'Lab log');
    const panelSc = h('div', { role: 'tabpanel', id: 'panel-sc', 'aria-labelledby': 'tab-sc', class: 'demo-tabpanel' },
        h('p', {}, 'Small drones can carry cameras into places people expect to be private. One defense idea in my research area: when an unknown drone comes near a home\'s privacy zone, a few cooperative drones fly in and position themselves between it and the house, blocking its view and keeping it outside the zone.'),
        h('p', { class: 'demo-note' }, 'This is a concept animation of the research area. It is not an experiment, and it shows no results.'));
    const labList = h('ul', { class: 'lab-log' }, LABS.map((lab, i) => h('li', { class: 'lab-entry' },
        h('span', { class: 'lab-icon', 'aria-hidden': 'true', html: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[lab.icon] || ICONS.radio}</svg>` }),
        h('div', { class: 'lab-text' }, h('p', { class: 'lab-title' }, lab.title), h('p', { class: 'lab-desc' }, lab.desc)),
        button('▶ Replay', () => startLab(i), 'demo-btn--ghost demo-btn--sm'))));
    const panelLabs = h('div', { role: 'tabpanel', id: 'panel-labs', 'aria-labelledby': 'tab-labs', class: 'demo-tabpanel', hidden: true }, labList);

    const selectTab = which => {
        const sc = which === 'sc';
        tabScenario.setAttribute('aria-selected', String(sc)); tabLabs.setAttribute('aria-selected', String(!sc));
        tabScenario.tabIndex = sc ? 0 : -1; tabLabs.tabIndex = sc ? -1 : 0;
        panelSc.hidden = !sc; panelLabs.hidden = sc;
    };
    tabScenario.addEventListener('click', () => { selectTab('sc'); if (mode !== 'scenario') startScenario(); });
    tabLabs.addEventListener('click', () => selectTab('labs'));
    [tabScenario, tabLabs].forEach(t => t.addEventListener('keydown', e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const next = t === tabScenario ? tabLabs : tabScenario;
            next.focus(); next.click();
        }
    }));

    root.append(h('div', { class: 'demo-drones' },
        h('div', { class: 'demo-chart drone-stage' }, canvas, phase, playOverlay),
        h('div', { class: 'demo-row' }, deployBtn, resetBtn, status),
        h('div', { class: 'demo-tabs' }, h('div', { role: 'tablist', 'aria-label': 'Drone demo', class: 'demo-tablist' }, tabScenario, tabLabs), panelSc, panelLabs),
    ));

    const cv = fitCanvas(canvas, () => draw());

    /* ---------- state ---------- */
    let mode = 'scenario';     // 'scenario' | lab index
    let time = 0, labT = 0, spin = true;
    let sc;                    // scenario state
    let decoy = null;          // lab 3 random points

    function setStatus(text) { if (status.textContent !== text) status.textContent = text; }

    function newScenario() {
        return {
            mal: { x: MAL_PATH[0][0], y: MAL_PATH[0][1], wp: 1, a: 0 },
            friends: [0, 1, 2].map(i => ({ x: BASE.x - 22 + i * 22, y: BASE.y + (i === 1 ? -14 : 8), a: 0 })),
            deployed: false, pushed: false, state: 'approach', loiterA: 0,
        };
    }

    const approachDir = (() => {
        const [x, y] = MAL_PATH[MAL_PATH.length - 1];
        const d = Math.hypot(x - ZONE.x, y - ZONE.y);
        return { x: (x - ZONE.x) / d, y: (y - ZONE.y) / d };
    })();

    function moveToward(o, tx, ty, speed, dt) {
        const dx = tx - o.x, dy = ty - o.y, d = Math.hypot(dx, dy);
        if (d < 0.5) return true;
        const step = Math.min(d, speed * dt);
        o.x += (dx / d) * step; o.y += (dy / d) * step;
        o.a = Math.atan2(dy, dx);
        return d < 3;
    }

    function stepScenario(dt) {
        const m = sc.mal;
        if (m.wp < MAL_PATH.length) {
            if (moveToward(m, MAL_PATH[m.wp][0], MAL_PATH[m.wp][1], 85, dt)) m.wp++;
        } else {
            // Loiter inside the zone, or outside once pushed back.
            const rr = sc.pushed ? ZONE.r * 1.62 : ZONE.r * 0.55;
            sc.loiterA += dt * 1.6;
            const cx = ZONE.x + approachDir.x * rr, cy = ZONE.y + approachDir.y * rr;
            moveToward(m, cx + Math.cos(sc.loiterA) * 14, cy + Math.sin(sc.loiterA) * 10, sc.pushed ? 70 : 55, dt);
        }
        if (sc.deployed) {
            const ang = Math.atan2(m.y - ZONE.y, m.x - ZONE.x);
            let arrived = 0;
            sc.friends.forEach((f, i) => {
                const a = ang + (i - 1) * 0.42;
                const tx = ZONE.x + Math.cos(a) * ZONE.r * 1.05, ty = ZONE.y + Math.sin(a) * ZONE.r * 1.05;
                if (moveToward(f, tx, ty, 120, dt)) arrived++;
                if (dist(f, m) < 95) sc.pushed = true;
            });
            if (arrived === 3 && dist(m, ZONE) > ZONE.r) sc.state = 'shielded';
            else sc.state = 'deploying';
        } else {
            sc.state = dist(m, ZONE) < ZONE.r ? 'breach' : 'approach';
        }
        setStatus({
            approach: 'An unknown drone is heading toward the house.',
            breach: 'The unknown drone is inside the privacy zone and could film the house.',
            deploying: 'Cooperative drones are moving in.',
            shielded: 'Shielded: the cooperative drones block its view and keep it outside the zone.',
        }[sc.state]);
        deployBtn.disabled = sc.deployed;
    }

    function deploy() {
        if (mode !== 'scenario') startScenario();
        if (!sc.deployed) { sc.deployed = true; ensureRunning(); }
    }

    function startScenario() {
        playOverlay?.remove();
        mode = 'scenario';
        sc = newScenario();
        spin = true;
        phase.textContent = '';
        selectTab('sc');
        ensureRunning();
    }

    function startLab(i) {
        playOverlay?.remove();
        mode = i;
        labT = 0;
        spin = true;
        if (LABS[i].replay === 'decoy') decoy = makeDecoys();
        setStatus(`Replaying ${LABS[i].title}.`);
        deployBtn.disabled = false;
        ensureRunning();
    }

    /* ---------- loop ---------- */
    let stop = null;
    function ensureRunning() {
        if (stop) return;
        stop = ticker(dt => {
            time += dt;
            if (mode === 'scenario') stepScenario(dt);
            else {
                labT += dt;
                if (labT >= LAB_SECONDS) {
                    labT = LAB_SECONDS;
                    spin = false;
                    draw();
                    setStatus(`${LABS[mode].title}: replay finished.`);
                    stop(); stop = null;
                    return;
                }
            }
            draw();
        });
    }

    /* ---------- drawing ---------- */
    function frame() {
        const { ctx, w, h: hh } = cv;
        const s = Math.min(w / W, hh / H);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const dpr = canvas.width / (w || 1);
        ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (w - W * s) / 2, dpr * (hh - H * s) / 2);
        return ctx;
    }

    function draw() {
        if (!cv.w) return;
        const { ctx: raw, w, h: hh } = cv;
        const dpr = canvas.width / w;
        raw.setTransform(dpr, 0, 0, dpr, 0, 0);
        raw.fillStyle = '#0d0d0d';
        raw.fillRect(0, 0, w, hh);
        const ctx = frame();
        if (mode === 'scenario') drawScenario(ctx);
        else ({ flight: drawFlight, avoid: drawAvoid, decoy: drawDecoy })[LABS[mode].replay](ctx, labT);
    }

    function drawNeighborhood(ctx) {
        ctx.fillStyle = '#131313';
        ctx.fillRect(0, 0, W, H);
        // roads
        ctx.fillStyle = '#1d1d1d';
        ctx.fillRect(0, 182, W, 36);
        ctx.fillRect(242, 0, 36, H);
        ctx.fillRect(542, 0, 36, H);
        ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 1.5; ctx.setLineDash([10, 10]);
        ctx.beginPath(); ctx.moveTo(0, 200); ctx.lineTo(W, 200); ctx.moveTo(260, 0); ctx.lineTo(260, H); ctx.moveTo(560, 0); ctx.lineTo(560, H); ctx.stroke();
        ctx.setLineDash([]);
        // trees
        for (const [x, y, r] of TREES) {
            ctx.fillStyle = '#1f2b22'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
        // houses (pitched roofs from above)
        const house = ([x, y, w, hgt], home = false) => {
            ctx.fillStyle = home ? '#f2f2f2' : '#bdbdbd';
            ctx.fillRect(x, y, w, hgt / 2);
            ctx.fillStyle = home ? '#d6d6d6' : '#9d9d9d';
            ctx.fillRect(x, y + hgt / 2, w, hgt / 2);
            ctx.strokeStyle = home ? '#8a8a8a' : '#6d6d6d'; ctx.lineWidth = 1;
            ctx.beginPath(); ctx.moveTo(x + 4, y + hgt / 2); ctx.lineTo(x + w - 4, y + hgt / 2); ctx.stroke();
        };
        HOUSES.forEach(b => house(b));
        house(HOME, true);
        ctx.font = `600 11px ${MONO}`; ctx.fillStyle = '#111'; ctx.textAlign = 'center';
        ctx.fillText('home', HOME[0] + HOME[2] / 2, HOME[1] + HOME[3] / 2 - 6);
        // base pad
        ctx.strokeStyle = '#5a5a5a'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(BASE.x, BASE.y, 30, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = C.muted; ctx.font = `11px ${MONO}`;
        ctx.fillText('base', BASE.x, BASE.y + 44);
    }

    function drawScenario(ctx) {
        drawNeighborhood(ctx);
        const m = sc.mal;
        const st = sc.state;
        const t = time;

        // privacy zone
        const breach = st === 'breach';
        const shielded = st === 'shielded';
        ctx.lineWidth = 2;
        if (breach) {
            ctx.fillStyle = `rgba(255,77,77,${0.08 + 0.05 * Math.sin(t * 6)})`;
            ctx.beginPath(); ctx.arc(ZONE.x, ZONE.y, ZONE.r, 0, Math.PI * 2); ctx.fill();
            ctx.strokeStyle = C.red; ctx.setLineDash([]);
        } else if (shielded) {
            ctx.strokeStyle = C.white; ctx.setLineDash([]);
        } else {
            ctx.strokeStyle = m.wp >= 2 ? '#bbbbbb' : '#6a6a6a'; ctx.setLineDash([6, 6]);
        }
        ctx.beginPath(); ctx.arc(ZONE.x, ZONE.y, ZONE.r, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = `600 11px ${MONO}`; ctx.textAlign = 'center';
        ctx.fillStyle = breach ? C.red : shielded ? C.white : C.muted;
        ctx.fillText(breach ? 'PRIVACY ZONE · BREACHED' : shielded ? 'PRIVACY ZONE · SHIELDED' : 'privacy zone', ZONE.x, ZONE.y + ZONE.r + 16);

        // camera view cone from the unknown drone toward the house
        if (m.wp >= 2) {
            const ang = Math.atan2(ZONE.y - m.y, ZONE.x - m.x);
            const full = dist(m, ZONE);
            const len = sc.pushed ? Math.max(20, full - ZONE.r * 1.05) : full;
            ctx.fillStyle = 'rgba(255,77,77,0.13)';
            ctx.beginPath(); ctx.moveTo(m.x, m.y);
            ctx.arc(m.x, m.y, len, ang - 0.2, ang + 0.2); ctx.closePath(); ctx.fill();
            if (sc.pushed) {
                ctx.strokeStyle = C.white; ctx.lineWidth = 2;
                ctx.beginPath(); ctx.arc(m.x, m.y, len, ang - 0.2, ang + 0.2); ctx.stroke();
            }
        }

        sc.friends.forEach(f => drawDrone(ctx, f.x, f.y, f.a, 1, false, t));
        drawDrone(ctx, m.x, m.y, m.a, 1, true, t);
        ctx.font = `11px ${MONO}`; ctx.fillStyle = C.red; ctx.textAlign = 'left';
        ctx.fillText('unknown', m.x + 20, m.y - 14);
    }

    // Generic micro-quadcopter, X frame, from above.
    function drawDrone(ctx, x, y, heading, scale, hostile, t) {
        const s = 12 * scale;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(heading + Math.PI / 4);
        const frameCol = hostile ? C.red : '#e6e6e6';
        ctx.strokeStyle = frameCol; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(-s, -s); ctx.lineTo(s, s); ctx.moveTo(s, -s); ctx.lineTo(-s, s); ctx.stroke();
        for (const [mx, my] of [[-s, -s], [s, -s], [s, s], [-s, s]]) {
            ctx.fillStyle = 'rgba(255,255,255,0.12)';
            ctx.beginPath(); ctx.arc(mx, my, s * 0.72, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = frameCol;
            ctx.beginPath(); ctx.arc(mx, my, 2.6, 0, Math.PI * 2); ctx.fill();
            const a = spin && !reducedMotionStatic() ? t * 38 * (mx * my > 0 ? 1 : -1) : 0.6;
            ctx.strokeStyle = hostile ? '#ffb3b3' : '#ffffff'; ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(mx + Math.cos(a) * s * 0.7, my + Math.sin(a) * s * 0.7);
            ctx.lineTo(mx - Math.cos(a) * s * 0.7, my - Math.sin(a) * s * 0.7);
            ctx.stroke();
        }
        ctx.rotate(-Math.PI / 4);
        ctx.fillStyle = hostile ? '#7a0000' : '#2a2a2a';
        ctx.strokeStyle = frameCol; ctx.lineWidth = 1.2;
        roundRect(ctx, -s * 0.42, -s * 0.28, s * 0.84, s * 0.56, 2.5);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = hostile ? '#ff4d4d' : '#ffffff';
        ctx.beginPath(); ctx.arc(s * 0.32, 0, 1.6, 0, Math.PI * 2); ctx.fill();   // front LED
        ctx.restore();
    }

    function roundRect(ctx, x, y, w, hgt, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hgt, r); ctx.arcTo(x + w, y + hgt, x, y + hgt, r);
        ctx.arcTo(x, y + hgt, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    }

    let staticFrame = false;
    const reducedMotionStatic = () => staticFrame;

    function labFloor(ctx, title) {
        ctx.fillStyle = '#121212'; ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#1e1e1e'; ctx.lineWidth = 1;
        for (let x = 0; x <= W; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); }
        for (let y = 0; y <= H; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
        phase.textContent = title;
    }

    /* Lab 1: side view, radio link, takeoff -> hover -> land */
    function drawFlight(ctx, t) {
        const label = t < 2 ? 'Pairing the Crazyradio link' : t < 4.5 ? 'Takeoff' : t < 7.5 ? 'Hover' : t < 9.5 ? 'Land' : 'Landed · link still up';
        ctx.fillStyle = '#121212'; ctx.fillRect(0, 0, W, H);
        phase.textContent = `Lab 1 · ${label}`;
        const ground = 330;
        ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(30, ground); ctx.lineTo(W - 30, ground); ctx.stroke();
        // laptop + radio dongle
        ctx.fillStyle = '#2a2a2a'; ctx.fillRect(70, ground - 8, 110, 8);
        ctx.fillStyle = '#1c1c1c'; ctx.strokeStyle = '#555'; ctx.lineWidth = 1.5;
        ctx.fillRect(80, ground - 78, 90, 70); ctx.strokeRect(80, ground - 78, 90, 70);
        ctx.fillStyle = '#e6e6e6'; ctx.fillRect(180, ground - 14, 26, 9);
        ctx.strokeStyle = '#e6e6e6'; ctx.beginPath(); ctx.moveTo(203, ground - 14); ctx.lineTo(203, ground - 40); ctx.stroke();
        ctx.font = `11px ${MONO}`; ctx.fillStyle = C.muted; ctx.textAlign = 'left';
        ctx.fillText('Crazyradio', 172, ground + 20);

        // altitude profile
        const hoverY = 175, groundY = ground - 12;
        let y = groundY;
        if (t >= 2 && t < 4.5) y = lerp(groundY, hoverY, ease((t - 2) / 2.5));
        else if (t >= 4.5 && t < 7.5) y = hoverY + Math.sin((t - 4.5) * 3) * 4;
        else if (t >= 7.5 && t < 9.5) y = lerp(hoverY, groundY, ease((t - 7.5) / 2));
        const x = 540;
        ctx.setLineDash([4, 8]); ctx.strokeStyle = '#2e2e2e';
        ctx.beginPath(); ctx.moveTo(x - 90, hoverY); ctx.lineTo(x + 90, hoverY); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = C.dim; ctx.fillText('hover height', x + 96, hoverY + 4);

        // radio packets
        const ax = 203, ay = ground - 40;
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.setLineDash([3, 6]);
        ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo((ax + x) / 2, Math.min(ay, y) - 90, x, y - 10); ctx.stroke(); ctx.setLineDash([]);
        if (t > 0.2) {
            for (let k = 0; k < 6; k++) {
                const up = k % 2 === 0;
                let p = ((t * 0.9 + k / 6) % 1);
                if (!up) p = 1 - p;
                const qx = (1 - p) ** 2 * ax + 2 * (1 - p) * p * ((ax + x) / 2) + p * p * x;
                const qy = (1 - p) ** 2 * ay + 2 * (1 - p) * p * (Math.min(ay, y) - 90) + p * p * (y - 10);
                ctx.fillStyle = up ? C.white : C.red;
                ctx.fillRect(qx - 3, qy - 3, 6, 6);
            }
        }
        // drone, side profile
        const spinning = t > 1.2 && t < 9.7 && spin;
        ctx.fillStyle = '#2a2a2a'; ctx.strokeStyle = '#e6e6e6'; ctx.lineWidth = 1.5;
        roundRect(ctx, x - 34, y - 4, 68, 8, 3); ctx.fill(); ctx.stroke();
        for (const px of [x - 30, x + 30]) {
            ctx.fillStyle = '#e6e6e6'; ctx.fillRect(px - 3, y - 12, 6, 8);
            const rx = spinning ? 4 + 18 * Math.abs(Math.cos(time * 55 + px)) : 16;
            ctx.strokeStyle = spinning ? 'rgba(255,255,255,0.8)' : '#bbbbbb';
            ctx.beginPath(); ctx.ellipse(px, y - 13, rx, 2, 0, 0, Math.PI * 2); ctx.stroke();
            ctx.strokeStyle = '#6a6a6a'; ctx.beginPath(); ctx.moveTo(px, y + 4); ctx.lineTo(px, y + 12); ctx.stroke();
        }
        ctx.fillStyle = C.red; ctx.beginPath(); ctx.arc(x + 20, y, 2, 0, Math.PI * 2); ctx.fill();
    }

    /* Lab 2: top-down obstacle avoidance */
    const OBST = [[220, 110, 70, 180], [430, 40, 60, 170], [430, 262, 60, 100], [610, 150, 50, 100]];
    const ROUTE = [[80, 200], [165, 200], [190, 78], [335, 70], [390, 236], [520, 236], [580, 310], [690, 310], [720, 200]];
    const routeLen = ROUTE.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - ROUTE[i][0], p[1] - ROUTE[i][1]), 0);
    function pointOnRoute(k) {
        let d = k * routeLen;
        for (let i = 1; i < ROUTE.length; i++) {
            const a = ROUTE[i - 1], b = ROUTE[i], seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (d <= seg) { const u = d / seg; return { x: lerp(a[0], b[0], u), y: lerp(a[1], b[1], u), a: Math.atan2(b[1] - a[1], b[0] - a[0]) }; }
            d -= seg;
        }
        const e = ROUTE[ROUTE.length - 1]; return { x: e[0], y: e[1], a: 0 };
    }
    const rectDist = (p, [x, y, w, hgt]) => Math.hypot(Math.max(x - p.x, 0, p.x - (x + w)), Math.max(y - p.y, 0, p.y - (y + hgt)));

    function drawAvoid(ctx, t) {
        const k = clamp((t - 0.5) / 9);
        const p = pointOnRoute(ease(k));
        const near = OBST.some(o => rectDist(p, o) < 45);
        labFloor(ctx, `Lab 2 · ${t < 0.5 ? 'Planning a route' : k >= 1 ? 'Goal reached' : near ? 'Obstacle close, steering around it' : 'Flying to the goal'}`);
        for (const [x, y, w, hgt] of OBST) {
            ctx.fillStyle = '#2b2b2b'; ctx.fillRect(x, y, w, hgt);
            ctx.strokeStyle = '#4a4a4a'; ctx.lineWidth = 1.5; ctx.strokeRect(x, y, w, hgt);
        }
        // planned route (faint) and flown trail
        ctx.setLineDash([4, 6]); ctx.strokeStyle = '#333'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ROUTE.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 2;
        ctx.beginPath();
        for (let q = 0; q <= ease(k); q += 0.01) { const r = pointOnRoute(q); q ? ctx.lineTo(r.x, r.y) : ctx.moveTo(r.x, r.y); }
        ctx.lineTo(p.x, p.y); ctx.stroke();
        // start / goal
        ctx.font = `600 11px ${MONO}`; ctx.textAlign = 'center';
        ctx.strokeStyle = '#777'; ctx.beginPath(); ctx.arc(80, 200, 18, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = C.muted; ctx.fillText('start', 80, 236);
        ctx.strokeStyle = C.red; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(720, 200, 18, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = C.red; ctx.fillText('goal', 720, 236);
        // sensing ring
        ctx.strokeStyle = near ? C.red : 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1.2; ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(p.x, p.y, 45, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        drawDrone(ctx, p.x, p.y, p.a, 1, false, time);
    }

    /* Lab 3: decoy waypoints around the real objective */
    function makeDecoys() {
        const O = { x: 520, y: 190 };
        const pts = [];
        while (pts.length < 4) {
            const a = Math.random() * Math.PI * 2, r = 75 + Math.random() * 85;
            const q = { x: O.x + Math.cos(a) * r, y: O.y + Math.sin(a) * r * 0.8 };
            if (q.x > 60 && q.x < W - 40 && q.y > 40 && q.y < H - 40 && pts.every(o => dist(o, q) > 60)) pts.push(q);
        }
        const stops = [...pts];
        stops.splice(Math.floor(Math.random() * 5), 0, O);
        return { O, stops, start: { x: 70, y: 340 } };
    }

    function drawDecoy(ctx, t) {
        const { O, stops, start } = decoy;
        const hold = 0.8, legs = stops.length;
        const travel = (LAB_SECONDS - 0.4 - legs * hold) / legs;
        let pos = { ...start, a: 0 }, visited = 0, tt = t - 0.4;
        let prev = start;
        for (let i = 0; i < legs; i++) {
            if (tt <= 0) break;
            const target = stops[i];
            if (tt < travel) {
                const u = ease(tt / travel);
                pos = { x: lerp(prev.x, target.x, u), y: lerp(prev.y, target.y, u), a: Math.atan2(target.y - prev.y, target.x - prev.x) };
                break;
            }
            tt -= travel;
            pos = { x: target.x, y: target.y + Math.sin(t * 6) * 1.5, a: pos.a };
            visited = i + 1;
            if (tt < hold) break;
            tt -= hold;
            prev = target;
        }
        const done = t >= LAB_SECONDS - 0.05;
        labFloor(ctx, `Lab 3 · ${done ? 'An observer sees several identical stops' : 'Visiting random points around the objective'}`);
        // real objective, shown only to the viewer
        ctx.setLineDash([5, 5]); ctx.strokeStyle = C.red; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(O.x, O.y, 26, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
        ctx.font = `11px ${MONO}`; ctx.fillStyle = C.red; ctx.textAlign = 'center';
        ctx.fillText('real objective (only shown to you)', O.x, O.y - 34);
        // flown path
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(start.x, start.y);
        stops.slice(0, visited).forEach(s => ctx.lineTo(s.x, s.y));
        ctx.lineTo(pos.x, pos.y); ctx.stroke();
        // identical stop markers
        stops.slice(0, visited).forEach((s, i) => {
            ctx.strokeStyle = C.white; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(s.x - 7, s.y - 7); ctx.lineTo(s.x + 7, s.y + 7); ctx.moveTo(s.x + 7, s.y - 7); ctx.lineTo(s.x - 7, s.y + 7); ctx.stroke();
            ctx.fillStyle = C.muted; ctx.fillText(`stop ${i + 1}`, s.x, s.y + 22);
        });
        ctx.fillStyle = C.muted; ctx.fillText('start', start.x, start.y + 26);
        drawDrone(ctx, pos.x, pos.y, pos.a, 1, false, time);
    }

    /* ---------- start ---------- */
    if (reducedMotion) {
        // Static end state: shielded, rotors still. Play runs it from the start.
        sc = newScenario();
        sc.mal.wp = MAL_PATH.length;
        sc.deployed = true; sc.pushed = true;
        const ang = Math.atan2(approachDir.y, approachDir.x);
        const rr = ZONE.r * 1.62;
        sc.mal.x = ZONE.x + approachDir.x * rr; sc.mal.y = ZONE.y + approachDir.y * rr;
        sc.mal.a = ang + Math.PI;
        sc.friends.forEach((f, i) => { const a = ang + (i - 1) * 0.42; f.x = ZONE.x + Math.cos(a) * ZONE.r * 1.05; f.y = ZONE.y + Math.sin(a) * ZONE.r * 1.05; f.a = ang; });
        sc.state = 'shielded';
        staticFrame = true;
        setStatus('Shielded: the cooperative drones block its view and keep it outside the zone.');
        deployBtn.disabled = true;
        draw();
        playOverlay.addEventListener('click', () => { staticFrame = false; }, { once: true });
        resetBtn.addEventListener('click', () => { staticFrame = false; });
    } else {
        startScenario();
    }

    return () => { stop?.(); cv.destroy(); };
}
