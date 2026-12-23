import * as THREE from 'three/webgpu'
import {
  Fn, attribute, instanceIndex, textureLoad, ivec2, int, varyingProperty, cameraPosition, vec2, vec3, vec4, float,
  mix, smoothstep, exp, dot, normalize, length, pow, abs, sin, cos, max, cross, sign, acos, atan, hash, texture, fwidth, fract, If, Loop, Break, min,
} from 'three/tsl'
import { createIris, IW, IH } from './iris.js'
import { U, vol, hex, wet, foggy, bump, turn, env } from './shared.js'

const irisTex = createIris()
// The front of the eye, in eyeball radii, built like a real one: the white is cut open at the limbus (RIM, radians),
// the iris is a flat disc set back inside the cut, and the cornea is a separate clear dome with nothing under it but air.
const RIM = 0.5, DISC = 0.452, TOP = 0.835, FLOOR = 0.785, RELIEF = 0.105
const DOME_Z = 0.76, DOME = Math.hypot(Math.sin(RIM), Math.cos(RIM) - DOME_Z)
/** Eyeball with the socket for the iris. uv.x: 0 at the pupil, 1 at the cut, more on the white. */
function ballGeo(seg, rows) {
  const rings = [[0, TOP, 0], [DISC / 2, TOP, 0.47], [DISC, TOP, 0.94]]
  for (let j = 0; j <= rows; j++) { const t = RIM + (Math.PI - RIM) * j / rows; rings.push([Math.sin(t), Math.cos(t), t / RIM]) }
  return lathe(rings, seg)
}
function corneaGeo(seg, rows) {
  const end = Math.acos((Math.cos(RIM) - DOME_Z) / DOME), rings = []
  for (let j = 0; j <= rows; j++) { const t = end * j / rows; rings.push([Math.sin(t) * DOME, DOME_Z + Math.cos(t) * DOME, j / rows]) }
  return lathe(rings, seg)
}
function lathe(rings, seg) {
  const pos = [], uv = [], idx = [], w = seg + 1
  rings.forEach(([r, z, x]) => { for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2; pos.push(Math.cos(a) * r, Math.sin(a) * r, z); uv.push(x, i / seg) } })
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < seg; i++) { const k = j * w + i; idx.push(k, k + w, k + 1, k + 1, k + w, k + w + 1) }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx)
  return g
}
const unturn = (v, yaw, pitch) => {
  const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch)
  const z = v.z.mul(cy).add(v.x.mul(sy))
  return vec3(v.x.mul(cy).sub(v.z.mul(sy)), v.y.mul(cp).sub(z.mul(sp)), z.mul(cp).add(v.y.mul(sp)))
}
const SLIT = 0.98 // half height of the opening, radians

/** Skin as a function of two angles. a: round from the slit, b: up. Opening it parts the skin instead of cutting it. */
const skin = (a, b, seed, open) => {
  const aa = abs(a), s = sign(a)
  const h = max(float(1).sub(pow(b.div(SLIT), 2)), 0)
  const zone = smoothstep(SLIT + 0.1, SLIT - 0.35, abs(b))
  const a2 = a.add(s.mul(open).mul(0.64).mul(pow(h, 0.7)).mul(pow(max(float(1).sub(aa.div(2.4)), 0), 2)))
  const dir = (q) => vec3(sin(q).mul(cos(b)), sin(b), cos(q).mul(cos(b)))
  const d0 = dir(a)
  const n1 = vol(d0.mul(0.31).add(seed).add(vec3(0, U.time.mul(0.012), 0)))
  const n2 = vol(d0.mul(0.74).add(seed.mul(1.7)))
  const near = exp(aa.mul(-3.6)).mul(zone)
  const r = float(1).add(n1.r.sub(0.5).mul(0.62))
    .add(smoothstep(0.02, 0.3, n2.b).mul(0.075)).add(n2.a.sub(0.5).mul(0.09))
    .add(exp(pow(aa.sub(0.17).div(0.1), 2).negate()).mul(zone).mul(open.mul(0.09).add(0.1)))
    .add(sin(b.mul(38).add(n1.r.mul(14)).add(s)).mul(0.024).mul(near))
    .sub(exp(pow(aa.div(0.06), 2).negate()).mul(zone).mul(0.34))
    .mul(sin(U.time.mul(1.3).add(seed.mul(40))).mul(0.014).add(1)).add(U.beat.mul(0.018))
  // never thinner than the eyeball underneath, or it shows through the cheek
  const d = dir(a2).toVar(), k = mix(-0.36, 0.2, smoothstep(0, 0.6, open))
  const ball = d.z.mul(k).add(float(0.64).sub(k.mul(k).mul(d.z.mul(d.z).oneMinus())).sqrt()).add(0.035)
  return d.mul(mix(r, max(r, ball.add(n2.a.mul(0.07))), smoothstep(0.05, 0.15, aa)))
}

/** Grid of (a, b) with the seam at the slit left open. */
function skinGrid(cols, rows) {
  const pos = [], idx = [], side = cols / 2
  for (const s of [-1, 1]) {
    const o = pos.length / 3
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= side; i++) pos.push(s * (0.002 + (Math.PI - 0.002) * Math.pow(i / side, 1.7)), (j / rows - 0.5) * Math.PI * 0.9995, 0)
    for (let j = 0; j < rows; j++) for (let i = 0; i < side; i++) {
      const k = o + j * (side + 1) + i, w = side + 1
      s > 0 ? idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w) : idx.push(k, k + w, k + 1, k + 1, k + w, k + w + 1)
    }
  }
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx)
  return g
}
function instanced(geo, n) {
  const g = new THREE.InstancedBufferGeometry()
  g.index = geo.index; g.setAttribute('position', geo.attributes.position); g.setAttribute('uv', geo.attributes.uv)
  g.instanceCount = n
  return g
}

/** One or many flesh orbs, each with a slit, an eye behind it, spikes and (up close) teeth. */
export class Eyes {
  constructor(max_, { cols, rows, spikes, teeth, id }) {
    this.max = max_
    this.data = new Float32Array(max_ * 4 * 3)
    this.tex = new THREE.DataTexture(this.data, max_, 3, THREE.RGBAFormat, THREE.FloatType)
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter
    this.group = new THREE.Group()
    this.id = id
    const D = (i, row) => textureLoad(this.tex, ivec2(i, row))
    this.parts = []
    const add = (geo, mat, per) => {
      const m = new THREE.Mesh(geo, mat); m.frustumCulled = false
      this.group.add(m); this.parts.push([geo, per])
    }
    add(skinGrid(cols, rows), this.skinMat(D), 1)
    const fine = cols > 100 ? 2 : 1
    add(instanced(ballGeo(64 * fine, 26 * fine), 1), this.ballMat(D), 1)
    add(instanced(corneaGeo(48 * fine, 14 * fine), 1), this.corneaMat(D), 1)
    if (spikes) add(instanced(new THREE.PlaneGeometry(1, 1, 9, 12), spikes), this.spikeMat(D, spikes), spikes)
    if (teeth) add(instanced(new THREE.PlaneGeometry(1, 1, 9, 10), teeth), this.toothMat(D, teeth), teeth)
    this.count = 0
  }

  set count(n) { this.n = n; this.group.visible = n > 0; this.parts.forEach(([g, per]) => { g.instanceCount = Math.max(1, n) * per }) }
  set(i, x, y, z, s, yaw, pitch, roll, open, gy, gp, dil, seed) {
    this.data.set([x, y, z, s], i * 4); this.data.set([yaw, pitch, roll, open], (this.max + i) * 4); this.data.set([gy, gp, dil, seed], (this.max * 2 + i) * 4)
  }
  flush() { this.tex.needsUpdate = true }
  v(type, name) { return varyingProperty(type, name + this.id) }

  skinMat(D) {
    const m = new THREE.NodeMaterial(); m.side = THREE.DoubleSide
    const vN = this.v('vec3', 'vSkN'), vW = this.v('vec3', 'vSkW'), vO = this.v('vec3', 'vSkO'), vA = this.v('vec4', 'vSkA')
    m.positionNode = Fn(() => {
      const i = int(instanceIndex), A = D(i, 0).toVar(), B = D(i, 1).toVar(), C = D(i, 2).toVar()
      const ab = attribute('position'), a = ab.x.toVar(), b = ab.y.toVar(), seed = C.w.toVar(), open = B.w.toVar()
      const P = Fn(([x, y]) => skin(x, y, seed, open))
      const p = P(a, b).toVar(), e = 0.011, s = sign(a)
      const n = cross(P(a.add(s.mul(e)), b).sub(p).mul(s), P(a, b.add(e)).sub(p)).toVar()
      n.assign(normalize(n.add(p.mul(1e-6))))
      vN.assign(turn(n, B.x, B.y, B.z))
      const w = turn(p, B.x, B.y, B.z).mul(A.w).add(A.xyz).toVar()
      vW.assign(w)
      vO.assign(vec3(sin(a).mul(cos(b)), sin(b), cos(a).mul(cos(b))))
      vA.assign(vec4(a, b, length(p), seed))
      return w
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)).toVar()
      const N0 = normalize(vN).toVar()
      N0.assign(N0.mul(sign(dot(N0, V).add(1e-4))))
      const q = vO.add(vA.w).toVar()
      const N = bump(N0, q.mul(1.9), 1.5).toVar()
      const n1 = vol(q.mul(0.74).add(vA.w.mul(0.7))).toVar(), n2 = vol(q.mul(2.3)).toVar()
      const aa = abs(vA.x), zone = smoothstep(SLIT + 0.12, SLIT - 0.3, abs(vA.y))
      const lip = exp(aa.mul(-6.5)).mul(zone).toVar()
      const inner = smoothstep(0.11, 0.03, aa).mul(zone)
      const crease = smoothstep(0.16, 0.0, n1.b).toVar()
      const vein = pow(float(1).sub(abs(n1.r.mul(0.6).add(n2.r.mul(0.4)).sub(0.5)).mul(11).clamp(0, 1)), 2)
      const alb = mix(hex('#170a10'), hex('#3a1218'), n2.r.mul(n1.a).mul(1.6)).toVar()
      alb.assign(mix(alb, hex('#7d0d14'), crease.mul(0.75)))
      alb.assign(mix(alb, hex('#a5131b'), vein.mul(0.42)))
      alb.assign(mix(alb, hex('#b8141c'), lip.mul(0.85)))
      alb.assign(mix(alb, hex('#5c0208'), inner))
      const occ = smoothstep(0.62, 1.05, vA.z).mul(0.8).add(0.2)
      const col = wet(N, V, alb.mul(1.15), mix(1, 1.5, lip), hex('#ff2a1a').mul(crease.mul(0.3).add(0.12)).mul(U.foul.mul(0.8).add(0.35))).mul(occ)
      col.addAssign(hex('#ff1c10').mul(crease.mul(0.25).add(vein.mul(0.12))).mul(U.beat).mul(0.5))
      return vec4(foggy(col, vW.z), 1)
    })()
    return m
  }

  ballMat(D) {
    const m = new THREE.NodeMaterial()
    const vN = this.v('vec3', 'vBaN'), vW = this.v('vec3', 'vBaW'), vQ = this.v('vec4', 'vBaQ'), vS = this.v('vec4', 'vBaS'), vG = this.v('vec3', 'vBaG')
    m.positionNode = Fn(() => {
      const i = int(instanceIndex), A = D(i, 0).toVar(), B = D(i, 1).toVar(), C = D(i, 2).toVar()
      const p = attribute('position')
      const n = turn(p, C.x, C.y).toVar()
      const c = turn(vec3(0, 0, mix(-0.36, 0.2, smoothstep(0, 0.6, B.w))), B.x, B.y, B.z)
      const w = c.add(n.mul(0.8)).mul(A.w).add(A.xyz).toVar()
      vN.assign(n); vW.assign(w); vQ.assign(vec4(p, C.z)); vS.assign(vec4(C.w, B.w, n.x, n.y)); vG.assign(vec3(C.xy, attribute('uv').x))
      return w
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)).toVar()
      const q = normalize(vQ.xyz).toVar(), dil = vQ.w
      const P = vQ.xyz.toVar(), N = normalize(turn(q, vG.x, vG.y)).toVar()
      const th = acos(q.z.clamp(-1, 1)).toVar(), ph = atan(q.y, q.x).toVar()
      const seed = vS.x
      // sclera, bloodshot towards the back
      const n = vol(q.mul(0.9).add(seed)).toVar(), nf = vol(q.mul(2.4).add(n.r.mul(0.4))).toVar()
      const v1 = pow(float(1).sub(abs(nf.r.sub(0.5)).mul(13).clamp(0, 1)), 2)
      const v2 = pow(float(1).sub(abs(n.r.sub(0.5)).mul(16).clamp(0, 1)), 2)
      const sore = smoothstep(0.42, 1.0, th)
      const scl = mix(hex('#e3d3b4'), hex('#b0301f'), sore.mul(0.75).add(n.a.mul(0.12))).toVar()
      scl.assign(mix(scl, hex('#8c0509'), max(v1.mul(0.7), v2).mul(sore.mul(0.75).add(0.25))))
      // The iris is not painted on: from the mouth of the socket the view ray is followed down to the tissue
      const x = vG.z.toVar()
      const foot = length(fwidth(P.xy)).div(DISC).toVar()
      const lod = foot.mul(IH / 0.75).max(1).log2().sub(0.35).max(0).toVar()
      const pw = mix(0.1, 0.5, dil).toVar(), ph2 = mix(0.74, 0.62, dil).toVar()
      const iris = vec3(0).toVar()
      const around = seed.mul(7.3).toVar()
      // xy on the disc -> (u, v) on the unrolled iris; v below zero is the open pupil
      const unroll = (xy) => {
        const l = length(xy).max(1e-4), e = xy.div(l)
        const rag = sin(xy.y.atan(xy.x).mul(23).add(seed.mul(40))).mul(0.012).add(sin(xy.y.atan(xy.x).mul(61)).mul(0.012))
        const rp = length(e.div(vec2(pw, ph2))).reciprocal().mul(rag.add(1))
        return vec3(xy.y.atan(xy.x).div(Math.PI * 2).add(around), l.div(DISC).sub(rp).div(float(1).sub(rp)), l.div(DISC))
      }
      const tap = (uvw, soft = 0) => texture(irisTex, vec2(uvw.x, uvw.y.clamp(0.004, 0.996))).level(lod.add(soft))
      const rise = (uvw) => surf(uvw, tap(uvw, 1).a)
      // surface height: relief of the tissue, a gentle cone, and a rounded lip that drops away into the pupil
      const surf = (uvw, a) => float(FLOOR).add(a.sub(0.42).mul(RELIEF).mul(smoothstep(1.02, 0.86, uvw.z)).mul(smoothstep(-0.02, 0.2, uvw.y))).add(uvw.z.oneMinus().mul(0.045))
        .sub(smoothstep(0.09, 0, uvw.y).pow(2).mul(0.05)).sub(smoothstep(0.005, -0.03, uvw.y).mul(0.5))
      If(x.lessThan(0.96), () => {
        const Vl = unturn(V, vG.x, vG.y).toVar()
        const D = Vl.negate().toVar()
        D.z.assign(min(D.z, -0.22))
        const STEPS = 14, ds = float(TOP - FLOOR + 0.2).div(D.z.negate()).div(STEPS).toVar()
        const at = P.toVar()
        Loop({ start: 0, end: STEPS, type: 'int', condition: '<' }, () => {
          If(at.z.lessThan(rise(unroll(at.xy))), () => { Break() })
          at.addAssign(D.mul(ds))
        })
        // close in on the exact point of contact
        const back = ds.mul(0.5).toVar()
        at.subAssign(D.mul(back))
        for (let i = 0; i < 5; i++) {
          back.mulAssign(0.5)
          at.addAssign(D.mul(back).mul(at.z.sub(rise(unroll(at.xy))).sign()))
        }
        const w = unroll(at.xy).toVar(), tex = tap(w).toVar(), here = rise(w).toVar()
        const under = smoothstep(0.02, 0.045, at.z.sub(here).abs()) // slipped beneath the edge of the pupil: nothing there but dark
        // true slope of the relief
        const e = max(foot.mul(0.55), 0.0045).toVar()
        const hx = unroll(at.xy.add(vec2(e, 0))), hy = unroll(at.xy.add(vec2(0, e)))
        const gx = rise(hx).sub(here).div(e), gy = rise(hy).sub(here).div(e)
        const In = normalize(vec3(gx.negate().clamp(-2.5, 2.5), gy.negate().clamp(-2.5, 2.5), 0.85)).toVar()
        const L = normalize(unturn(normalize(vec3(-0.5, 0.85, 0.75)), vG.x, vG.y)).toVar()
        L.z.assign(max(L.z, 0.35))
        // ridges and the ring throw shadows into the crypts
        const shade2 = float(1).toVar()
        for (const k of [0.022, 0.05, 0.09]) {
          const pt = unroll(at.xy.add(L.xy.mul(k)))
          shade2.mulAssign(smoothstep(0.03, -0.012, rise(pt).sub(here.add(L.z.mul(k)))).mul(0.55).add(0.45))
        }
        const dif = max(dot(In, L), 0).mul(shade2).toVar()
        const side = smoothstep(-0.3, 1, dot(at.xy.div(DISC), L.xy.negate())) // the cornea focuses light onto the far side
        const tint = mix(vec3(1), vec3(1.12, 0.72, 0.62), fract(seed.mul(13.7)))
        iris.assign(tex.rgb.mul(tint).mul(dif.mul(1.75).add(0.2)).mul(side.mul(0.75).add(0.75)))
        const Hl = normalize(L.add(Vl))
        iris.addAssign(vec3(1, 0.8, 0.58).mul(pow(max(dot(In, Hl), 0), 26)).mul(shade2).mul(0.16))
        iris.mulAssign(smoothstep(1.04, 0.86, w.z).mul(0.94).add(0.06)) // the root sits in the shadow of the white
        iris.assign(mix(iris, vec3(0.003, 0, 0.001), max(smoothstep(0.1, -0.005, w.y).pow(1.6), under)))
      })
      const isIris = smoothstep(0.955, 0.94, x)
      scl.mulAssign(mix(vec3(0.1, 0.02, 0.015), vec3(1), smoothstep(0.97, 1.09, x))) // the cut edge, stained dark
      const alb = mix(scl, iris, isIris)
      const front = max(N.z, 0)
      const shade = smoothstep(0.1, 0.85, front.add(vS.w.mul(-0.12))).mul(0.85).add(0.15) // lids shadow the edges
      const nv = max(dot(N, V), 0)
      const Rf = N.mul(nv.mul(2)).sub(V)
      const wetN = bump(N, q.mul(1.2), 0.12)
      const H = normalize(V.add(normalize(vec3(-0.42, 0.8, 0.42))))
      const light = mix(vec3(1, 0.98, 0.95), vec3(1.05, 0.5, 0.4), U.foul)
      const col = alb.mul(light).mul(shade).add(iris.mul(isIris).mul(mix(0.12, 0.85, U.foul)).mul(shade)).toVar()
      const dry = smoothstep(0.98, 1.1, x) // the shine over the iris belongs to the cornea
      col.addAssign(env(Rf).mul(pow(nv.oneMinus(), 5).mul(0.6).add(0.04)).mul(shade).mul(dry))
      col.addAssign(vec3(1, 0.95, 0.9).mul(pow(max(dot(wetN, H), 0), 520).mul(5).add(pow(max(dot(wetN, H), 0), 50).mul(0.12))).mul(dry))
      return vec4(foggy(col, vW.z), 1)
    })()
    return m
  }

  /** Clear glass: it only adds what it reflects, and lets everything behind it through. */
  corneaMat(D) {
    const m = new THREE.NodeMaterial()
    m.transparent = true; m.depthWrite = false
    m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor
    const vN = this.v('vec3', 'vCoN'), vW = this.v('vec3', 'vCoW'), vQ = this.v('vec4', 'vCoQ')
    m.positionNode = Fn(() => {
      const i = int(instanceIndex), A = D(i, 0).toVar(), B = D(i, 1).toVar(), C = D(i, 2).toVar()
      const p = attribute('position')
      const c = turn(vec3(0, 0, mix(-0.36, 0.2, smoothstep(0, 0.6, B.w))), B.x, B.y, B.z)
      const w = c.add(turn(p, C.x, C.y).mul(0.8)).mul(A.w).add(A.xyz).toVar()
      vN.assign(turn(p.sub(vec3(0, 0, DOME_Z)).div(DOME), C.x, C.y)); vW.assign(w); vQ.assign(vec4(p, attribute('uv').x))
      return w
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)).toVar(), N = normalize(vN).toVar()
      const nv = max(dot(N, V), 0).toVar(), edge = nv.oneMinus()
      const R = N.mul(nv.mul(2)).sub(V)
      const L = normalize(vec3(-0.42, 0.8, 0.42)), nh = max(dot(bump(N, vQ.xyz.mul(1.1), 0.05), normalize(V.add(L))), 0)
      const F = pow(edge, 3.2).mul(0.85).add(0.035).toVar()
      const col = env(R).mul(F).toVar()
      col.addAssign(vec3(1, 0.95, 0.9).mul(pow(nh, 700).mul(6).add(pow(nh, 60).mul(0.1))))
      // light that entered on one side gathers in the rim on the other
      const far = smoothstep(0.1, 0.95, dot(N, L.negate()).mul(0.5).add(0.5))
      col.addAssign(mix(hex('#ffb26a'), hex('#ff6a30'), U.foul).mul(pow(edge, 2)).mul(far.mul(0.5).add(0.12)))
      const a = F.mul(0.75).add(0.02).add(pow(edge, 5).mul(0.55)).clamp(0, 1) // thickest, so darkest, at the outline
      const fade = smoothstep(1, 0.93, vQ.w) // it grows out of the white without a seam
      return vec4(col.mul(fade), a.mul(fade))
    })()
    return m
  }

  /** The knobbed spikes every virus wears. */
  spikeMat(D, per) {
    const m = new THREE.NodeMaterial(); m.side = THREE.DoubleSide
    const vN = this.v('vec3', 'vSpN'), vW = this.v('vec3', 'vSpW'), vQ = this.v('vec4', 'vSpQ')
    m.positionNode = Fn(() => {
      const i = int(instanceIndex).div(per), k = float(int(instanceIndex).sub(i.mul(per)))
      const A = D(i, 0).toVar(), B = D(i, 1).toVar(), C = D(i, 2).toVar()
      // golden spiral from the back of the head, stopping short of the face
      const z = float(-1).add(k.add(0.5).div(per).mul(1.62)), r = float(1).sub(z.mul(z)).sqrt(), g = k.mul(2.39996)
      const d = vec3(r.mul(cos(g)), r.mul(sin(g)), z).toVar()
      const rnd = hash(k.add(i.mul(131)).add(7)).toVar()
      const base = skin(atan(d.x, d.z), d.y.asin(), C.w, B.w).mul(0.97).toVar()
      const sway = vol(d.mul(0.4).add(vec3(0, U.time.mul(0.05), C.w))).rgb.sub(0.5)
      const ax = normalize(base.add(sway.mul(1.1))).toVar()
      const u = attribute('uv'), v = u.y, an = u.x.mul(Math.PI * 2)
      const X = normalize(cross(ax, vec3(0.31, 0.9, 0.27))), Y = cross(ax, X)
      const len = mix(0.16, 0.42, rnd.mul(rnd))
      const head = smoothstep(0.62, 0.84, v).mul(pow(max(float(1).sub(pow(v.sub(0.84).div(0.16).max(0), 2)), 0), 0.5))
      const rad = mix(0.045, 0.013, smoothstep(0, 0.4, v)).add(head.mul(0.052).mul(cos(an.mul(3)).mul(0.25).add(1)))
      const nn = X.mul(cos(an)).add(Y.mul(sin(an)))
      const p = base.add(ax.mul(v.mul(len))).add(nn.mul(rad)).toVar()
      vN.assign(turn(normalize(nn.add(ax.mul(smoothstep(0.8, 1, v).mul(1.4)))), B.x, B.y, B.z))
      const w = turn(p, B.x, B.y, B.z).mul(A.w).add(A.xyz).toVar()
      vW.assign(w); vQ.assign(vec4(v, rnd, head, 0))
      return w
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)), N = normalize(vN).toVar()
      N.assign(N.mul(sign(dot(N, V).add(1e-4))))
      const alb = mix(hex('#1c0a10'), hex('#a30f18'), smoothstep(0.35, 0.85, vQ.x))
      const col = wet(N, V, alb, float(1.1), hex('#ff3a22').mul(vQ.z).mul(0.5))
      return vec4(foggy(col, vW.z), 1)
    })()
    return m
  }

  toothMat(D, per) {
    const m = new THREE.NodeMaterial(); m.side = THREE.DoubleSide
    const vN = this.v('vec3', 'vToN'), vW = this.v('vec3', 'vToW'), vQ = this.v('vec4', 'vToQ')
    m.positionNode = Fn(() => {
      const i = int(instanceIndex).div(per), k = float(int(instanceIndex).sub(i.mul(per)))
      const A = D(i, 0).toVar(), B = D(i, 1).toVar(), C = D(i, 2).toVar()
      const s = k.mod(2).mul(2).sub(1), row = k.div(2).floor(), half = per / 2
      const r1 = hash(k.add(3)), r2 = hash(k.add(91))
      const b = row.add(s.mul(0.25)).add(r1.sub(0.5).mul(0.5)).add(0.5).div(half).sub(0.5).mul(2 * SLIT * 0.93)
      const mid = float(1).sub(pow(b.div(SLIT), 2)).max(0)
      const base = skin(s.mul(mix(0.075, 0.115, r2)), b, C.w, B.w).toVar()
      const grow = smoothstep(0.04, 0.4, B.w)
      const len = mix(0.12, 0.36, r1.mul(r1)).mul(mid.mul(0.75).add(0.25)).mul(grow).toVar()
      const u = attribute('uv'), v = u.y, an = u.x.mul(Math.PI * 2)
      const ax = normalize(vec3(s.mul(-0.62), b.mul(-0.12).add(r2.sub(0.5).mul(0.35)), 0.72)).toVar()
      const bend = vec3(s.negate(), 0, -0.55).mul(v.mul(v)).mul(len).mul(0.42)
      const X = normalize(cross(ax, vec3(0, 1, 0.1))), Y = cross(ax, X)
      const nn = X.mul(cos(an)).add(Y.mul(sin(an)))
      const rad = pow(float(1).sub(v), 0.8).mul(mix(0.018, 0.036, r1)).mul(grow)
      const p = base.sub(ax.mul(0.03)).add(ax.mul(v.mul(len))).add(bend).add(nn.mul(rad))
      vN.assign(turn(normalize(nn.add(ax.mul(0.15))), B.x, B.y, B.z))
      const w = turn(p, B.x, B.y, B.z).mul(A.w).add(A.xyz).toVar()
      vW.assign(w); vQ.assign(vec4(v, r1, 0, 0))
      return w
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)), N = normalize(vN).toVar()
      N.assign(N.mul(sign(dot(N, V).add(1e-4))))
      const n = vol(vW.mul(1.3)).a
      const alb = mix(hex('#7a0c10'), hex('#efe2c4'), smoothstep(0.05, 0.55, vQ.x.add(n.sub(0.5).mul(0.5))))
      const col = wet(N, V, alb.mul(0.95), float(1.3), hex('#ff8a55').mul(0.12))
      return vec4(foggy(col, vW.z), 1)
    })()
    return m
  }
}
