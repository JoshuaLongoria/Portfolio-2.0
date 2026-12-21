// Helpers shared by every demo module. Each demo exports:
//   export const meta = { tag?: string }               // optional: replaces the "Simulated demo" tag
//   export async function mount(root, { reducedMotion }) -> cleanup()
// mount() renders into `root` (the modal body); cleanup() must stop every timer/animation.

export const C = {
    bg: '#0f0f0f', panel: '#161616', panel2: '#1c1c1c', line: '#2a2a2a', grid: '#232323',
    text: '#f2f2f2', muted: '#a8a8a8', dim: '#6e6e6e',
    red: '#ff4d4d',          // red text/lines on dark (AA on #0f0f0f)
    scarlet: '#cc0000',      // fills
    white: '#ffffff',
};
export const MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';

export const rnd = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
export const pick = arr => arr[Math.floor(Math.random() * arr.length)];
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = t => t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;

// Fake addresses only: RFC 5737 documentation ranges.
const DOC_NETS = ['203.0.113', '198.51.100', '192.0.2'];
export const fakeIP = (net = pick(DOC_NETS)) => `${net}.${rnd(2, 254)}`;

// Tiny element builder: h('button', { class: 'x', onclick: fn }, 'label', child, ...)
export function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (v === false || v == null) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat().filter(k => k != null && k !== false));
    return el;
}

export function svgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
}

// HiDPI canvas that tracks its CSS size. state.w / state.h are CSS pixels.
export function fitCanvas(canvas, onResize) {
    const ctx = canvas.getContext('2d');
    const state = { ctx, w: 0, h: 0 };
    const ro = new ResizeObserver(() => {
        const r = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.round(r.width * dpr));
        canvas.height = Math.max(1, Math.round(r.height * dpr));
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        state.w = r.width;
        state.h = r.height;
        onResize?.(state);
    });
    ro.observe(canvas);
    state.destroy = () => ro.disconnect();
    return state;
}

// requestAnimationFrame loop; returns stop().
export function ticker(fn) {
    let raf = 0, last = performance.now(), on = true;
    const frame = now => {
        if (!on) return;
        raf = requestAnimationFrame(frame);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        fn(dt, now / 1000);
    };
    raf = requestAnimationFrame(frame);
    return () => { on = false; cancelAnimationFrame(raf); };
}

// Cancellable sleeps for scripted sequences. After cancel(), pending sleeps never resolve,
// so an async sequence simply stops where it was.
export function sequencer() {
    let gen = 0;
    const timers = new Set();
    return {
        cancel() { gen++; timers.forEach(clearTimeout); timers.clear(); },
        sleep(ms) {
            const my = gen;
            return new Promise(res => {
                const t = setTimeout(() => { timers.delete(t); if (my === gen) res(); }, ms);
                timers.add(t);
            });
        },
        get gen() { return gen; },
    };
}

export function button(label, onclick, variant = '') {
    return h('button', { type: 'button', class: `demo-btn ${variant}`.trim(), onclick }, label);
}

export function copyButton(getText) {
    const b = button('Copy', async () => {
        try {
            await navigator.clipboard.writeText(getText());
            b.textContent = 'Copied ✓';
        } catch {
            b.textContent = 'Select & copy';
        }
        setTimeout(() => { b.textContent = 'Copy'; }, 1600);
    }, 'demo-btn--ghost demo-btn--sm');
    return b;
}

// Polite live region for status messages.
export function liveStatus(text = '') {
    return h('p', { class: 'demo-status', role: 'status', 'aria-live': 'polite' }, text);
}
