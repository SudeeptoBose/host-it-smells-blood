import * as THREE from 'three/webgpu'

// One iris, grown once at start-up and unrolled: across = around the pupil, up = pupil edge to outer rim.
// RGB is pigment with the shadows of the crypts in it, A is height, which the eye shader lights.
export const IW = 1536, IH = 320

const rnd = (a) => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const h2 = (x, y, s) => rnd(x * 374761 + y * 668265 + s * 9176)
const ss = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x) }
/** Value noise that wraps every n cells in x. */
function noise(x, y, n, s) {
  const xi = Math.floor(x), yi = Math.floor(y); let fx = x - xi, fy = y - yi
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
  const a = ((xi % n) + n) % n, b = (a + 1) % n
  const p = h2(a, yi, s), q = h2(b, yi, s), r = h2(a, yi + 1, s), t = h2(b, yi + 1, s)
  return p + (q - p) * fx + (r - p) * fy + (p - q - r + t) * fx * fy
}
const ridge = (v) => 1 - Math.abs(v * 2 - 1)

function blur(src, r) {
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length), k = 1 / (2 * r + 1)
  for (let y = 0; y < IH; y++) { let s = 0; const o = y * IW; for (let i = -r; i <= r; i++) s += src[o + ((i + IW) % IW)]; for (let x = 0; x < IW; x++) { tmp[o + x] = s * k; s += src[o + ((x + r + 1) % IW)] - src[o + ((x - r + IW) % IW)] } }
  const c = (y) => Math.min(IH - 1, Math.max(0, y))
  for (let x = 0; x < IW; x++) { let s = 0; for (let i = -r; i <= r; i++) s += tmp[c(i) * IW + x]; for (let y = 0; y < IH; y++) { out[y * IW + x] = s * k; s += tmp[c(y + r + 1) * IW + x] - tmp[c(y - r) * IW + x] } }
  return out
}

export function createIris() {
  // crypts: lens-shaped gaps where the top layer of tissue has pulled apart
  const holes = []
  for (let i = 0; i < 46; i++) {
    const big = i < 17
    holes.push({ u: ((i * 0.61803) + rnd(i + 5) * 0.03) % 1, v: big ? 0.45 + rnd(i + 90) * 0.2 : 0.38 + rnd(i + 90) * 0.5, w: (big ? 0.0155 : 0.0055) * (0.65 + rnd(i + 40) * 0.8), l: (big ? 0.17 : 0.09) * (0.65 + rnd(i + 60) * 0.7), t: (rnd(i + 13) - 0.5) * 0.05, d: 0.55 + rnd(i + 31) * 0.45 })
  }
  const H = new Float32Array(IW * IH), ring = new Float32Array(IW * IH), pit = new Float32Array(IW * IH)
  const ARCS = 13
  for (let x = 0; x < IW; x++) {
    const u0 = x / IW
    // the collarette: a scalloped ridge, arches meeting in points
    const arc = u0 * ARCS + (noise(u0 * 9, 3, 9, 21) - 0.5) * 1.1
    const af = arc - Math.floor(arc), id = ((Math.floor(arc) % ARCS) + ARCS) % ARCS
    const rim = 0.2 + 0.05 * noise(u0 * 7, 1, 7, 22) + (0.05 + 0.1 * h2(id, 4, 23)) * Math.pow(Math.sin(af * Math.PI), 0.65)
    const cusp = Math.min(af, 1 - af) / ARCS
    for (let y = 0; y < IH; y++) {
      const v = y / (IH - 1), k = y * IW + x
      // fibres wander, and lean together into bundles
      let u = u0 + (noise(u0 * 14, v * 3.2, 14, 1) - 0.5) * 0.05 * ss(0.05, 0.5, v) + (noise(u0 * 46, v * 7, 46, 2) - 0.5) * 0.014
      let hole = 0, lip = 0
      for (const h of holes) {
        const dv = (v - h.v) / h.l
        if (dv < -1.5 || dv > 1.5) continue
        let du = u0 - h.u - h.t * dv * 0.4 + (noise(u0 * 60, v * 14, 60, 8) - 0.5) * 0.011; du -= Math.round(du)
        const wide = h.w * 4, a = Math.abs(du)
        if (a > wide) continue
        const w = h.w * Math.pow(Math.max(0, 1 - dv * dv), 0.8)
        u += Math.sign(du) * (Math.max(0, a - w) * (wide / (wide - w)) - a) // bend the fibres round the gap
        if (w > 1e-5) { const q = a / w; hole = Math.max(hole, h.d * ss(1.2, 0.2, q)); lip = Math.max(lip, Math.exp(-(((q - 1.35) / 0.35) ** 2)) * ss(0, 0.5, w / h.w) * h.d) }
      }
      const inner = ss(rim + 0.02, rim - 0.03, v)
      // cords, strands and threads, each a ridge of stretched noise
      const cord = Math.pow(ridge(noise(u * 58, v * 2.6, 58, 3)), 2.2)
      const strand = Math.pow(ridge(noise(u * 150, v * 5 + cord * 0.4, 150, 4)), 1.6)
      const thread = ridge(noise(u * 380, v * 9, 380, 5))
      const fur = noise(u0 * 520, v * 105, 520, 6)
      const fine = Math.pow(ridge(noise(u * 120, v * 3, 120, 7)), 1.5) * 0.6 + ridge(noise(u * 300, v * 5, 300, 9)) * 0.4
      let h = (0.27 + cord * 0.36 + strand * 0.23 + thread * 0.12) * (1 - inner) + (0.18 + fine * 0.42 + v * 0.35) * inner
      // branches running out from the points of the ring
      h += 0.3 * Math.exp(-((cusp / (0.0045 + 0.004 * v)) ** 2)) * ss(0.95, 0.35, v) * (1 - inner)
      const edge = v - rim, wob = 0.022 + 0.034 * noise(u0 * 40, 2, 40, 24)
      const r = Math.exp(-((edge / wob) ** 2)); ring[k] = Math.exp(-((edge / 0.09) ** 2))
      h += r * (0.16 + 0.16 * noise(u0 * 90, v * 20, 90, 25))
      h -= 0.13 * Math.pow(ridge(noise(u0 * 5, v * 8.5, 5, 10)), 9) * ss(0.55, 0.75, v) // furrows left by dilation
      h += lip * 0.2 * (1 - inner)
      const out = hole * (1 - inner) * (1 - r)
      h = h * (1 - out) + (0.03 + strand * 0.17 + cord * 0.16) * out + (fur - 0.5) * 0.09 * (1 - out)
      H[k] = Math.max(0, h); pit[k] = out
    }
  }
  const soft = blur(blur(H, 7), 7), near = blur(H, 2)
  const data = new Uint8Array(IW * IH * 4)
  const mix = (a, b, t) => a + (b - a) * t
  const C = { deep: [20, 4, 3], rust: [92, 17, 6], ember: [164, 66, 20], gold: [226, 150, 58], pale: [250, 214, 150] }
  for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) {
    const k = y * IW + x, v = y / (IH - 1), u = x / IW, h = H[k]
    const ao = Math.min(1.25, Math.max(0.16, 1 + (h - soft[k]) * 2.5 + (h - near[k]) * 1.9))
    const blotch = noise(u * 11, v * 3.5, 11, 14) * 0.65 + noise(u * 31, v * 8, 31, 15) * 0.35
    const warm = Math.min(1, ring[k] * 0.5 + ss(0.45, 0.8, blotch) * 0.6) * ss(1, 0.7, v)
    const fleck = ss(0.8, 0.88, noise(u * 44, v * 12, 44, 16)) * ss(0.35, 0.5, v)
    for (let c = 0; c < 3; c++) {
      let q = mix(C.rust[c], C.ember[c], ss(0.12, 0.6, h))
      q = mix(q, C.gold[c], Math.min(1, warm * ss(0.15, 0.7, h) * 1.1))
      q = mix(q, C.pale[c], ss(0.8, 1.2, h) * 0.45)
      q = mix(q, C.rust[c] * 0.8, fleck * 0.75)
      q = mix(q, C.deep[c], Math.min(1, pit[k] * pit[k] * 0.85 + ss(0.045, 0, v) * 0.85))
      data[k * 4 + c] = Math.max(0, Math.min(255, q * ao))
    }
    data[k * 4 + 3] = Math.min(255, h * 200)
  }
  const t = new THREE.DataTexture(data, IW, IH, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter
  t.generateMipmaps = true; t.needsUpdate = true
  return t
}
