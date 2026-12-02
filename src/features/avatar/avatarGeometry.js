import { BufferAttribute, BufferGeometry, Color, CircleGeometry, SphereGeometry } from 'three';

// The sculpted figure is large, so it loads only when an avatar is on screen, and only once.
let loading = null;

function decode(text) {
  const table = new Uint8Array(128);
  for (let i = 0; i < 64; i += 1) table['ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'.charCodeAt(i)] = i;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const bytes = new Uint8Array(text.length / 4 * 3 - padding);
  for (let i = 0, o = 0; i < text.length; i += 4) {
    const n = table[text.charCodeAt(i)] << 18 | table[text.charCodeAt(i + 1)] << 12 | table[text.charCodeAt(i + 2)] << 6 | table[text.charCodeAt(i + 3)];
    bytes[o++] = n >> 16; bytes[o++] = n >> 8 & 255; bytes[o++] = n & 255;
  }
  return bytes.buffer;
}

function part(buffer, { n, t, p, v, c, i, wide }) {
  const geometry = new BufferGeometry();
  const positions = new Float32Array(new Int16Array(buffer, p, n * 3));
  for (let k = 0; k < positions.length; k += 1) positions[k] /= 16000;
  const normals = new Float32Array(new Int8Array(buffer, v, n * 3));
  for (let k = 0; k < normals.length; k += 1) normals[k] /= 127;
  const colors = new Float32Array(new Uint8Array(buffer, c, n * 3));
  for (let k = 0; k < colors.length; k += 1) colors[k] *= 1.25 / 255;
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.setIndex(new BufferAttribute(wide ? new Uint32Array(buffer, i, t) : new Uint16Array(buffer, i, t), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

// White, iris and pupil are painted by how far each point is from the front of the eye.
function eyeball(radius) {
  const geometry = new SphereGeometry(radius, 48, 64);
  geometry.rotateX(Math.PI / 2);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  const stops = [[0, '#0B0908'], [0.17, '#0B0908'], [0.205, '#4A2F1C'], [0.36, '#6B4628'], [0.44, '#2B1B11'], [0.475, '#CFC6BE'], [0.75, '#E6DFD9'], [1.1, '#C9A99D'], [3.2, '#B98F84']]
    .map(([angle, color]) => [angle, new Color(color)]);
  const mixed = new Color();
  for (let k = 0; k < position.count; k += 1) {
    const angle = Math.acos(Math.max(-1, Math.min(1, position.getZ(k) / radius)));
    const next = Math.max(1, stops.findIndex(([limit]) => limit >= angle));
    const [a, from] = stops[next - 1]; const [b, to] = stops[next];
    mixed.copy(from).lerp(to, (angle - a) / (b - a));
    colors.set([mixed.r, mixed.g, mixed.b], k * 3);
  }
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return geometry;
}

// A soft shadow under the shoes that fades out, so the figure stands on the floor.
function floorShadow() {
  const geometry = new CircleGeometry(1, 48);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 4);
  for (let k = 0; k < position.count; k += 1) colors[k * 4 + 3] = k === 0 ? 1 : 0;
  geometry.setAttribute('color', new BufferAttribute(colors, 4));
  return geometry;
}

export function loadAvatar() {
  loading ||= import('./avatarMeshData').then(({ avatarParts, avatarData, eyeCenter, eyeRadius, floorY }) => {
    const buffer = decode(avatarData);
    const geometry = {};
    for (const [name, meta] of Object.entries(avatarParts)) geometry[name] = part(buffer, meta);
    return { ...geometry, eye: eyeball(eyeRadius), shadow: floorShadow(), eyeCenter, floorY };
  }).catch((error) => { loading = null; throw error; });
  return loading;
}
