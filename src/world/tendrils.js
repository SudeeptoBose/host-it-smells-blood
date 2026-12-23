import * as THREE from 'three/webgpu'
import {
  Fn, attribute, instanceIndex, textureLoad, ivec2, int, float, varyingProperty, cameraPosition, vec3, vec4,
  mix, smoothstep, dot, normalize, pow, sin, cos, cross, floor, fract, max, sign, exp, abs, hash,
} from 'three/tsl'
import { U, vol, hex, wet, foggy, bump, clamp, ss } from './shared.js'
import { TIPS } from './fluid.js'

export const ROWS = 46, NODES = 40
const rnd = (i) => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x) }

/** Muscular ropes. Each one picks a scent, reaches it, drinks, and passes the gulp down to the body. */
export class Tendrils {
  constructor() {
    const n = ROWS * NODES
    this.P = new Float32Array(n * 4); this.Q = new Float32Array(n * 3); this.F = new Float32Array(n * 4)
    const tex = (d) => { const t = new THREE.DataTexture(d, NODES, ROWS, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; return t }
    this.tp = tex(this.P); this.tf = tex(this.F)
    this.rows = Array.from({ length: ROWS }, (_, i) => {
      // roots ring the back and sides of the body, never the face
      const z = -0.92 + 1.18 * ((i * 0.618) % 1), g = i * 2.39996, r = Math.sqrt(1 - z * z)
      const thick = i % 3 === 0
      return {
        dir: new THREE.Vector3(r * Math.cos(g), r * Math.sin(g), z), root: new THREE.Vector3(), out: new THREE.Vector3(),
        rad: thick ? 0.11 + rnd(i) * 0.085 : 0.026 + rnd(i) * 0.045, base: (thick ? 3.9 : 3.2) + rnd(i + 50) * 2, len: 0.1,
        target: null, latched: false, rest: rnd(i + 9) * 2, sip: 0, gulp: 0, ph: rnd(i + 77) * 6.28, order: (i * 17) % ROWS, turn: i % 2 ? 1 : -1, on: 0,
      }
    })
    this.seeded = false
    this.group = new THREE.Group()
    this.mesh()
  }

  mesh() {
    const node = (t, x, row) => textureLoad(t, ivec2(x.clamp(0, NODES - 1), row))
    const src = new THREE.PlaneGeometry(1, 1, 16, 170)
    const g = new THREE.InstancedBufferGeometry()
    g.index = src.index; g.setAttribute('position', src.attributes.position); g.setAttribute('uv', src.attributes.uv); g.instanceCount = ROWS
    const m = new THREE.NodeMaterial(); m.side = THREE.DoubleSide
    const vN = varyingProperty('vec3', 'vTeN'), vW = varyingProperty('vec3', 'vTeW'), vQ = varyingProperty('vec4', 'vTeQ'), vR = varyingProperty('vec4', 'vTeR')
    m.positionNode = Fn(() => {
      const u = attribute('uv'), row = int(instanceIndex), id = float(instanceIndex)
      const v = u.y, an = u.x.mul(Math.PI * 2)
      const x = v.mul(NODES - 1).clamp(0, NODES - 1.001).toVar(), i = int(floor(x)).toVar(), f = fract(x).toVar()
      const p0 = node(this.tp, i.sub(1), row).toVar(), p1 = node(this.tp, i, row).toVar(), p2 = node(this.tp, i.add(1), row).toVar(), p3 = node(this.tp, i.add(2), row).toVar()
      const c1 = p2.sub(p0).mul(0.5), c2 = p0.mul(2).sub(p1.mul(5)).add(p2.mul(4)).sub(p3).mul(0.5), c3 = p1.sub(p2).mul(3).add(p3).sub(p0).mul(0.5)
      const c = c3.mul(f).add(c2).mul(f).add(c1).mul(f).add(p1).toVar()
      const T = normalize(c3.mul(3).mul(f).add(c2.mul(2)).mul(f).add(c1).xyz.add(vec3(0, 0, 1e-5))).toVar()
      const F = mix(node(this.tf, i, row), node(this.tf, i.add(1), row), f).toVar() // xyz: carried normal, w: radius
      const X = normalize(F.xyz.sub(T.mul(dot(F.xyz, T)))).toVar(), Y = cross(T, X)
      const gulp = c.w.clamp(0, 1.4)
      const ca = cos(an), sa = sin(an)
      const n = vol(vec3(ca.mul(0.16).add(id.mul(0.37)), v.mul(2.3), sa.mul(0.16)))
      const taper = pow(float(1).sub(v), 0.72).mul(0.93).add(0.07).add(exp(v.mul(-26)).mul(1.1))
      // a row of suckers along the underside
      const beads = v.mul(46), bf = fract(beads).sub(0.5)
      const under = smoothstep(0.45, 0.95, ca).mul(smoothstep(0.08, 0.2, v)).mul(smoothstep(1, 0.8, v))
      const cup = exp(bf.mul(bf).mul(-26)).sub(exp(bf.mul(bf).mul(-120)).mul(0.65)).mul(under)
      const tip = smoothstep(1, 0.985, v)
      const rad = F.w.mul(taper).mul(n.r.sub(0.5).mul(0.7).add(1).add(sin(v.mul(210)).mul(0.035)).add(cup.mul(0.5))).mul(gulp.mul(0.8).add(1)).add(gulp.mul(0.02)).mul(tip)
      const nn = X.mul(ca).add(Y.mul(sa)).toVar()
      const w = c.xyz.add(nn.mul(rad)).toVar()
      vN.assign(normalize(nn.sub(T.mul(bf.mul(under).mul(-1.1))))); vW.assign(w)
      vQ.assign(vec4(v, gulp, cup, under)); vR.assign(vec4(ca, sa, id, 0))
      return w
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)).toVar(), N0 = normalize(vN).toVar()
      N0.assign(N0.mul(sign(dot(N0, V).add(1e-4))))
      const v = vQ.x, gulp = vQ.y
      const q = vec3(vR.x.mul(0.3).add(vR.z.mul(0.37)), v.mul(3.2), vR.y.mul(0.3)).toVar()
      const N = bump(N0, q.mul(1.7), 0.75)
      const n = vol(q).toVar()
      const vein = pow(float(1).sub(abs(n.r.sub(0.5)).mul(10).clamp(0, 1)), 2)
      const alb = mix(hex('#150910'), hex('#3b1119'), n.a).toVar()
      alb.assign(mix(alb, hex('#8e1019'), max(smoothstep(0.55, 1, v).mul(0.85), vein.mul(0.5))))
      alb.assign(mix(alb, hex('#c9837a'), max(vQ.z, 0).mul(0.75).add(vQ.w.mul(0.12))))
      alb.assign(mix(alb, hex('#c01016'), gulp.mul(0.6).clamp(0, 0.8)))
      const nv = max(dot(N0, V), 0)
      const col = wet(N, V, alb, float(1.15), hex('#ff2c18').mul(U.foul.mul(0.35).add(0.1).add(gulp.mul(0.8))))
      col.addAssign(hex('#ff2010').mul(gulp).mul(nv).mul(0.35))
      return vec4(foggy(col, vW.z), 1)
    })()
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false
    this.group.add(mesh)
  }

  /** b: body {pos, scale, q}, scents: [{x,y,z,amount}], wound: position, o: { hunters, grown, grab, all } */
  update(dt, t, b, scents, wound, o, fluid) {
    const { P, Q, F } = this, h = Math.min(dt, 1 / 30), keep = Math.exp(-h * 3.1)
    let drunk = 0, held = 0, slot = 0
    const tips = fluid.tips.array
    for (const k of tips) k.z = k.w = 0
    for (const s of scents) s.taken = 0
    for (let r = 0; r < ROWS; r++) {
      const R = this.rows[r], o0 = r * NODES
      R.on += ((R.order < o.grown * ROWS ? 1 : 0) - R.on) * (1 - Math.exp(-dt * 1.6))
      R.out.copy(R.dir).applyQuaternion(b.q)
      R.root.copy(R.out).multiplyScalar(0.86 * b.scale).add(b.pos)
      const T = o0 + NODES - 1, tx = P[T * 4], ty = P[T * 4 + 1], tz = P[T * 4 + 2]

      // choose something to go for
      R.rest -= dt
      const hunts = R.order < o.hunters * ROWS && R.on > 0.5
      let goal = null, best = 1e9
      if (hunts && R.rest <= 0) {
        for (const s of scents) {
          if (s.taken > 2 || s.age < 0.35) continue
          const d = Math.hypot(s.x - tx, s.y - ty, s.z - tz) / (0.35 + s.amount) + s.taken * 1.5 + (s === R.target ? -1.2 : 0)
          if (d < best) { best = d; goal = s }
        }
        if (o.grab && (o.all || r % 3 === 0 || !goal)) goal = wound
      }
      R.target = goal
      if (goal && goal !== wound) goal.taken++
      if (goal !== wound) R.latched = false
      const gd = goal ? Math.hypot(goal.x - tx, goal.y - ty, goal.z - tz) : 9
      const rootd = goal ? Math.hypot(goal.x - R.root.x, goal.y - R.root.y, goal.z - R.root.z) : 0
      const want = Math.max(0.05, (goal ? clamp(rootd * 1.16 + 0.35, R.base * 0.7, 10) : R.base) * R.on * b.scale)
      R.len += (want - R.len) * (1 - Math.exp(-dt * (goal ? 2.6 : 1.1)))
      const seg = R.len / (NODES - 1)

      // drinking
      R.gulp *= Math.exp(-dt * 7)
      if (goal && gd < (goal === wound ? 0.42 : 0.24)) {
        if (goal === wound) { R.latched = true; held++; drunk += dt * 0.35 }
        else { const k = Math.min(goal.amount, dt * 0.55); goal.amount -= k; drunk += k }
        R.sip -= dt
        if (R.sip <= 0) { R.sip = 0.38 + rnd(r + Math.floor(t)) * 0.3; R.gulp = 1.25; this.onGulp?.() }
        if (slot < TIPS) { const k = tips[slot++]; k.x = tx; k.y = ty; k.z = 1; k.w = 0.55 }
      } else if (goal && gd < 1.6 && slot < TIPS) { const k = tips[slot++]; k.x = tx; k.y = ty; k.z = 0.3; k.w = 0.12 }

      const drive = goal ? 1 : 0, sp = 0.9 + o.mood * 0.9
      for (let i = 0; i < NODES; i++) {
        const a = (o0 + i) * 4, q = (o0 + i) * 3, v = i / (NODES - 1)
        if (!this.seeded) { for (let c = 0; c < 3; c++) P[a + c] = Q[q + c] = R.root.getComponent(c) + R.out.getComponent(c) * seg * i }
        if (i === 0) { P[a] = R.root.x; P[a + 1] = R.root.y; P[a + 2] = R.root.z; continue }
        const x = P[a], y = P[a + 1], z = P[a + 2]
        const lead = 15 * Math.exp(-i * 0.34)
        // slithering: a wave that runs outward, in the rope's own plane
        const wv = Math.sin(v * 9 * R.turn - t * 2.1 * sp + R.ph) * (1.6 + 1.4 * v), wu = Math.cos(v * 6.5 - t * 1.5 * sp + R.ph * 1.7) * (1.3 + v)
        const idle = 1 - drive * 0.55
        let ax = R.out.x * lead + wv * -R.out.y * idle + Math.sin(y * 0.9 + t * 0.4 + R.ph) * 0.8 + R.out.x * 0.9 * (1 - drive)
        let ay = R.out.y * lead + wv * R.out.x * idle + Math.cos(x * 0.8 - t * 0.35 + R.ph) * 0.8 + R.out.y * 0.9 * (1 - drive)
        let az = R.out.z * lead + wu * idle + (0.55 + o.mood * 0.6) * v
        if (goal) {
          const w = v * v * v * (R.latched ? 12 : 7) * sp, d = Math.max(gd, 0.25)
          ax += ((goal.x - tx) / d) * w; ay += ((goal.y - ty) / d) * w; az += ((goal.z - tz) / d) * w
        }
        const k = goal ? Math.exp(-h * (3.1 + 5 * v * ss(1.5, 0.1, gd))) : keep
        P[a] = x + clamp((x - Q[q]) * k, -0.3, 0.3) + ax * h * h; P[a + 1] = y + clamp((y - Q[q + 1]) * k, -0.3, 0.3) + ay * h * h; P[a + 2] = z + clamp((z - Q[q + 2]) * k, -0.3, 0.3) + az * h * h
        Q[q] = x; Q[q + 1] = y; Q[q + 2] = z
        // coil round what it caught
        if (R.latched) {
          const j = NODES - 1 - i
          if (j < 13) {
            const th = R.ph + j * 0.52 * R.turn, cr = 0.17 + j * 0.012, m = 0.3 * (1 - j / 13)
            P[a] += (goal.x + Math.cos(th) * cr - P[a]) * m; P[a + 1] += (goal.y + Math.sin(th) * cr - P[a + 1]) * m; P[a + 2] += (goal.z + Math.sin(th * 0.5 + r) * 0.12 - P[a + 2]) * m
          }
        }
      }
      // hold the length: tip to root, then root to tip so it never detaches
      const fix = (i, j, wi, wj, rest, only) => {
        const a = (o0 + i) * 4, c = (o0 + j) * 4
        const dx = P[c] - P[a], dy = P[c + 1] - P[a + 1], dz = P[c + 2] - P[a + 2], l = Math.hypot(dx, dy, dz) || 1e-5
        if (only && l > rest) return
        const e = (l - rest) / l
        P[a] += dx * e * wi; P[a + 1] += dy * e * wi; P[a + 2] += dz * e * wi; P[c] -= dx * e * wj; P[c + 1] -= dy * e * wj; P[c + 2] -= dz * e * wj
      }
      for (let it = 0; it < 3; it++) {
        for (let i = NODES - 2; i > 0; i--) fix(i, i + 1, 0.5, 0.5, seg)
        for (let i = 1; i < NODES - 2; i++) fix(i, i + 2, 0.25, 0.25, seg * 1.86, true) // no kinks
        for (let i = 0; i < NODES - 1; i++) fix(i, i + 1, i ? 0.5 : 0, i ? 0.5 : 1, seg)
      }
      // a hunting tip goes where it wants, and the rest of the rope is dragged after it
      if (goal) {
        R.speed = Math.min((R.speed || 0) + dt * 6, 2.6 + o.mood * 3)
        const d = Math.max(gd, 1e-3), go = Math.min(d, R.speed * dt * ss(-0.1, 0.9, d)), sw = Math.sin(t * 5 * sp + R.ph) * 0.35 * Math.min(1, d) * dt
        const hx = tx + ((goal.x - tx) / d) * go - ((goal.y - ty) / d) * sw * 3, hy = ty + ((goal.y - ty) / d) * go + ((goal.x - tx) / d) * sw * 3, hz = tz + ((goal.z - tz) / d) * go
        for (let it = 0; it < 2; it++) {
          P[T * 4] = hx; P[T * 4 + 1] = hy; P[T * 4 + 2] = hz
          for (let i = NODES - 2; i > 0; i--) fix(i, i + 1, 1, 0, seg)
          for (let i = 0; i < NODES - 1; i++) fix(i, i + 1, 0, 1, seg)
        }
      } else R.speed = 0
      const rr = b.scale * 1.12
      for (let i = 4; i < NODES; i++) {
        const a = (o0 + i) * 4, dx = P[a] - b.pos.x, dy = P[a + 1] - b.pos.y, dz = P[a + 2] - b.pos.z, d = Math.hypot(dx, dy, dz)
        if (d < rr && d > 1e-3) { const e = (rr / d - 1) * 0.5; P[a] += dx * e; P[a + 1] += dy * e; P[a + 2] += dz * e }
        // keep clear of the face, so the eye always has a view
        const ex = P[a] - b.eye.x, ey = P[a + 1] - b.eye.y, ed = Math.hypot(ex, ey) + 1e-3, er = b.scale * b.clear
        if (P[a + 2] > b.pos.z && ed < er) { const e = (er / ed - 1) * 0.16 * (goal ? Math.min(1, (NODES - 1 - i) / 9) : 1); P[a] += ex * e; P[a + 1] += ey * e }
      }
      for (let i = 0; i < NODES - 1; i++) fix(i, i + 1, 0, 1, seg)

      // gulps travel from tip to root; frames are carried along so the skin never twists
      const sh = Math.min(1, dt * 26)
      for (let i = 0; i < NODES - 1; i++) { const a = (o0 + i) * 4; P[a + 3] += (P[a + 7] - P[a + 3]) * sh; P[a + 3] *= 0.9985 }
      P[T * 4 + 3] = R.gulp
      let nx = -R.out.y, ny = R.out.x, nz = 0.35
      for (let i = 0; i < NODES; i++) {
        const a = (o0 + Math.min(i, NODES - 2)) * 4, dx = P[a + 4] - P[a], dy = P[a + 5] - P[a + 1], dz = P[a + 6] - P[a + 2], l = Math.hypot(dx, dy, dz) || 1
        const d = (nx * dx + ny * dy + nz * dz) / (l * l)
        nx -= dx * d; ny -= dy * d; nz -= dz * d
        const m = Math.hypot(nx, ny, nz) || 1; nx /= m; ny /= m; nz /= m
        const f = (o0 + i) * 4; F[f] = nx; F[f + 1] = ny; F[f + 2] = nz; F[f + 3] = R.rad * b.scale * R.on
      }
    }
    this.seeded = true
    this.tp.needsUpdate = this.tf.needsUpdate = true
    this.held = held
    return drunk
  }

  /** Everything lets go and recoils. */
  scatter(x, y, k) {
    for (let r = 0; r < ROWS; r++) {
      const R = this.rows[r]; if (R.latched || k > 1) R.rest = 1.6 + rnd(r) * 1.8
      R.latched = false
      for (let i = 4; i < NODES; i++) {
        const q = (r * NODES + i) * 3, a = (r * NODES + i) * 4, dx = this.P[a] - x, dy = this.P[a + 1] - y, d = Math.hypot(dx, dy) + 0.2
        const s = (0.16 * k * (i / NODES)) / (d + 0.5); this.Q[q] -= dx / d * s; this.Q[q + 1] -= dy / d * s; this.Q[q + 2] += s * 0.7
      }
    }
  }
}
