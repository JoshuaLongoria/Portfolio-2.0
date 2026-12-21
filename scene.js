// 3D scene: one fixed, transparent canvas that draws three "views", each clipped
// (scissored) to the rectangle of a DOM element:
//   hero    -> #hero-visual    avatar typing at a desk with two monitors + props
//   about   -> #about-stage    avatar on a platform, scroll-driven hologram scan
//   contact -> #contact-visual avatar waving (or crossed arms / idle), head follows the pointer
// Because each view follows its element, the 3D scrolls with the page while section
// backgrounds stay plain CSS. Rendering stops when no view element is on screen.
//
// Loaded only by portfolio_js.js, and only when 3D is allowed.

import * as THREE from 'three';
import { createAvatar } from './avatar.js';
import { dotMap } from './demos/worldmap.js';

const HOLO = new THREE.Vector3(1.0, 0.16, 0.16);       // output-space (sRGB) red
const HOLO_DEEP = new THREE.Vector3(0.13, 0.0, 0.0);
// Additive colour that leaves the (transparent) canvas alpha almost untouched,
// so glows don't paint opaque black over the page behind the canvas.
const ADDITIVE = {
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
};
const clamp01 = v => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => { const x = clamp01((v - a) / (b - a)); return x * x * (3 - 2 * x); };

export async function initScene() {
    const canvas = document.getElementById('scene');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    // Only the hero's key light casts shadows (avatar onto chair, desk and floor);
    // About and Contact keep their soft blob shadows.
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const [heroAvatar, aboutAvatar, contactAvatar] = await Promise.all([
        createAvatar('type'), createAvatar('stand'), createAvatar('cross'),
    ]);

    const pointer = { x: innerWidth / 2, y: innerHeight / 2 };
    window.addEventListener('pointermove', e => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });

    const views = [
        heroView(heroAvatar, document.getElementById('hero-visual'), pointer),
        aboutView(aboutAvatar, document.getElementById('about-stage'), document.getElementById('about')),
        contactView(contactAvatar, document.getElementById('contact-visual'), pointer),
    ].filter(v => v.el);

    /* ---------- render loop: only while a view is on screen ---------- */
    let enabled = true, running = false, raf = 0, last = 0, time = 0;
    const onScreen = new Set();

    const io = new IntersectionObserver(entries => {
        for (const e of entries) {
            if (e.isIntersecting && !onScreen.has(e.target)) views.find(v => v.el === e.target)?.onEnter?.();
            e.isIntersecting ? onScreen.add(e.target) : onScreen.delete(e.target);
        }
        updateRunning();
    }, { rootMargin: '80px 0px' });
    views.forEach(v => io.observe(v.el));
    document.addEventListener('visibilitychange', updateRunning);

    function clearCanvas() {
        renderer.setScissorTest(false);
        renderer.clear();
    }

    function updateRunning() {
        const should = enabled && !document.hidden && onScreen.size > 0;
        if (should && !running) {
            running = true;
            last = performance.now();
            raf = requestAnimationFrame(frame);
        } else if (!should && running) {
            running = false;
            cancelAnimationFrame(raf);
            clearCanvas();
        }
    }

    function frame(now) {
        if (!running) return;
        raf = requestAnimationFrame(frame);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        time += dt;

        const W = canvas.clientWidth, H = canvas.clientHeight;
        const size = renderer.getSize(new THREE.Vector2());
        if (size.x !== W || size.y !== H) renderer.setSize(W, H, false);

        clearCanvas();
        renderer.setScissorTest(true);
        for (const v of views) {
            if (!onScreen.has(v.el)) continue;
            const r = v.el.getBoundingClientRect();
            if (r.bottom <= 0 || r.top >= H || r.width < 2 || r.height < 2) continue;
            v.camera.aspect = r.width / r.height;
            v.update(dt, time, r);
            v.camera.updateProjectionMatrix();
            const y = H - r.bottom;
            renderer.setViewport(r.left, y, r.width, r.height);
            renderer.setScissor(r.left, y, r.width, r.height);
            renderer.render(v.scene, v.camera);
            v.after?.(r);
        }
    }

    updateRunning();

    return {
        setEnabled(on) {
            enabled = on;
            updateRunning();
        },
    };
}

/* ================================================================== */
/* Shared helpers                                                       */
/* ================================================================== */

function std(color, extra = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0, flatShading: true, ...extra });
}
function box(w, h, d, m) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); }

// Soft radial texture (used for contact shadows and glows).
function radialTexture(stops) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    stops.forEach(([o, col]) => g.addColorStop(o, col));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function shadowBlob(w, d, opacity = 0.28) {
    const m = new THREE.MeshBasicMaterial({
        map: radialTexture([[0, 'rgba(0,0,0,1)'], [0.55, 'rgba(0,0,0,.45)'], [1, 'rgba(0,0,0,0)']]),
        transparent: true, opacity, depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), m);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.002;
    return mesh;
}

// Distance at which a sphere of radius r fits the camera's narrower FOV.
function fitDistance(camera, r) {
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
    return r / Math.sin(Math.min(vFov, hFov) / 2);
}

function pointerLook(pointer, rect) {
    return {
        x: Math.max(-1, Math.min(1, (pointer.x - (rect.left + rect.width / 2)) / (rect.width * 0.9))),
        y: Math.max(-1, Math.min(1, (pointer.y - (rect.top + rect.height * 0.3)) / (rect.height * 0.9))),
    };
}

/* ================================================================== */
/* Hero: desk scene                                                     */
/* ================================================================== */

function heroView(avatar, el, pointer) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xd9d4ce, 1.9));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-2.5, 4, 1.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -1.8, right: 1.8, top: 1.8, bottom: -1.8, near: 0.5, far: 9 });
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
    scene.add(sun, sun.target);
    const fill = new THREE.DirectionalLight(0xffe9e9, 0.6);
    fill.position.set(3, 2, -2);
    scene.add(fill);

    const content = new THREE.Group();
    scene.add(content);

    const dash = new Screen(512, 312, drawDashboard());
    const term = new Screen(512, 312, drawTerminal());
    const desk = buildDesk(dash.texture, term.texture);
    content.add(desk);

    // Avatar: seated on the chair, or (a model without a sitting clip) standing beside the
    // desk as if he just got up, with the chair pushed back.
    if (avatar.seated) {
        // Line the typing hands up with the keyboard (surface y 0.745, centre z 0.53):
        // lift the avatar and the chair seat together, and roll both towards the desk.
        avatar.update(0.016, 0);
        const hands = avatar.handsCenter?.();
        if (hands) {
            const lift = THREE.MathUtils.clamp(0.75 - hands.y, 0, 0.3);
            const fwd = THREE.MathUtils.clamp(0.5 - hands.z, 0, 0.35);
            avatar.object.position.set(0, lift, fwd);
            desk.setChair(lift, fwd);
        }
    } else {
        avatar.object.position.set(0.56, 0, -0.12);
        avatar.object.rotation.y = 2.2;   // turned towards the viewer
        desk.setChair(0, -0.18, 0.55);
    }
    content.add(avatar.object);

    const floor = shadowBlob(2.9, 2.7, 0.16);
    floor.position.set(-0.1, 0.002, 0.2);
    content.add(floor);
    const sphere = new THREE.Box3().setFromObject(content).getBoundingSphere(new THREE.Sphere());

    // Real shadows: everything casts and receives, plus an invisible floor that only shows shadow.
    content.traverse(o => { if (o.isMesh && !o.material.transparent) o.castShadow = o.receiveShadow = true; });
    const shadowFloor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.ShadowMaterial({ opacity: 0.12 }));
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.set(-0.1, 0.001, 0.2);
    shadowFloor.receiveShadow = true;
    content.add(shadowFloor);
    sun.target.position.copy(sphere.center);

    const target = sphere.center.clone().add(new THREE.Vector3(0, -0.05, 0));
    const baseDir = new THREE.Vector3(0.4, 0.85, -1.15).normalize();   // behind the chair: main desk faces the camera, return on the right
    const cam = { yaw: 0, pitch: 0 };

    return {
        el, scene, camera,
        update(dt, t, rect) {
            dash.tick(dt, t);
            term.tick(dt, t);
            avatar.update(dt, t);

            // Scroll progress through the hero (0 at top, 1 when it has scrolled away)
            const p = clamp01(-rect.top / (rect.height + 200));
            const look = pointerLook(pointer, rect);
            const yawTarget = -p * 0.55 + look.x * 0.06;
            const pitchTarget = look.y * 0.03 + p * 0.08;
            cam.yaw += (yawTarget - cam.yaw) * Math.min(1, dt * 4);
            cam.pitch += (pitchTarget - cam.pitch) * Math.min(1, dt * 4);

            const dir = baseDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), cam.yaw);
            dir.y += cam.pitch;
            dir.normalize();
            const dist = fitDistance(camera, sphere.radius) * 0.8 * (1 - p * 0.1);
            camera.position.copy(target).addScaledVector(dir, dist);
            camera.lookAt(target);
        },
    };
}

function buildDesk(dashTex, termTex) {
    const g = new THREE.Group();
    const dark = std(0x1c1c1c), metal = std(0x3a3a3a, { roughness: 0.5 });

    // L-shaped desk, surface at y = 0.72. The avatar sits at the inside corner (origin, facing +Z).
    //   main section: in front of the avatar (monitors), x -1.15..0.95, z 0.41..1.19
    //   return:       on the avatar's right (screen right), x -1.15..-0.5, z -0.8..0.41
    const topMat = std(0xd8d2ca);
    const main = box(2.1, 0.04, 0.78, topMat);
    main.position.set(-0.1, 0.7, 0.8);
    const ret = box(0.65, 0.04, 1.21, topMat);
    ret.position.set(-0.825, 0.7, -0.195);
    g.add(main, ret);
    for (const [x, z] of [[-1.12, 1.16], [0.92, 1.16], [0.92, 0.44], [-1.12, -0.77], [-0.53, -0.77]]) {
        const leg = box(0.045, 0.68, 0.045, metal);
        leg.position.set(x, 0.34, z);
        g.add(leg);
    }

    // Keyboard + mouse on a scarlet pad
    const kb = box(0.46, 0.022, 0.15, dark);
    kb.position.set(0, 0.731, 0.53);
    g.add(kb);
    const keys = box(0.43, 0.008, 0.12, std(0x3b3b3b));
    keys.position.set(0, 0.745, 0.53);
    g.add(keys);
    const pad = box(0.24, 0.004, 0.2, std(0xcc0000));
    pad.position.set(0.38, 0.722, 0.55);
    g.add(pad);
    const mouse = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.035, 2, 6), dark);
    mouse.rotation.x = Math.PI / 2;
    mouse.scale.set(1, 1, 0.55);
    mouse.position.set(0.38, 0.737, 0.55);
    g.add(mouse);

    // Two monitors facing the chair (-Z), angled inward
    g.add(monitor(dashTex, -0.37, Math.PI - 0.32));
    g.add(monitor(termTex, 0.37, Math.PI + 0.12));

    // Props on the return: Raspberry Pi, chess knight, plant
    const pi = raspberryPi();
    pi.position.set(-0.78, 0.72, 0.08);
    pi.rotation.y = 2.0;
    g.add(pi);

    const knight = chessKnight(0xf3f3f3);
    knight.position.set(-0.72, 0.72, -0.38);
    knight.rotation.y = -0.6;
    g.add(knight);

    const plant = pottedPlant();
    plant.position.set(-0.95, 0.72, -0.64);
    g.add(plant);

    const mug = new THREE.Group();
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.036, 0.09, 10), std(0xcc0000));
    cup.position.y = 0.045;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.007, 5, 10), std(0xcc0000));
    handle.position.set(0.045, 0.048, 0);
    mug.add(cup, handle);
    mug.position.set(0.72, 0.72, 0.78);
    mug.rotation.y = 2.4;
    g.add(mug);

    // Chair. setChair(lift, dz, rotY) raises the seat (gas lift), rolls it along z and swivels it.
    const chair = new THREE.Group();
    const top = new THREE.Group();
    const seat = box(0.46, 0.07, 0.44, dark);
    seat.position.set(0, 0.4, -0.02);
    const back = box(0.44, 0.5, 0.06, dark);
    back.position.set(0, 0.74, -0.26);
    back.rotation.x = -0.08;
    top.add(seat, back);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.3, 8), metal);
    pole.position.set(0, 0.22, -0.02);
    chair.add(top, pole);
    g.setChair = (lift = 0, dz = 0, rotY = 0) => {
        top.position.y = lift;
        pole.scale.y = (0.3 + lift) / 0.3;
        pole.position.y = 0.22 + lift / 2;
        chair.position.z = dz;
        top.rotation.y = rotY;
    };
    for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const arm = box(0.3, 0.03, 0.04, metal);
        arm.position.set(Math.cos(a) * 0.15, 0.07, -0.02 + Math.sin(a) * 0.15);
        arm.rotation.y = -a;
        const wheel = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 4), dark);
        wheel.position.set(Math.cos(a) * 0.29, 0.025, -0.02 + Math.sin(a) * 0.29);
        chair.add(arm, wheel);
    }
    g.add(chair);

    return g;
}

function monitor(tex, x, rotY) {
    const m = new THREE.Group();
    const bezel = box(0.66, 0.4, 0.03, std(0x141414));
    const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.62, 0.36),
        new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }),
    );
    screen.position.z = 0.0155;
    const neck = box(0.045, 0.22, 0.04, std(0x2a2a2a));
    neck.position.set(0, -0.29, -0.03);
    const base = box(0.22, 0.014, 0.16, std(0x2a2a2a));
    base.position.set(0, -0.393, -0.03);
    m.add(bezel, screen, neck, base);
    m.position.set(x, 1.12, 1.0);
    m.rotation.y = rotY;
    return m;
}

function raspberryPi() {
    const g = new THREE.Group();
    const board = box(0.13, 0.012, 0.085, std(0x1f7a3a));
    board.position.y = 0.006;
    g.add(board);
    const soc = box(0.03, 0.008, 0.03, std(0x151515));
    soc.position.set(-0.01, 0.016, 0);
    const silver = std(0xbdbdbd, { metalness: 0.3, roughness: 0.4 });
    const usbA = box(0.035, 0.032, 0.028, silver);
    usbA.position.set(0.05, 0.028, 0.022);
    const usbB = usbA.clone();
    usbB.position.z = -0.012;
    const eth = box(0.035, 0.03, 0.03, silver);
    eth.position.set(0.05, 0.027, -0.03);
    usbA.position.z = 0.028;
    usbB.position.z = -0.002;
    const gpio = box(0.1, 0.01, 0.01, std(0x111111));
    gpio.position.set(-0.01, 0.017, -0.035);
    const led = box(0.008, 0.006, 0.008, new THREE.MeshBasicMaterial({ color: 0xff3030 }));
    led.position.set(-0.055, 0.015, 0.03);
    g.add(soc, usbA, usbB, eth, gpio, led);
    g.scale.setScalar(1.5);
    return g;
}

function lathe(points, color, seg = 12) {
    return new THREE.Mesh(
        new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), seg),
        std(color, { roughness: 0.4 }),
    );
}

// Generic knight: lathe pedestal + extruded horse-head silhouette.
function chessKnight(color) {
    const g = new THREE.Group();
    const m = std(color, { roughness: 0.4 });
    g.add(lathe([[0, 0], [0.046, 0], [0.046, 0.014], [0.036, 0.022], [0.032, 0.036], [0, 0.038]], color));
    const shape = new THREE.Shape();
    [[-0.03, 0], [0.034, 0], [0.028, 0.04], [0.05, 0.07], [0.056, 0.09], [0.03, 0.106],
     [0.02, 0.126], [0.008, 0.142], [-0.012, 0.122], [-0.036, 0.09], [-0.04, 0.04]]
        .forEach(([x, y], i) => (i ? shape.lineTo(x, y) : shape.moveTo(x, y)));
    const head = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
        depth: 0.03, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 1,
    }), m);
    head.position.set(0, 0.034, -0.015);
    g.add(head);
    g.scale.setScalar(1.3);
    return g;
}

function pottedPlant() {
    const g = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.045, 0.1, 8), std(0x1a1a1a));
    pot.position.y = 0.05;
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.01, 8), std(0x3b2a20));
    soil.position.y = 0.097;
    g.add(pot, soil);
    const leafMat = std(0x2f7d4a);
    for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.17 + (i % 3) * 0.03, 4), leafMat);
        leaf.position.set(Math.cos(a) * 0.025, 0.17, Math.sin(a) * 0.025);
        leaf.rotation.set(Math.sin(a) * 0.45, 0, -Math.cos(a) * 0.45);
        g.add(leaf);
    }
    return g;
}

/* ---------- monitor screens (2D canvas textures, ~8 fps) ---------- */

class Screen {
    constructor(w, h, draw) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = w;
        this.canvas.height = h;
        this.ctx = this.canvas.getContext('2d');
        this.texture = new THREE.CanvasTexture(this.canvas);
        this.texture.colorSpace = THREE.SRGBColorSpace;
        this.texture.anisotropy = 4;
        this.draw = draw;
        this.acc = Infinity;
    }
    tick(dt, t) {
        this.acc += dt;
        if (this.acc < 1 / 8) return;
        this.acc = 0;
        this.draw(this.ctx, t, this.canvas.width, this.canvas.height);
        this.texture.needsUpdate = true;
    }
}

const MONO = '"JetBrains Mono", ui-monospace, Consolas, monospace';
const rnd = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

function drawDashboard() {
    const MAP = { x: 12, y: 38, w: 330, h: 172 };
    const HOME = { u: 0.215, v: 0.37 };          // roughly West Texas
    const { canvas: mapLayer, dots: landDots } = dotMap(MAP.w, MAP.h);

    const alerts = [];
    let lastSpawn = -1;
    const bars = Array.from({ length: 30 }, () => 0.25 + Math.random() * 0.4);
    let lastBar = 0, events = 2400, alertCount = 17, high = 3;

    return (ctx, t, W, H) => {
        ctx.fillStyle = '#0c0c0c';
        ctx.fillRect(0, 0, W, H);

        // Header
        ctx.fillStyle = '#171717';
        ctx.fillRect(0, 0, W, 28);
        ctx.font = `600 13px ${MONO}`;
        ctx.fillStyle = '#f2f2f2';
        ctx.fillText('SIEM // THREAT MAP', 12, 19);
        ctx.fillStyle = (t % 1) < 0.55 ? '#ff3b3b' : '#5a1212';
        ctx.beginPath(); ctx.arc(W - 118, 14, 4, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#bdbdbd';
        ctx.font = `12px ${MONO}`;
        ctx.fillText('LIVE ' + new Date().toTimeString().slice(0, 8), W - 108, 19);

        // Map
        ctx.drawImage(mapLayer, MAP.x, MAP.y);
        const toXY = (u, v) => [MAP.x + u * MAP.w, MAP.y + v * MAP.h];
        if (t - lastSpawn > 0.55) {
            lastSpawn = t;
            alerts.push({ p: pick(landDots), born: t, sev: Math.random() });
            if (alerts.length > 9) alerts.shift();
            alertCount += 1;
            if (Math.random() < 0.2) high += 1;
        }
        const [hx, hy] = toXY(HOME.u, HOME.v);
        for (const a of alerts) {
            const age = t - a.born;
            const k = clamp01(1 - age / 4.5);
            if (k <= 0) continue;
            const [x, y] = toXY(a.p[0], a.p[1]);
            ctx.strokeStyle = `rgba(255,59,59,${0.35 * k})`;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.quadraticCurveTo((x + hx) / 2, Math.min(y, hy) - 30, hx, hy);
            ctx.stroke();
            const ring = (age % 1.4) * 12;
            ctx.strokeStyle = `rgba(255,59,59,${(1 - ring / 17) * k})`;
            ctx.beginPath(); ctx.arc(x, y, ring, 0, Math.PI * 2); ctx.stroke();
            ctx.fillStyle = a.sev > 0.75 ? '#ff3b3b' : '#ff8a8a';
            ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(hx, hy, 3.5, 0, Math.PI * 2); ctx.fill();

        // KPIs
        events += rnd(-60, 60);
        const kpi = (label, value, y, color = '#f2f2f2') => {
            ctx.font = `10px ${MONO}`; ctx.fillStyle = '#8a8a8a'; ctx.fillText(label, 360, y);
            ctx.font = `600 22px ${MONO}`; ctx.fillStyle = color; ctx.fillText(value, 360, y + 24);
        };
        kpi('EVENTS / S', events.toLocaleString('en-US'), 56);
        kpi('ALERTS 24H', String(alertCount), 112);
        kpi('HIGH', String(high), 168, '#ff3b3b');

        // Bar chart
        if (t - lastBar > 0.5) {
            lastBar = t;
            bars.shift();
            const prev = bars[bars.length - 1];
            bars.push(Math.min(0.98, Math.max(0.08, prev + (Math.random() - 0.5) * 0.3)));
        }
        ctx.font = `10px ${MONO}`; ctx.fillStyle = '#8a8a8a';
        ctx.fillText('FAILED LOGONS / 5 MIN', 12, 228);
        const bx = 12, by = 300, bw = (W - 24) / bars.length, bh = 62;
        bars.forEach((v, i) => {
            ctx.fillStyle = i === bars.length - 1 ? '#ffffff' : v > 0.72 ? '#ff3b3b' : '#4a4a4a';
            ctx.fillRect(bx + i * bw + 1, by - v * bh, bw - 3, v * bh);
        });
        ctx.fillStyle = '#2a2a2a';
        ctx.fillRect(bx, by + 1, W - 24, 1);
    };
}

function drawTerminal() {
    const ip = () => `${rnd(11, 223)}.${rnd(0, 255)}.${rnd(0, 255)}.${rnd(1, 254)}`;
    const ts = () => new Date().toTimeString().slice(0, 8);
    const gens = [
        () => [`${ts()} conn  ${ip()}:${rnd(1024, 65000)} > 10.0.4.${rnd(2, 60)}:${pick([22, 443, 3389, 445, 80])} ${pick(['S0', 'SF', 'REJ', 'RSTO'])}`, '#bdbdbd'],
        () => [`${ts()} auth  4625 logon-fail user=${pick(['admin', 'svc_backup', 'jdoe', 'root'])} src=${ip()}`, '#bdbdbd'],
        () => [`${ts()} ALERT ssh brute-force src=${ip()} hits=${rnd(20, 400)}`, '#ff5c5c'],
        () => [`${ts()} dns   query ${pick(['update-cdn.net', 'x9f2.top', 'login-portal.co', 'api.github.com'])}`, '#bdbdbd'],
        () => [`${ts()} model anomaly=${Math.random().toFixed(3)} tier=${pick(['low', 'low', 'medium', 'high'])}`, '#f2f2f2'],
        () => [`${ts()} kql   Failed_Logins_CL | summarize count() by src`, '#8f8f8f'],
    ];
    const lines = [];
    for (let i = 0; i < 18; i++) lines.push(pick(gens)());

    return (ctx, t, W, H) => {
        const n = Math.random() < 0.6 ? 1 : 0;
        for (let i = 0; i < n; i++) { lines.push(pick(gens)()); if (lines.length > 40) lines.shift(); }

        ctx.fillStyle = '#0a0a0a';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#171717';
        ctx.fillRect(0, 0, W, 28);
        ['#ff5f57', '#5a5a5a', '#5a5a5a'].forEach((c, i) => {
            ctx.fillStyle = c; ctx.beginPath(); ctx.arc(14 + i * 14, 14, 4, 0, Math.PI * 2); ctx.fill();
        });
        ctx.font = `600 12px ${MONO}`;
        ctx.fillStyle = '#d0d0d0';
        ctx.fillText('josh@soc:~$ tail -f zeek/alerts.log', 58, 18);

        ctx.font = `11.5px ${MONO}`;
        const lh = 15, rows = Math.floor((H - 44) / lh);
        const view = lines.slice(-rows);
        view.forEach(([text, color], i) => {
            ctx.fillStyle = color;
            ctx.fillText(text.length > 70 ? text.slice(0, 69) + '…' : text, 10, 46 + i * lh);
        });
        if ((t % 1) < 0.5) {
            ctx.fillStyle = '#ff3b3b';
            ctx.fillRect(10, 46 + rows * lh - 11, 7, 13);
        }
    };
}

/* ================================================================== */
/* About: hologram scan                                                 */
/* ================================================================== */

// Patch every material under `object` so that fragments below uniforms.uScanY render
// as a red hologram (fresnel rim + moving scanlines), with a bright band at the scan line.
// Works for the procedural avatar and for any GLB (materials are cloned first).
function applyHologram(object, uniforms) {
    const patch = src => {
        const m = src.clone();
        m.onBeforeCompile = shader => {
            Object.assign(shader.uniforms, uniforms);
            shader.vertexShader = 'varying vec3 vHoloPos;\n' + shader.vertexShader.replace(
                '#include <project_vertex>',
                '#include <project_vertex>\n  vHoloPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
            );
            shader.fragmentShader = `
                varying vec3 vHoloPos;
                uniform float uScanY;
                uniform float uScanOn;
                uniform float uTime;
                uniform vec3 uHolo;
                uniform vec3 uHoloDeep;
            ` + shader.fragmentShader.replace('#include <dithering_fragment>', `
                #include <dithering_fragment>
                {
                    float hgt = vHoloPos.y;
                    if (hgt < uScanY) {
                        vec3 N = normalize(cross(dFdx(vHoloPos), dFdy(vHoloPos)));
                        vec3 V = normalize(cameraPosition - vHoloPos);
                        float fres = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1.5);
                        float lines = 0.55 + 0.45 * step(0.5, fract(hgt * 70.0 - uTime * 0.9));
                        float flick = 0.93 + 0.07 * sin(uTime * 21.0 + hgt * 37.0);
                        vec3 col = mix(uHoloDeep, uHolo, 0.18 + 0.82 * fres) * lines * flick;
                        gl_FragColor = vec4(col, gl_FragColor.a);   // keeps glass lenses see-through
                    }
                    float band = 1.0 - smoothstep(0.0, 0.016, abs(hgt - uScanY));
                    gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.82, 0.82), band * uScanOn);
                }
            `);
        };
        m.customProgramCacheKey = () => 'holo-v1';
        return m;
    };
    object.traverse(o => {
        if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(patch) : patch(o.material);
    });
}

function aboutView(avatar, stage, section) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 60);

    scene.add(new THREE.HemisphereLight(0xbdbdbd, 0x0a0a0a, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.8);
    key.position.set(-2, 3.5, 3);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xff2020, 2.5);
    rim.position.set(0.5, 2, -3);
    scene.add(rim);
    const under = new THREE.PointLight(0xff2a2a, 1.2, 3, 2);
    under.position.set(0, 0.35, 0.8);
    scene.add(under);

    // Grid floor (transparent; the section's #0a0a0a background shows through)
    const grid = new THREE.Mesh(
        new THREE.PlaneGeometry(40, 40),
        new THREE.ShaderMaterial({
            transparent: true, depthWrite: false,
            uniforms: { uLine: { value: new THREE.Vector3(0.2, 0.2, 0.2) }, uRed: { value: HOLO } },
            vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
            fragmentShader: `
                varying vec3 vW; uniform vec3 uLine; uniform vec3 uRed;
                void main(){
                    vec2 c = vW.xz / 0.5;
                    vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
                    float line = 1.0 - min(min(g.x, g.y), 1.0);
                    float d = length(vW.xz);
                    float fade = 1.0 - smoothstep(2.0, 10.0, d);
                    float glow = 1.0 - smoothstep(0.8, 3.0, d);
                    vec3 col = mix(uLine, uRed * 0.55, glow * 0.7);
                    gl_FragColor = vec4(col, line * fade * 0.95);
                }`,
        }),
    );
    grid.rotation.x = -Math.PI / 2;
    scene.add(grid);

    // Platform
    const PLAT_TOP = 0.09;
    const platform = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.86, PLAT_TOP, 48), std(0x121212, { flatShading: false, roughness: 0.55, metalness: 0.2 }));
    platform.position.y = PLAT_TOP / 2;
    scene.add(platform);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a, toneMapped: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 0.75, 64), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = PLAT_TOP + 0.001;
    scene.add(ring);
    const edge = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.008, 4, 64), ringMat);
    edge.rotation.x = Math.PI / 2;
    edge.position.y = 0.02;
    scene.add(edge);

    const glowTex = radialTexture([[0, 'rgba(255,40,40,.55)'], [0.45, 'rgba(255,30,30,.18)'], [1, 'rgba(255,0,0,0)']]);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({
        map: glowTex, transparent: true, ...ADDITIVE, depthWrite: false,
    }));
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.004;
    scene.add(glow);

    // Faint light column
    const column = new THREE.Mesh(
        new THREE.CylinderGeometry(0.74, 0.74, 2.3, 48, 1, true),
        new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, side: THREE.DoubleSide, ...ADDITIVE,
            uniforms: { uRed: { value: HOLO } },
            vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
            fragmentShader: 'varying vec2 vUv; uniform vec3 uRed; void main(){ float a = pow(1.0 - vUv.y, 2.5) * 0.16; gl_FragColor = vec4(uRed * a, a); }',
        }),
    );
    column.position.y = PLAT_TOP + 1.15;
    scene.add(column);

    // Avatar with hologram materials
    const uniforms = {
        uScanY: { value: -1 }, uScanOn: { value: 0 }, uTime: { value: 0 },
        uHolo: { value: HOLO }, uHoloDeep: { value: HOLO_DEEP },
    };
    applyHologram(avatar.object, uniforms);
    avatar.object.position.y = PLAT_TOP;
    scene.add(avatar.object);

    // Scan disc that rides the scan line
    const scanTex = radialTexture([[0, 'rgba(255,60,60,0)'], [0.6, 'rgba(255,60,60,.08)'], [0.9, 'rgba(255,90,90,.85)'], [0.95, 'rgba(255,90,90,.2)'], [1, 'rgba(255,0,0,0)']]);
    const scanDisc = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.25), new THREE.MeshBasicMaterial({
        map: scanTex, transparent: true, ...ADDITIVE, depthWrite: false, side: THREE.DoubleSide,
    }));
    scanDisc.rotation.x = -Math.PI / 2;
    scene.add(scanDisc);

    // Rising particles
    const N = 140;
    const pos = new Float32Array(N * 3);
    const speed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
        const a = Math.random() * Math.PI * 2, r = 0.3 + Math.random() * 1.6;
        pos.set([Math.cos(a) * r, Math.random() * 2.6, Math.sin(a) * r], i * 3);
        speed[i] = 0.05 + Math.random() * 0.15;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(pGeo, new THREE.PointsMaterial({
        color: 0xff4d4d, size: 0.022, transparent: true, opacity: 0.8,
        ...ADDITIVE, depthWrite: false,
    })));

    /* ---- DOM overlay: cards, connector lines, counter ---- */
    const cards = [...stage.querySelectorAll('.holo-card')].map(el => ({
        el, at: parseFloat(el.dataset.at) || 0, anchor: avatar.anchors[el.dataset.anchor] || avatar.anchors.chest,
    }));
    const svg = stage.querySelector('.holo-lines');
    const NS = 'http://www.w3.org/2000/svg';
    for (const c of cards) {
        c.path = document.createElementNS(NS, 'path');
        c.dot = document.createElementNS(NS, 'circle');
        c.dot.setAttribute('r', '3.5');
        c.ring = document.createElementNS(NS, 'circle');
        c.ring.setAttribute('r', '9');
        c.ring.setAttribute('class', 'ring');
        c.g = document.createElementNS(NS, 'g');
        c.g.append(c.path, c.ring, c.dot);
        c.g.style.transition = 'opacity .45s ease';
        c.g.style.opacity = '0';
        svg.append(c.g);
    }
    const readout = stage.querySelector('.scan-readout');
    const countEl = stage.querySelector('.scan-count');
    const cleared = stage.querySelector('.cleared');
    countEl.textContent = '000';
    let lastCount = -1, scan = 0;

    const target = new THREE.Vector3(0, 0.8, 0);
    const v = new THREE.Vector3();
    let yaw = 0;

    const toStage = (p, r) => {
        v.copy(p).project(camera);
        return [(v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height];
    };

    return {
        el: stage, scene, camera,
        update(dt, t) {
            const sr = section.getBoundingClientRect();
            const p = clamp01(-sr.top / Math.max(1, sr.height - innerHeight));
            scan = smooth(0.06, 0.7, p);

            avatar.update(dt, t);
            uniforms.uTime.value = t;
            const h = avatar.height + 0.06;
            uniforms.uScanY.value = scan <= 0 ? -1 : PLAT_TOP - 0.02 + scan * h;
            uniforms.uScanOn.value = scan > 0 && scan < 1 ? 1 : 0;
            scanDisc.visible = scan > 0 && scan < 1;
            scanDisc.position.y = uniforms.uScanY.value;
            const sScale = 0.75 + 0.25 * Math.sin(scan * Math.PI);
            scanDisc.scale.set(sScale, sScale, 1);
            ringMat.color.setRGB(1, 0.16 + 0.1 * Math.sin(t * 3), 0.16);

            for (let i = 0; i < N; i++) {
                pos[i * 3 + 1] += speed[i] * dt;
                if (pos[i * 3 + 1] > 2.6) pos[i * 3 + 1] = 0;
            }
            pGeo.attributes.position.needsUpdate = true;

            // Camera slowly orbits as you scroll through the section
            const yawTarget = -0.5 + p * 1.0;
            yaw += (yawTarget - yaw) * Math.min(1, dt * 5);
            const dist = Math.max(5.2, fitDistance(camera, 1.35));
            camera.position.set(Math.sin(yaw) * dist, 1.45, Math.cos(yaw) * dist);
            camera.lookAt(target);

            const count = Math.round(scan * 100);
            if (count !== lastCount) {
                lastCount = count;
                countEl.textContent = String(count).padStart(3, '0');
                cleared.classList.toggle('is-on', count >= 100);
            }
            for (const c of cards) c.el.classList.toggle('is-revealed', scan >= c.at);
        },
        after(r) {
            // Readout sits just in front of the platform (towards the camera).
            const front = new THREE.Vector3(Math.sin(yaw) * 0.95, PLAT_TOP, Math.cos(yaw) * 0.95);
            const [rx, ry] = toStage(front, r);
            readout.style.transform = `translate(${Math.round(rx)}px, ${Math.round(ry + 14)}px) translateX(-50%)`;

            for (const c of cards) {
                const on = scan >= c.at;
                c.g.style.opacity = on ? '1' : '0';
                if (!on) continue;
                c.anchor.getWorldPosition(v);
                const [ax, ay] = toStage(v, r);
                const cr = c.el.getBoundingClientRect();
                const left = cr.left - r.left, right = cr.right - r.left, top = cr.top - r.top;
                const fromRight = left + cr.width / 2 < ax;
                const sx = fromRight ? right : left;
                const sy = top + 26;
                const ex = sx + (fromRight ? 28 : -28);
                c.path.setAttribute('d', `M${sx.toFixed(1)} ${sy.toFixed(1)} H${ex.toFixed(1)} L${ax.toFixed(1)} ${ay.toFixed(1)}`);
                for (const dot of [c.dot, c.ring]) {
                    dot.setAttribute('cx', ax.toFixed(1));
                    dot.setAttribute('cy', ay.toFixed(1));
                }
            }
        },
    };
}

/* ================================================================== */
/* Contact: waving avatar                                              */
/* ================================================================== */

function contactView(avatar, el, pointer) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 30);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xcfcfcf, 1.7));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(2, 4, 3);
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0xff6060, 0.8);
    rim.position.set(-2, 2, -2);
    scene.add(rim);

    scene.add(avatar.object);
    const blob = shadowBlob(1.4, 1.0, 0.3);
    scene.add(blob);

    const target = new THREE.Vector3(0, avatar.height * 0.53, 0);
    const dir = new THREE.Vector3(0.38, 0.12, 1).normalize();

    return {
        el, scene, camera,
        onEnter: () => avatar.enter?.(),   // restart the wave each time Contact scrolls into view
        update(dt, t, rect) {
            avatar.update(dt, t, { look: pointerLook(pointer, rect) });
            const dist = fitDistance(camera, avatar.height * 0.56);
            camera.position.copy(target).addScaledVector(dir, dist);
            camera.lookAt(target);
        },
    };
}
