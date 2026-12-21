// Virtualized Security Home Lab demo: interactive network diagram plus a step-by-step
// "attack and detect" walkthrough in a fake terminal. All output is generic and harmless;
// addresses come from the 192.0.2.0/24 documentation range, names from lab.example.

import { h, svgEl, button, sequencer, liveStatus } from './shared.js';

const HUB = { x: 300, y: 190 };
const NODES = {
    kali: { x: 110, y: 190, name: 'Kali', sub: 'attack box · 192.0.2.10', role: 'Attack box. Runs scans and simulated attacks, aimed only at hosts inside the lab.' },
    dc: { x: 300, y: 72, name: 'DC01', sub: 'Windows Server · AD / DNS', role: 'Domain controller for lab.example: Active Directory and DNS. Every domain sign-in is checked here, so its Security log is where detections come from.' },
    ws: { x: 300, y: 308, name: 'WS01', sub: 'domain-joined workstation', role: 'Domain-joined Windows client that a lab "user" signs in to, like an employee laptop.' },
    meta: { x: 490, y: 190, name: 'Metasploitable2', sub: 'vulnerable target', role: 'Deliberately vulnerable Linux VM used as a practice target. It never touches the internet.' },
    laptop: { x: 640, y: 72, name: 'Remote laptop', sub: 'via Tailscale', role: 'My laptop outside the lab. It reaches the hosts only over Tailscale (an encrypted mesh VPN) for remote SSH. Nothing is port-forwarded.' },
};
const NET_ROLE = 'Isolated host-only virtual network (VMware). No route to my home LAN or the internet, so whatever happens in here stays in here.';

const STEPS = [
    {
        title: 'Discovery scan', pane: 'kali@lab:~', path: ['kali', 'meta'], also: [['kali', 'ws'], ['kali', 'dc']],
        info: 'Kali sweeps the isolated subnet to see which hosts are alive.',
        lines: [['cmd', 'nmap -sn 192.0.2.0/24'], ['out', 'Host 192.0.2.5  is up  (dc01.lab.example)'], ['out', 'Host 192.0.2.20 is up  (ws01.lab.example)'], ['out', 'Host 192.0.2.30 is up  (meta.lab.example)'], ['out', '3 hosts up']],
    },
    {
        title: 'The target responds', pane: 'kali@lab:~', path: ['kali', 'meta'], focus: 'meta',
        info: 'The target answers with service banners. Old software versions are exactly why it is a practice target, and why it stays on the isolated network.',
        lines: [['cmd', 'nmap -sV -p 21,22,80 192.0.2.30'], ['out', 'PORT    STATE  SERVICE'], ['out', '21/tcp  open   ftp    (old version banner)'], ['out', '22/tcp  open   ssh    (old version banner)'], ['out', '80/tcp  open   http   (old version banner)']],
    },
    {
        title: 'Simulated failed sign-ins', pane: 'kali@lab:~  (lab-only simulation)', path: ['kali', 'ws'], focus: 'ws',
        info: 'A harmless lab script sends sign-ins with deliberately wrong passwords, so there is something for the defenders to find.',
        lines: [['cmd', 'logon-sim --target ws01.lab.example --user analyst01 --wrong-passwords 20'], ['out', '[sim] 20 sign-in attempts sent with wrong passwords'], ['out', '[sim] 0 succeeded']],
    },
    {
        title: 'What the DC logs', pane: 'DC01 · Security log', path: ['ws', 'dc'], focus: 'dc',
        info: 'Domain sign-ins are verified by the domain controller, so the failures land in its Security log: event 4625 for each failure, then 4740 when the lockout policy kicks in.',
        lines: [['log', '4625  An account failed to log on   LAB\\analyst01  from 192.0.2.10'], ['log', '4625  An account failed to log on   LAB\\analyst01  from 192.0.2.10'], ['log', '…    (18 more)'], ['log', '4740  A user account was locked out  LAB\\analyst01']],
    },
    {
        title: 'Detection', pane: 'detection rule', path: ['dc', 'dc'], focus: 'dc',
        info: 'Takeaway: the scan was noisy, but the failed sign-ins recorded on the DC are what tripped the detection.',
        lines: [['alert', 'ALERT  20 failed sign-ins in 2 min for LAB\\analyst01 from 192.0.2.10'], ['out', '→ ticket opened · source host isolated · account reviewed and unlocked']],
    },
];

export async function mount(root, { reducedMotion }) {
    const seq = sequencer();
    const svg = svgEl('svg', { viewBox: '0 0 720 380', class: 'lab-svg', role: 'group', 'aria-label': 'Home lab network diagram' });

    // isolated network boundary
    const net = svgEl('g', { class: 'lab-net', tabindex: '0', role: 'button', 'aria-label': 'Isolated network: show role' });
    net.append(svgEl('rect', { x: 24, y: 22, width: 556, height: 336, rx: 22 }));
    const netLabel = svgEl('text', { x: 44, y: 350, class: 'lab-net-label' });
    netLabel.textContent = 'isolated network · lab.example · 192.0.2.0/24';
    net.append(netLabel);
    svg.append(net);

    // links
    const links = {};
    const linkGroup = svgEl('g', {});
    for (const k of ['kali', 'dc', 'ws', 'meta']) {
        const n = NODES[k];
        links[k] = svgEl('line', { x1: n.x, y1: n.y, x2: HUB.x, y2: HUB.y, class: 'lab-link' });
        linkGroup.append(links[k]);
    }
    const ts = svgEl('path', { d: `M${NODES.laptop.x} ${NODES.laptop.y + 22} C 640 160, 470 120, ${NODES.dc.x + 64} ${NODES.dc.y}`, class: 'lab-link lab-link--ts' });
    linkGroup.append(ts);
    const tsLabel = svgEl('text', { x: 560, y: 150, class: 'lab-ts-label' });
    tsLabel.textContent = 'Tailscale (SSH)';
    linkGroup.append(tsLabel);
    svg.append(linkGroup);

    // hub
    const hub = svgEl('g', { class: 'lab-hub' });
    hub.append(svgEl('rect', { x: HUB.x - 34, y: HUB.y - 13, width: 68, height: 26, rx: 13 }));
    const hubT = svgEl('text', { x: HUB.x, y: HUB.y + 4, 'text-anchor': 'middle' });
    hubT.textContent = 'vSwitch';
    hub.append(hubT);
    svg.append(hub);

    // packets layer
    const packets = svgEl('g', {});
    svg.append(packets);

    // nodes
    const nodeEls = {};
    for (const [k, n] of Object.entries(NODES)) {
        const g = svgEl('g', { class: 'lab-node', tabindex: '0', role: 'button', 'aria-label': `${n.name}, ${n.sub}: show role` });
        const w = Math.max(116, n.name.length * 9 + 30, n.sub.length * 6.3 + 22);
        g.append(svgEl('rect', { x: n.x - w / 2, y: n.y - 24, width: w, height: 48, rx: 12 }));
        const t1 = svgEl('text', { x: n.x, y: n.y - 3, 'text-anchor': 'middle', class: 'lab-name' });
        t1.textContent = n.name;
        const t2 = svgEl('text', { x: n.x, y: n.y + 13, 'text-anchor': 'middle', class: 'lab-sub' });
        t2.textContent = n.sub;
        g.append(t1, t2);
        svg.append(g);
        nodeEls[k] = g;
    }

    const infoTitle = h('h3', { class: 'demo-h' }, 'Hover or tap a machine');
    const infoText = h('p', { class: 'lab-info-text' }, 'Each box is a VM in the lab. Pick one to see what it does, or run the walkthrough.');
    const showRole = (title, text) => { infoTitle.textContent = title; infoText.textContent = text; };
    for (const [k, g] of Object.entries(nodeEls)) {
        const n = NODES[k];
        const fn = () => showRole(`${n.name} · ${n.sub}`, n.role);
        g.addEventListener('pointerenter', fn);
        g.addEventListener('focus', fn);
        g.addEventListener('click', fn);
        g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
    }
    const netFn = () => showRole('Isolated network', NET_ROLE);
    net.addEventListener('click', netFn);
    net.addEventListener('focus', netFn);
    net.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); netFn(); } });

    // terminal
    const paneTitle = h('span', { class: 'term-title' }, 'kali@lab:~');
    const term = h('div', { class: 'term-body', role: 'log', 'aria-live': 'polite', tabindex: '0' },
        h('p', { class: 'term-muted' }, 'Press "Walkthrough" to play the story.'));
    const stepLabel = liveStatus('');
    const walkBtn = button('▶ Walkthrough', () => startWalk());
    const nextBtn = button('Next step →', () => goStep(stepIdx + 1), 'demo-btn--ghost');
    nextBtn.disabled = true;

    root.append(h('div', { class: 'demo-lab' },
        h('div', { class: 'lab-top' },
            h('div', { class: 'demo-chart lab-diagram' }, svg),
            h('div', { class: 'demo-panel lab-info' }, infoTitle, infoText)),
        h('div', { class: 'demo-row' }, walkBtn, nextBtn, stepLabel),
        h('div', { class: 'term' }, h('div', { class: 'term-head' }, h('span', { class: 'term-dots', 'aria-hidden': 'true' }), paneTitle), term),
        h('p', { class: 'demo-caption' }, 'Everything runs inside VMware on one machine. The walkthrough uses harmless, generic commands and output, and every address is a reserved documentation address.'),
    ));

    /* ---------- walkthrough ---------- */
    let stepIdx = -1;

    function clearHighlights() {
        Object.values(links).forEach(l => l.classList.remove('is-hot'));
        Object.values(nodeEls).forEach(n => n.classList.remove('is-hot'));
        packets.replaceChildren();
    }

    function sendPacket(from, to) {
        if (reducedMotion || from === to) return;
        const pts = [NODES[from], HUB, NODES[to]];
        for (let i = 0; i < 3; i++) {
            const dot = svgEl('circle', { r: 4.5, class: 'lab-packet' });
            packets.append(dot);
            const anim = dot.animate(
                [{ transform: `translate(${pts[0].x}px,${pts[0].y}px)` }, { transform: `translate(${pts[1].x}px,${pts[1].y}px)` }, { transform: `translate(${pts[2].x}px,${pts[2].y}px)` }],
                { duration: 1100, delay: i * 260, iterations: 2, easing: 'linear' });
            anim.onfinish = () => dot.remove();
        }
    }

    async function typeLine(kind, text, my) {
        const p = h('p', { class: `term-${kind}` });
        term.append(p);
        if (kind === 'cmd') {
            p.append(h('span', { class: 'term-prompt' }, '$ '));
            const span = h('span', {});
            p.append(span);
            if (reducedMotion) span.textContent = text;
            else for (let i = 1; i <= text.length; i++) { span.textContent = text.slice(0, i); await seq.sleep(18); if (my !== seq.gen) return; }
            await seq.sleep(reducedMotion ? 0 : 280);
        } else {
            p.textContent = text;
            await seq.sleep(reducedMotion ? 0 : 160);
        }
        term.scrollTop = term.scrollHeight;
    }

    async function goStep(i) {
        if (i >= STEPS.length) return;
        seq.cancel();
        const my = seq.gen;
        stepIdx = i;
        const s = STEPS[i];
        clearHighlights();
        const [a, b] = s.path;
        [a, b, ...(s.also || []).flat()].forEach(k => { nodeEls[k].classList.add('is-hot'); if (links[k]) links[k].classList.add('is-hot'); });
        sendPacket(a, b);
        (s.also || []).forEach(([x, y]) => sendPacket(x, y));
        showRole(`Step ${i + 1}: ${s.title}`, s.info);
        stepLabel.textContent = `Step ${i + 1} of ${STEPS.length} · ${s.title}`;
        paneTitle.textContent = s.pane;
        term.replaceChildren();
        nextBtn.disabled = true;
        for (const [kind, text] of s.lines) {
            await typeLine(kind, text, my);
            if (my !== seq.gen) return;
        }
        if (i < STEPS.length - 1) nextBtn.disabled = false;
        else { walkBtn.textContent = '↻ Restart walkthrough'; }
    }

    function startWalk() {
        walkBtn.textContent = '▶ Walkthrough';
        goStep(0);
    }

    return () => { seq.cancel(); packets.replaceChildren(); };
}
