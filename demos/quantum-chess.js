// Quantum Chess demo: a 4x4 board. Select a piece, pick two legal squares to "split" it into
// a 50/50 superposition (two ghosts), then "Measure" to collapse it onto one square at random.

import { h, button, liveStatus, sequencer } from './shared.js';

const FILES = 'abcd';
const GLYPH = { K: '♚', R: '♜', N: '♞', P: '♟' };
const NAME = { K: 'king', R: 'rook', N: 'knight', P: 'pawn' };
const START = [
    { type: 'N', color: 'w', sq: 'b1' },
    { type: 'R', color: 'w', sq: 'd1' },
    { type: 'K', color: 'b', sq: 'c4' },
    { type: 'P', color: 'b', sq: 'a3' },
];

const toXY = sq => [FILES.indexOf(sq[0]), Number(sq[1]) - 1];
const toSq = (x, y) => (x >= 0 && x < 4 && y >= 0 && y < 4 ? FILES[x] + (y + 1) : null);

export async function mount(root, { reducedMotion }) {
    const seq = sequencer();
    let pieces, selected = null, firstTarget = null;

    function reset() {
        pieces = START.map((p, i) => ({ id: i, type: p.type, color: p.color, at: [p.sq] }));
        selected = null; firstTarget = null;
    }
    reset();

    const occupants = sq => pieces.filter(p => p.at.includes(sq));

    function legalMoves(p) {
        const [x, y] = toXY(p.at[0]);
        const out = [];
        const free = sq => sq && occupants(sq).length === 0;
        if (p.type === 'N') {
            for (const [dx, dy] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) {
                const s = toSq(x + dx, y + dy); if (free(s)) out.push(s);
            }
        } else if (p.type === 'R') {
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                for (let k = 1; k < 4; k++) { const s = toSq(x + dx * k, y + dy * k); if (!free(s)) break; out.push(s); }
            }
        } else if (p.type === 'K') {
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
                if (dx || dy) { const s = toSq(x + dx, y + dy); if (free(s)) out.push(s); }
            }
        } else if (p.type === 'P') {
            const dir = p.color === 'w' ? 1 : -1;
            const s = toSq(x, y + dir); if (free(s)) out.push(s);
            const s2 = toSq(x + 1, y + dir), s3 = toSq(x - 1, y + dir);
            [s2, s3].forEach(q => { if (free(q)) out.push(q); });   // diagonal steps so a pawn has two options
        }
        return out;
    }

    /* ---------- DOM ---------- */
    const board = h('div', { class: 'qc-board', role: 'grid', 'aria-label': '4 by 4 chess board' });
    const status = liveStatus('Click a piece to select it.');
    const measureBtn = button('Measure', () => measure());
    const resetBtn = button('Reset', () => { seq.cancel(); reset(); status.textContent = 'Board reset. Click a piece to select it.'; render(); }, 'demo-btn--ghost');

    root.append(h('div', { class: 'demo-qc' },
        h('div', { class: 'qc-wrap' },
            board,
            h('div', { class: 'qc-side' },
                h('ol', { class: 'qc-steps' },
                    h('li', {}, 'Click a piece.'),
                    h('li', {}, 'Click two highlighted squares to split it into both at once.'),
                    h('li', {}, 'Press Measure to collapse it.')),
                h('div', { class: 'demo-row' }, measureBtn, resetBtn),
                status)),
        h('p', { class: 'demo-caption' },
            'A normal piece sits on exactly one square. Here a piece can move to two squares at once: it is in superposition, a 50/50 mix of both, drawn as two faint ghosts. Measuring forces a definite answer, and the piece snaps onto one of the two at random. In our game that coin flip came from Qiskit circuits, run on a simulator or on IBM Quantum hardware.'),
    ));

    function render(flicker = null) {
        board.replaceChildren();
        const targets = selected ? legalMoves(selected) : [];
        for (let y = 3; y >= 0; y--) {
            const row = h('div', { class: 'qc-row', role: 'row' });
            for (let x = 0; x < 4; x++) {
                const sq = toSq(x, y);
                const occ = occupants(sq);
                const p = occ[0];
                const isTarget = targets.includes(sq);
                const cls = ['qc-sq', (x + y) % 2 ? 'is-light' : 'is-dark'];
                if (isTarget) cls.push('is-target');
                if (sq === firstTarget) cls.push('is-picked');
                if (p && selected && p.id === selected.id) cls.push('is-selected');
                let label = `${sq}, empty`;
                const kids = [h('span', { class: 'qc-coord', 'aria-hidden': 'true' }, sq)];
                if (p) {
                    const split = p.at.length > 1;
                    let prob = split ? 0.5 : 1;
                    if (flicker && flicker.id === p.id) prob = flicker.sq === sq ? 0.9 : 0.15;
                    kids.push(h('span', { class: `qc-piece is-${p.color}${split ? ' is-ghost' : ''}`, style: `opacity:${prob === 1 ? 1 : Math.max(0.25, prob)}`, 'aria-hidden': 'true' }, GLYPH[p.type]));
                    if (split) kids.push(h('span', { class: 'qc-prob', 'aria-hidden': 'true' }, '50%'));
                    label = `${sq}, ${p.color === 'w' ? 'white' : 'black'} ${NAME[p.type]}${split ? ', 50% here' : ''}`;
                } else if (isTarget) label += ', legal square';
                row.append(h('div', { role: 'gridcell' },
                    h('button', { type: 'button', class: cls.join(' '), 'aria-label': label, onclick: () => onSquare(sq) }, ...kids)));
            }
            board.append(row);
        }
        measureBtn.disabled = !pieces.some(p => p.at.length > 1);
    }

    function onSquare(sq) {
        const p = occupants(sq)[0];
        if (selected) {
            const targets = legalMoves(selected);
            if (p && p.id === selected.id) { selected = null; firstTarget = null; status.textContent = 'Selection cleared.'; return render(); }
            if (targets.includes(sq)) {
                if (!firstTarget) { firstTarget = sq; status.textContent = `First square ${sq}. Now pick a second highlighted square.`; return render(); }
                if (sq === firstTarget) { firstTarget = null; status.textContent = 'First square cleared. Pick two highlighted squares.'; return render(); }
                selected.at = [firstTarget, sq];
                status.textContent = `The ${NAME[selected.type]} is now in superposition: 50% on ${firstTarget}, 50% on ${sq}. Press Measure.`;
                selected = null; firstTarget = null;
                return render();
            }
        }
        if (p) {
            if (p.at.length > 1) { status.textContent = `That ${NAME[p.type]} is already split. Measure it first.`; return; }
            const moves = legalMoves(p);
            if (!moves.length) { status.textContent = `The ${NAME[p.type]} on ${sq} has no free squares to move to.`; return; }
            if (moves.length < 2) { status.textContent = `The ${NAME[p.type]} on ${sq} only has one free square, so it can't split. Try another piece.`; return; }
            selected = p; firstTarget = null;
            status.textContent = `${NAME[p.type][0].toUpperCase() + NAME[p.type].slice(1)} selected: ${moves.length} squares highlighted. Pick two.`;
            return render();
        }
        status.textContent = 'Click a piece first.';
    }

    async function measure() {
        seq.cancel();
        const my = seq.gen;
        const split = pieces.filter(p => p.at.length > 1);
        if (!split.length) return;
        measureBtn.disabled = true;
        if (!reducedMotion) {
            for (let i = 0; i < 8; i++) {
                const p = split[i % split.length];
                render({ id: p.id, sq: p.at[i % 2] });
                await seq.sleep(70);
                if (my !== seq.gen) return;
            }
        }
        const results = split.map(p => {
            p.at = [p.at[Math.random() < 0.5 ? 0 : 1]];
            return `${NAME[p.type]} on ${p.at[0]}`;
        });
        status.textContent = `Measured: ${results.join(', ')}. The other ghost vanished.`;
        render();
    }

    if (reducedMotion) {
        // Start from the interesting state: knight already split.
        pieces[0].at = ['c3', 'd2'];   // both are legal knight squares from b1
        status.textContent = 'The knight is in superposition: 50% on c3, 50% on d2. Press Measure.';
    }
    render();

    return () => seq.cancel();
}
