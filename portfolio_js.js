// Site behaviour that does not need 3D: mobile sidebar, active nav pill,
// project-card links, reveal-on-scroll, and the decision whether to load the
// Three.js scene (scene.js) at all.
(() => {
    'use strict';

    const root = document.documentElement;
    root.classList.add('js');

    const $ = (sel, ctx = document) => ctx.querySelector(sel);
    const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

    /* ---------------- Mobile sidebar ---------------- */
    const sidebar = $('#sidebar');
    const overlay = $('#sidebarOverlay');
    const menuBtn = $('.menu-button');
    const closeBtn = $('.close-btn');

    function showSidebar() {
        sidebar.classList.add('active');
        overlay.classList.add('active');
        sidebar.removeAttribute('inert');
        menuBtn.setAttribute('aria-expanded', 'true');
        document.body.style.overflow = 'hidden'; // prevent scrolling while open
        closeBtn.focus();
    }

    function hideSidebar({ restoreFocus = true } = {}) {
        if (!sidebar.classList.contains('active')) return;
        sidebar.classList.remove('active');
        overlay.classList.remove('active');
        sidebar.setAttribute('inert', '');
        menuBtn.setAttribute('aria-expanded', 'false');
        document.body.style.overflow = '';
        if (restoreFocus) menuBtn.focus();
    }

    menuBtn.addEventListener('click', showSidebar);
    closeBtn.addEventListener('click', () => hideSidebar());
    overlay.addEventListener('click', () => hideSidebar());
    $$('a', sidebar).forEach(a => a.addEventListener('click', () => hideSidebar({ restoreFocus: false })));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hideSidebar(); });

    /* ---------------- Active nav pill ---------------- */
    const navList = $('.nav-pill ul');
    const indicator = $('.nav-indicator');
    const navLinks = $$('[data-nav]');
    let activeId = null;

    function placeIndicator() {
        const link = activeId && $(`.nav-pill a[data-nav="${activeId}"]`);
        if (!link) { indicator.classList.remove('is-on'); return; }
        // ul sits 5px inside the pill (its padding), same as the indicator's top/bottom.
        indicator.style.width = `${link.offsetWidth}px`;
        indicator.style.transform = `translateX(${link.offsetLeft + navList.offsetLeft}px)`;
        indicator.classList.add('is-on');
    }

    function setActive(id) {
        if (id === activeId) return;
        activeId = id;
        navLinks.forEach(a => {
            const on = a.dataset.nav === id;
            a.classList.toggle('is-active', on);
            if (on) a.setAttribute('aria-current', 'location');
            else a.removeAttribute('aria-current');
        });
        placeIndicator();
    }

    // A section is "active" when it crosses a thin band ~45% down the viewport.
    const navObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) setActive(entry.target.id === 'home' ? null : entry.target.id);
        });
    }, { rootMargin: '-45% 0px -54% 0px' });
    ['home', 'about', 'projects', 'research', 'contact'].forEach(id => {
        const el = document.getElementById(id);
        if (el) navObserver.observe(el);
    });
    window.addEventListener('resize', placeIndicator);
    if (document.fonts) document.fonts.ready.then(placeIndicator);

    /* ---------------- Demo modals ---------------- */
    // Cards with data-demo open the shared <dialog>. The card flips over and its back face
    // grows into the modal (FLIP); closing plays it in reverse. Each demo is an ES module in
    // /demos/ loaded on first open. data-link becomes the modal's GitHub button ("#" = hidden).
    const DEMOS = ['anomaly', 'siem', 'homelab', 'quantum-chess', 'mcp-trust', 'drones'];
    const modal = $('#demo-modal');
    const shell = $('.demo-shell', modal);
    const demoBody = $('#demo-body');
    const demoTitle = $('#demo-title');
    const demoTag = $('.demo-tag-text', modal);
    const ghLink = $('.demo-gh', modal);
    const demoClose = $('.demo-close', modal);
    const backdrop = document.createElement('div');
    backdrop.className = 'demo-modal-backdrop';
    modal.prepend(backdrop);

    const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const DEFAULT_TAG = 'Simulated demo · sample data';
    let active = null;        // { card, cleanup }
    let animating = false;

    function loadDemoCSS() {
        if ($('#demos-css')) return;
        const link = document.createElement('link');
        link.id = 'demos-css'; link.rel = 'stylesheet'; link.href = 'demos/demos.css';
        document.head.append(link);
    }

    function makeProxy(card, rect) {
        const proxy = document.createElement('div');
        proxy.className = 'flip-proxy';
        Object.assign(proxy.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
        const inner = document.createElement('div');
        inner.className = 'flip-inner';
        const front = document.createElement('div');
        front.className = 'flip-face flip-front';
        const clone = card.cloneNode(true);
        clone.removeAttribute('id');
        clone.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
        clone.setAttribute('aria-hidden', 'true');
        clone.setAttribute('inert', '');
        clone.style.visibility = 'visible';
        front.append(clone);
        const back = document.createElement('div');
        back.className = 'flip-face flip-back';
        inner.append(front, back);
        proxy.append(inner);
        return { proxy, inner };
    }

    // 600 ms budget: flip 260 ms, grow 300 ms starting at 200 ms, shell fade 90 ms.
    async function animateOpen(card) {
        backdrop.animate([{ opacity: 0 }, { opacity: 1 }], { duration: reduceMotion() ? 180 : 450, fill: 'both' });
        if (reduceMotion()) {
            await shell.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, fill: 'both' }).finished;
            return;
        }
        const from = card.getBoundingClientRect();
        const to = shell.getBoundingClientRect();
        const { proxy, inner } = makeProxy(card, from);
        shell.style.visibility = 'hidden';
        modal.append(proxy);
        card.style.visibility = 'hidden';
        const grow = `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`;
        inner.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(180deg)' }], { duration: 260, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
        await proxy.animate([{ transform: 'none' }, { transform: grow }], { duration: 300, delay: 200, easing: 'cubic-bezier(.2,.75,.25,1)', fill: 'forwards' }).finished;
        shell.style.visibility = '';
        shell.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 90 });
        proxy.remove();
    }

    async function animateClose(card) {
        backdrop.animate([{ opacity: 1 }, { opacity: 0 }], { duration: reduceMotion() ? 160 : 520, fill: 'both' });
        if (reduceMotion()) {
            await shell.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'both' }).finished;
            return;
        }
        card.style.visibility = 'hidden';
        const from = card.getBoundingClientRect();
        const to = shell.getBoundingClientRect();
        const { proxy, inner } = makeProxy(card, from);
        inner.style.transform = 'rotateY(180deg)';
        shell.style.visibility = 'hidden';
        modal.append(proxy);
        const grown = `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})`;
        proxy.animate([{ transform: grown }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
        await inner.animate([{ transform: 'rotateY(180deg)' }, { transform: 'rotateY(0deg)' }], { duration: 260, delay: 240, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).finished;
        proxy.remove();
    }

    async function openDemo(card) {
        const name = card.dataset.demo;
        if (animating || modal.open || !DEMOS.includes(name)) return;
        animating = true;
        loadDemoCSS();
        active = { card, cleanup: null };

        demoTitle.textContent = card.querySelector('h3')?.textContent.trim() || 'Demo';
        demoTag.textContent = DEFAULT_TAG;
        const link = card.dataset.link;
        ghLink.hidden = !link || link === '#';
        if (!ghLink.hidden) ghLink.href = link;
        demoBody.replaceChildren(Object.assign(document.createElement('p'), { className: 'demo-loading', textContent: 'Loading demo…' }));

        scene?.setEnabled(false);              // pause the 3D while the modal covers it
        root.classList.add('modal-open');
        modal.showModal();
        demoTitle.focus();
        try { await animateOpen(card); } finally { animating = false; }

        try {
            const mod = await import(`./demos/${name}.js`);
            if (active?.card !== card || !modal.open) return;
            if (mod.meta?.tag) demoTag.textContent = mod.meta.tag;
            demoBody.replaceChildren();
            active.cleanup = await mod.mount(demoBody, { reducedMotion: reduceMotion() });
        } catch (err) {
            console.warn('[portfolio] demo failed to load:', err);
            demoBody.replaceChildren(Object.assign(document.createElement('p'), {
                className: 'demo-error',
                textContent: 'This demo could not load. If you opened the page as a file, serve the folder (python -m http.server) and try again.',
            }));
        }
    }

    async function closeDemo() {
        if (animating || !modal.open || !active) return;
        animating = true;
        const { card, cleanup } = active;
        try { cleanup?.(); } catch (e) { console.warn(e); }
        active = null;
        try { await animateClose(card); } finally {
            modal.close();
            demoBody.replaceChildren();
            shell.style.visibility = '';
            shell.getAnimations().forEach(a => a.cancel());
            backdrop.getAnimations().forEach(a => a.cancel());
            card.style.visibility = '';
            root.classList.remove('modal-open');
            card.focus();
            animating = false;
            sync3D();
        }
    }

    demoClose.addEventListener('click', closeDemo);
    backdrop.addEventListener('click', closeDemo);
    modal.addEventListener('cancel', e => { e.preventDefault(); closeDemo(); });   // Esc
    // Safety net: if the browser force-closes the dialog (e.g. Esc pressed twice), still clean up.
    modal.addEventListener('close', () => {
        if (!active) return;
        const { card, cleanup } = active;
        active = null;
        try { cleanup?.(); } catch { /* ignore */ }
        demoBody.replaceChildren();
        modal.querySelectorAll('.flip-proxy').forEach(n => n.remove());
        shell.style.visibility = '';
        card.style.visibility = '';
        root.classList.remove('modal-open');
        animating = false;
        card.focus();
        sync3D();
    });
    modal.addEventListener('keydown', e => {
        if (e.key !== 'Tab') return;                // focus trap
        const items = $$('a[href]:not([hidden]), button:not([disabled]), [tabindex]:not([tabindex="-1"]), input, select, textarea', shell)
            .filter(el => el.offsetParent !== null || el === document.activeElement);
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || !shell.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    $$('[data-demo]').forEach(card => {
        card.setAttribute('role', 'button');
        card.setAttribute('aria-haspopup', 'dialog');
        card.addEventListener('click', () => openDemo(card));
        card.addEventListener('keydown', e => {
            if (e.target !== card) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDemo(card); }
        });
    });

    /* ---------------- Publications: Cite button ---------------- */
    $$('.pub').forEach(pub => {
        const tpl = $('.pub-bibtex', pub);
        const bib = tpl?.innerHTML.trim();
        if (!bib) return;
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'pub-cite'; btn.textContent = 'Cite';
        btn.setAttribute('aria-expanded', 'false');
        const panel = document.createElement('div');
        panel.className = 'pub-bib'; panel.hidden = true;
        const pre = document.createElement('pre');
        pre.textContent = tpl.content.textContent.trim() || bib;
        const copy = document.createElement('button');
        copy.type = 'button'; copy.className = 'pub-link pub-copy'; copy.textContent = 'Copy';
        copy.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(pre.textContent); copy.textContent = 'Copied ✓'; }
            catch { copy.textContent = 'Select & copy'; }
            setTimeout(() => { copy.textContent = 'Copy'; }, 1600);
        });
        panel.append(pre, copy);
        btn.addEventListener('click', () => {
            panel.hidden = !panel.hidden;
            btn.setAttribute('aria-expanded', String(!panel.hidden));
        });
        tpl.after(btn);
        pub.append(panel);
    });

    /* ---------------- Reveal on scroll ---------------- */
    const revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('is-in');
                revealObserver.unobserve(entry.target);
            }
        });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    $$('.reveal').forEach(el => revealObserver.observe(el));

    /* ---------------- 3D gating ---------------- */
    // 3D only when: wider than 768px, no reduced-motion preference, and WebGL2
    // works (Three.js r170 needs WebGL2). Otherwise the page stays static.
    const mqWide = window.matchMedia('(min-width: 769px)');
    const mqMotionOK = window.matchMedia('(prefers-reduced-motion: no-preference)');

    let webgl2 = null;
    function hasWebGL2() {
        if (webgl2 === null) {
            try {
                const gl = document.createElement('canvas').getContext('webgl2');
                webgl2 = !!gl;
                gl?.getExtension('WEBGL_lose_context')?.loseContext();
            } catch { webgl2 = false; }
        }
        return webgl2;
    }

    let scene = null;      // controller returned by scene.js
    let loading = false;
    let failed = false;

    const want3D = () => !failed && mqWide.matches && mqMotionOK.matches && hasWebGL2();

    function sync3D() {
        if (!want3D()) {
            root.classList.remove('has-3d');
            scene?.setEnabled(false);
            return;
        }
        root.classList.add('has-3d');
        if (scene) { scene.setEnabled(true); return; }
        if (loading) return;
        loading = true;
        import('./scene.js')
            .then(mod => mod.initScene())
            .then(ctrl => {
                scene = ctrl;
                scene.setEnabled(want3D());
                if (!want3D()) root.classList.remove('has-3d');
            })
            .catch(err => {
                console.warn('[portfolio] 3D scene disabled, using static fallback:', err);
                failed = true;
                root.classList.remove('has-3d');
            })
            .finally(() => { loading = false; });
    }

    mqWide.addEventListener('change', sync3D);
    mqMotionOK.addEventListener('change', sync3D);
    sync3D();
})();
