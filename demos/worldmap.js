// Very rough continents as ellipses in equirectangular (u, v) space, u = lon 0..1 (west -> east),
// v = lat 0..1 (north -> south). Used for dot-matrix maps in the hero monitor and the SIEM demo.
export const LAND = [
    [0.17, 0.28, 0.1, 0.11], [0.24, 0.39, 0.06, 0.07], [0.11, 0.2, 0.06, 0.05], [0.27, 0.47, 0.025, 0.04],
    [0.36, 0.13, 0.04, 0.05],
    [0.32, 0.62, 0.055, 0.1], [0.3, 0.75, 0.03, 0.08],
    [0.5, 0.26, 0.04, 0.06], [0.54, 0.18, 0.04, 0.05],
    [0.53, 0.52, 0.065, 0.1], [0.5, 0.44, 0.065, 0.05], [0.57, 0.63, 0.04, 0.06],
    [0.68, 0.25, 0.14, 0.1], [0.61, 0.37, 0.04, 0.05], [0.69, 0.43, 0.03, 0.05], [0.77, 0.44, 0.035, 0.05], [0.8, 0.31, 0.05, 0.06],
    [0.86, 0.68, 0.06, 0.05], [0.8, 0.53, 0.03, 0.015], [0.85, 0.54, 0.03, 0.015],
];

export const isLand = (u, v) => LAND.some(([cx, cy, rx, ry]) => ((u - cx) / rx) ** 2 + ((v - cy) / ry) ** 2 <= 1);

// Draws the land as a dot grid into a new offscreen canvas and returns it with the dot list.
export function dotMap(width, height, spacing = 6, size = 2.4, color = '#343434') {
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = color;
    const dots = [];
    for (let y = 0; y < height; y += spacing) for (let x = 0; x < width; x += spacing) {
        const u = x / width, v = y / height;
        if (isLand(u, v)) { ctx.fillRect(x, y, size, size); dots.push([u, v]); }
    }
    return { canvas: c, dots };
}
