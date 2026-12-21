// Avatar: the ONE place to change when swapping in a real model.
//
//   createAvatar(pose) -> Promise<{ object, anchors, height, seated, clip, update(dt, t, opts), enter() }>
//     pose:    'type' (hero desk) | 'stand' (About platform) | 'cross' (Contact)
//     object:  THREE.Object3D, feet at y = 0, facing +Z, ~1.78 units tall
//     anchors: { head, chest, hand } Object3Ds that the About cards' connector lines point at
//     seated:  true if the avatar is actually sitting (the hero places a standing model beside the desk)
//     clip:    name of the animation clip in use, or null
//     update:  call every frame; opts.look = {x, y} in [-1, 1] turns the head a little
//     enter:   call when the avatar's section scrolls into view (Contact restarts its clip)
//
// If ./avatar.glb loads, it is used everywhere. Its animation clips are matched by name, in
// order of preference (case-insensitive):
//   'type'  -> Typing, then anything with typ/sit
//   'stand' -> Idle, then anything with idle/stand
//   'cross' -> Waving, then CrossedArms, then anything with cross, then Idle
// A GLB without a matching clip stands still with a gentle breathing sway.
// If the file is missing or fails to load, a stylized low-poly figure is built from primitives.

import * as THREE from 'three';

const AVATAR_URL = 'avatar.glb';
const TARGET_HEIGHT = 1.78;
const FADE = 0.5;   // seconds, crossfade when a section's clip (re)starts

export async function createAvatar(pose = 'stand') {
    const gltf = await loadGLB();
    if (gltf) {
        try { return await fromGLB(gltf, pose); }
        catch (err) { console.warn('[avatar] could not set up avatar.glb, using the procedural figure', err); }
    }
    return buildProcedural(pose);
}

/* ======================= GLB path ======================= */

let glbPromise = null;
function loadGLB() {
    if (!glbPromise) {
        glbPromise = (async () => {
            try {
                const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
                const gltf = await new GLTFLoader().loadAsync(AVATAR_URL);
                console.info('[avatar] avatar.glb clips:', gltf.animations.map(a => a.name).join(', ') || '(none)');
                return gltf;
            } catch {
                return null;   // missing file, file:// URL, or a bad model: use the procedural figure
            }
        })();
    }
    return glbPromise;
}

const CLIP_PREFS = {
    type: [/^typing$/i, /typ|sit/i],
    stand: [/^idle$/i, /idle|stand/i],
    cross: [/^wav(e|ing)$/i, /^crossed[ _-]?arms$/i, /cross/i, /^idle$/i, /idle|stand/i],
};

function pickClip(clips, pose) {
    for (const re of CLIP_PREFS[pose] || []) {
        const clip = clips.find(c => re.test(c.name));
        if (clip) return clip;
    }
    return null;
}

// Find a bone by its name without a rig prefix ("mixamorig:Head" -> "head").
function boneFinder(model) {
    const bones = new Map();
    model.traverse(o => { if (o.isBone) bones.set(o.name.replace(/^.*:/, '').replace(/^mixamorig\d*_?/i, '').toLowerCase(), o); });
    return (...names) => { for (const n of names) if (bones.has(n.toLowerCase())) return bones.get(n.toLowerCase()); return null; };
}

const _p = new THREE.Vector3(), _p2 = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion();
const _e = new THREE.Euler();

async function fromGLB(gltf, pose) {
    const { clone } = await import('three/addons/utils/SkeletonUtils.js');
    const model = clone(gltf.scene);

    model.traverse(o => {
        if (!o.isMesh) return;
        o.castShadow = o.receiveShadow = true;
        o.frustumCulled = false;   // animated poses (e.g. seated) leave the rest-pose bounds
        for (const m of [].concat(o.material)) {
            for (const key of ['map', 'emissiveMap']) if (m[key]) m[key].colorSpace = THREE.SRGBColorSpace;
            if (m.transparent) { m.depthWrite = false; o.castShadow = false; }   // glass lenses
        }
    });

    // Normalize from the rest pose: TARGET_HEIGHT tall, feet on y = 0, centred on x/z.
    model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const s = TARGET_HEIGHT / (box.getSize(_p).y || 1);
    model.scale.multiplyScalar(s);
    model.updateMatrixWorld(true);
    box.setFromObject(model);
    const c = box.getCenter(_p);
    model.position.set(model.position.x - c.x, model.position.y - box.min.y, model.position.z - c.z);

    // `sway` carries the breathing motion of an unanimated model, so the scene can still
    // position and rotate `object` freely.
    const object = new THREE.Group();
    const sway = new THREE.Group();
    sway.add(model);
    object.add(sway);
    object.updateMatrixWorld(true);

    const bone = boneFinder(model);
    const headBone = bone('Head');
    const anchorOn = (parent, fallback, local) => {
        const o = new THREE.Object3D();
        if (parent) { if (local) o.position.copy(local); parent.add(o); }
        else { o.position.copy(fallback); object.add(o); }
        return o;
    };
    // Skills card points at the hand on screen-left (the model's right hand when it faces +Z).
    const hands = [bone('RightHand'), bone('LeftHand')].filter(Boolean);
    const leftmost = hands.sort((a, b) => a.getWorldPosition(_p).x - b.getWorldPosition(_p2).x)[0];
    const headTop = bone('HeadTop_End');
    const anchors = {
        head: anchorOn(headBone, new THREE.Vector3(0, TARGET_HEIGHT * 0.93, 0.05),
            headTop ? headTop.position.clone().multiplyScalar(0.5) : null),
        chest: anchorOn(bone('Spine2', 'Spine1', 'Spine'), new THREE.Vector3(0, TARGET_HEIGHT * 0.72, 0.1)),
        hand: anchorOn(leftmost, new THREE.Vector3(-0.24, TARGET_HEIGHT * 0.5, 0.05)),
    };

    const clip = pickClip(gltf.animations, pose);
    console.info(`[avatar] ${pose === 'type' ? 'hero' : pose === 'stand' ? 'about' : 'contact'} uses clip: ${clip ? clip.name : '(none: static pose + sway)'}`);

    let mixer = null, current = null, spare = null, shown = false;
    let waveMask = null;
    const MASK_STEP = 1 / 20;
    if (clip) {
        mixer = new THREE.AnimationMixer(model);
        current = mixer.clipAction(clip);
        current.play();
        // A second action on a copy of the clip lets Contact restart with a crossfade
        // from wherever the previous pose was left.
        if (pose === 'cross') spare = mixer.clipAction(clip.clone());

        // Mark the stretches of the clip where a hand is raised above mid-chest, so the
        // pointer head-turn can step aside while the wave plays.
        const neck = bone('Neck', 'Head'), hips = bone('Hips');
        if (pose === 'cross' && neck && hips && hands.length) {
            waveMask = [];
            for (let t = 0; t <= clip.duration; t += MASK_STEP) {
                mixer.setTime(t);
                object.updateMatrixWorld(true);
                const hy = hips.getWorldPosition(_p).y;
                const raised = hy + (neck.getWorldPosition(_p).y - hy) * 0.5;
                waveMask.push(hands.some(h => h.getWorldPosition(_p2).y > raised));
            }
            // Widen each raised stretch by ~0.4 s so the head-turn has eased out before the hand comes up.
            const pad = Math.round(0.4 / MASK_STEP);
            waveMask = waveMask.map((_, i) => waveMask.slice(Math.max(0, i - pad), i + pad + 1).some(Boolean));
            mixer.setTime(0);
        }
    }

    // Pointer head-turn, added on top of whatever the clip did to the head this frame.
    // The mixer only writes a bone when its animated value changes (e.g. not across the loop
    // seam), so the un-turned rotation is restored before each mixer update; otherwise the
    // turn would be applied twice on those frames and the head would jump.
    const look = { x: 0, y: 0, w: 1 };
    const headBase = new THREE.Quaternion();
    let headTurned = false;
    function turnHead(dt, target) {
        if (!headBone || !target) return;
        headBase.copy(headBone.quaternion);
        headTurned = true;
        const k = Math.min(1, dt * 4);
        look.x += (target.x * 0.45 - look.x) * k;
        look.y += (-target.y * 0.2 - look.y) * k;
        let wTarget = 1;
        if (waveMask && current) wTarget = waveMask[Math.min(waveMask.length - 1, Math.floor(current.time / MASK_STEP))] ? 0 : 1;
        look.w += (wTarget - look.w) * Math.min(1, dt * 3);
        if (look.w < 0.001) return;
        // world-space yaw/pitch -> head bone's local frame: L' = P^-1 * R * P * L
        headBone.parent.getWorldQuaternion(_qa);
        _qb.setFromEuler(_e.set(look.y * look.w, look.x * look.w, 0, 'YXZ'));
        _qb.premultiply(_qc.copy(_qa).invert()).multiply(_qa);
        headBone.quaternion.premultiply(_qb);
    }

    return {
        object, anchors, height: TARGET_HEIGHT,
        seated: pose === 'type' && !!clip,
        clip: clip ? clip.name : null,
        // World position of the hands' midpoint (used to line the seated pose up with the keyboard).
        handsCenter(out = new THREE.Vector3()) {
            if (hands.length < 2) return null;
            object.updateMatrixWorld(true);
            return out.copy(hands[0].getWorldPosition(_p)).add(hands[1].getWorldPosition(_p2)).multiplyScalar(0.5);
        },
        update(dt, t, opts = {}) {
            if (mixer) {
                if (headTurned) { headBone.quaternion.copy(headBase); headTurned = false; }
                mixer.update(dt);
                turnHead(dt, opts.look);
            } else {
                // No clip: gentle breathing / weight shift on the whole model.
                sway.rotation.y = Math.sin(t * 0.6) * 0.05;
                sway.rotation.z = Math.sin(t * 0.7) * 0.008;
                sway.scale.y = 1 + Math.sin(t * 1.8) * 0.004;
            }
        },
        enter() {
            if (!spare) return;
            if (!shown) { shown = true; current.reset().play(); return; }
            const next = spare;
            spare = current;
            next.reset().play();
            current.crossFadeTo(next, FADE, false);
            current = next;
        },
    };
}

/* ==================== Procedural figure ==================== */

const PALETTE = {
    skin: 0xc68b64,
    hair: 0xd8b56a,       // warm blond
    hairDark: 0xb08a3e,   // depth shade
    frames: 0x151515,
    hoodie: 0xcc0000,
    hoodieDark: 0x9e0000,
    pants: 0x242424,
    shoes: 0xf2f2f2,
    sole: 0x1a1a1a,
    eyes: 0x1a1a1a,
};

const DOWN = new THREE.Vector3(0, -1, 0);
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

// Point a limb (which rests along -Y) at `dir`, given in the body frame.
// `parent` is the parent limb pivot whose rotation must be undone (or null).
function aim(pivot, dir, parent = null) {
    _v.copy(dir).normalize();
    if (parent) _v.applyQuaternion(_q.copy(parent.quaternion).invert());
    pivot.quaternion.setFromUnitVectors(DOWN, _v);
}

// Directions are for the LEFT side (+X); the right side mirrors x.
const POSES = {
    stand: {
        hipY: 0.86, lean: 0,
        upper: [0.16, -1, 0.02], fore: [0.05, -1, 0.14],
        thigh: [0.04, -1, 0], shin: [0, -1, -0.03],
    },
    type: {
        hipY: 0.5, lean: 0.14,
        upper: [0.1, -0.72, 0.6], fore: [-0.2, -0.08, 1],
        thigh: [0.08, -0.04, 1], shin: [0, -1, 0.12],
    },
    cross: {
        hipY: 0.86, lean: -0.03,
        upper: [0.12, -0.82, 0.5], fore: [-1, 0.22, 0.28],
        thigh: [0.07, -1, 0], shin: [0, -1, -0.03],
    },
};

function buildProcedural(pose) {
    const P = POSES[pose] || POSES.stand;
    const mats = {};
    const mat = key => (mats[key] ||= new THREE.MeshStandardMaterial({
        color: PALETTE[key], roughness: 0.85, metalness: 0, flatShading: true,
    }));
    const capsule = (r, len, m, radial = 7) => new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 2, radial), m);

    const object = new THREE.Group();
    const hips = new THREE.Group();
    hips.position.y = P.hipY;
    object.add(hips);

    // Pelvis
    const pelvis = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), mat('pants'));
    pelvis.scale.set(1.15, 0.6, 0.8);
    hips.add(pelvis);

    // Chest group (leans / breathes)
    const chest = new THREE.Group();
    chest.rotation.x = P.lean;
    hips.add(chest);

    const torso = capsule(0.17, 0.28, mat('hoodie'), 8);
    torso.position.y = 0.27;
    torso.scale.set(1.18, 1, 0.78);
    chest.add(torso);

    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 0.03), mat('hoodieDark'));
    pocket.position.set(0, 0.13, 0.125);
    chest.add(pocket);

    const hood = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13, 0), mat('hoodieDark'));
    hood.position.set(0, 0.5, -0.1);
    hood.scale.set(1.3, 0.7, 0.9);
    chest.add(hood);

    for (const s of [-1, 1]) {   // drawstrings
        const str = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.12, 4), mat('shoes'));
        str.position.set(0.04 * s, 0.44, 0.13);
        chest.add(str);
    }

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.1, 7), mat('skin'));
    neck.position.y = 0.56;
    chest.add(neck);

    // Head
    const head = new THREE.Group();
    head.position.y = 0.6;
    chest.add(head);

    const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.145, 1), mat('skin'));
    skull.position.y = 0.14;
    skull.scale.set(0.95, 1.08, 1);
    head.add(skull);

    for (const s of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.017, 6, 4), mat('eyes'));
        eye.position.set(0.05 * s, 0.155, 0.132);
        head.add(eye);
        const ear = new THREE.Mesh(new THREE.IcosahedronGeometry(0.03, 0), mat('skin'));
        ear.position.set(0.14 * s, 0.13, 0);
        ear.scale.set(0.5, 1, 0.8);
        head.add(ear);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.05, 4), mat('skin'));
    nose.position.set(0, 0.12, 0.15);
    nose.rotation.x = Math.PI / 2;
    head.add(nose);

    // Hair: a cap tilted back plus a few forward tufts
    const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5),
        mat('hair'),
    );
    cap.position.set(0, 0.155, -0.01);
    cap.rotation.x = -0.5;
    cap.scale.set(1.02, 1.1, 1.08);
    head.add(cap);
    const back = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1), mat('hairDark'));
    back.position.set(0, 0.15, -0.035);
    back.scale.set(1.0, 0.95, 0.9);
    head.add(back);
    const tufts = [[-0.07, 0.27, 0.09, 0.5], [0, 0.29, 0.1, 0.7], [0.07, 0.27, 0.09, 0.45], [0.1, 0.24, 0.04, 0.2], [-0.1, 0.25, 0.03, 0.25]];
    tufts.forEach(([x, y, z, rx], i) => {
        const t = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 4), mat(i % 2 ? 'hairDark' : 'hair'));
        t.position.set(x, y, z);
        t.rotation.set(rx + 0.9, 0, x * -3);
        head.add(t);
    });

    // Glasses: two thin round rims, a bridge and temple arms (procedural avatar only)
    const frame = mat('frames');
    for (const s of [-1, 1]) {
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.037, 0.0055, 6, 18), frame);
        rim.position.set(0.052 * s, 0.155, 0.15);
        head.add(rim);
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, 0.15), frame);
        arm.position.set(0.122 * s, 0.16, 0.08);
        arm.rotation.y = 0.12 * s;
        head.add(arm);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.006, 0.006), frame);
    bridge.position.set(0, 0.162, 0.152);
    head.add(bridge);

    // Arms
    const arms = {};
    for (const s of [1, -1]) {
        const shoulder = new THREE.Group();
        shoulder.position.set(0.235 * s, 0.45, 0);
        chest.add(shoulder);
        const upper = capsule(0.062, 0.27, mat('hoodie'));
        upper.position.y = -0.135;
        shoulder.add(upper);

        const elbow = new THREE.Group();
        elbow.position.y = -0.27;
        shoulder.add(elbow);
        const fore = capsule(0.056, 0.22, mat('hoodie'));
        fore.position.y = -0.11;
        elbow.add(fore);
        const hand = new THREE.Mesh(new THREE.IcosahedronGeometry(0.055, 0), mat('skin'));
        hand.position.y = -0.27;
        hand.scale.set(0.85, 1.1, 0.7);
        elbow.add(hand);

        arms[s] = { shoulder, elbow, hand };
    }

    // Legs
    const legs = {};
    for (const s of [1, -1]) {
        const hip = new THREE.Group();
        hip.position.set(0.1 * s, -0.02, 0);
        hips.add(hip);
        const thigh = capsule(0.078, 0.36, mat('pants'));
        thigh.position.y = -0.2;
        hip.add(thigh);

        const knee = new THREE.Group();
        knee.position.y = -0.4;
        hip.add(knee);
        const shin = capsule(0.066, 0.34, mat('pants'));
        shin.position.y = -0.19;
        knee.add(shin);

        const foot = new THREE.Group();
        foot.position.y = -0.4;
        knee.add(foot);
        const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.24), mat('shoes'));
        shoe.position.set(0, -0.005, 0.05);
        foot.add(shoe);
        const sole = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.02, 0.245), mat('sole'));
        sole.position.set(0, -0.045, 0.05);
        foot.add(sole);

        legs[s] = { hip, knee, foot };
    }

    const mirror = (a, s, extra = [0, 0, 0]) => new THREE.Vector3(a[0] * s + extra[0], a[1] + extra[1], a[2] + extra[2]);

    function applyPose(t = 0) {
        for (const s of [1, -1]) {
            const A = arms[s], L = legs[s];
            let foreExtra = [0, 0, 0];
            if (pose === 'type') {
                // Alternating little key strokes, with short pauses.
                const active = Math.sin(t * 0.9 + (s > 0 ? 0 : 1.3)) > -0.35 ? 1 : 0;
                foreExtra = [0, Math.max(0, Math.sin(t * 13 + (s > 0 ? 0 : Math.PI))) * 0.09 * active, 0];
            }
            // Crossed arms: stack the forearms (right one slightly in front and higher).
            const crossExtra = pose === 'cross' ? [0, s > 0 ? 0 : 0.06, s > 0 ? 0 : 0.12] : [0, 0, 0];
            aim(A.shoulder, mirror(P.upper, s, crossExtra.map(v => v * 0.3)));
            aim(A.elbow, mirror(P.fore, s, [foreExtra[0] + crossExtra[0], foreExtra[1] + crossExtra[1], foreExtra[2] + crossExtra[2]]), A.shoulder);
            aim(L.hip, mirror(P.thigh, s));
            aim(L.knee, mirror(P.shin, s), L.hip);
            // Keep feet level with the floor.
            L.foot.quaternion.copy(L.hip.quaternion).multiply(L.knee.quaternion).invert();
        }
    }
    applyPose(0);

    const anchors = {
        head: new THREE.Object3D(),
        chest: new THREE.Object3D(),
        hand: new THREE.Object3D(),
    };
    anchors.head.position.set(0, 0.16, 0.1);
    head.add(anchors.head);
    anchors.chest.position.set(0.05, 0.3, 0.14);
    chest.add(anchors.chest);
    arms[-1].hand.add(anchors.hand);

    const lookCur = { x: 0, y: 0 };

    return {
        object, anchors, height: TARGET_HEIGHT, seated: pose === 'type',
        update(dt, t, opts = {}) {
            // Breathing
            const b = Math.sin(t * 1.8);
            chest.scale.set(1 + b * 0.006, 1 + b * 0.012, 1 + b * 0.01);

            if (pose === 'type') {
                applyPose(t);
                // Glance between the two monitors, and now and then over the shoulder at the viewer.
                const ph = (t % 11) / 11;
                const g = ph > 0.8 && ph < 0.96 ? Math.sin(((ph - 0.8) / 0.16) * Math.PI) : 0;
                head.rotation.y = (1 - g) * Math.sin(t * 0.35) * 0.32 + g * 1.0;
                head.rotation.x = 0.12 + Math.sin(t * 0.8) * 0.03;
            } else {
                // Idle: tiny weight shift, head follows opts.look (pointer) if given.
                hips.rotation.z = Math.sin(t * 0.7) * 0.015;
                hips.position.x = Math.sin(t * 0.7) * 0.008;
                const tx = opts.look ? opts.look.x * 0.45 : Math.sin(t * 0.4) * 0.22;
                const ty = opts.look ? -opts.look.y * 0.2 : 0;
                lookCur.x += (tx - lookCur.x) * Math.min(1, dt * 4);
                lookCur.y += (ty - lookCur.y) * Math.min(1, dt * 4);
                head.rotation.y = lookCur.x;
                head.rotation.x = lookCur.y;
            }
        },
    };
}
