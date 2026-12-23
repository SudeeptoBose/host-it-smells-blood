import * as THREE from 'three/webgpu'
import { Fn, Loop, uniform, uniformArray, texture, screenUV, vec2, vec3, vec4, float, dot, exp, length, max, min, smoothstep } from 'three/tsl'
import { U, vol } from './shared.js'

export const TIPS = 10
const VEL = [256, 144], DYE = [960, 540], ITER = 10

/** A real fluid simulation on the plane z = 0. Red channel: blood. Green: what comes out of the animal. */
export class Fluid {
  constructor(renderer) {
    this.r = renderer
    this.half = uniform(new THREE.Vector2(6, 3.4))
    this.dt = uniform(0.016)
    this.a = uniform(new THREE.Vector2()); this.b = uniform(new THREE.Vector2()) // wound, last frame and now
    this.push = uniform(new THREE.Vector2()); this.flow = uniform(0); this.width = uniform(0.1)
    this.tips = uniformArray(Array.from({ length: TIPS }, () => new THREE.Vector4()), 'vec4') // xy, suction, ichor
    this.burst = uniform(new THREE.Vector4()) // xy, strength, radius
    this.clear = uniform(1)

    const rt = ([w, h]) => {
      const t = new THREE.RenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
      t.texture.generateMipmaps = false
      return t
    }
    this.vel = [rt(VEL), rt(VEL)]; this.prs = [rt(VEL), rt(VEL)]; this.dye = [rt(DYE), rt(DYE)]
    this.curl = rt(VEL); this.div = rt(VEL)

    const T = (t) => texture(t.texture)
    const tv = T(this.vel[0]), tc = T(this.curl), td = T(this.div), tp = T(this.prs[0]), ty = T(this.dye[0])
    this.tv = tv; this.tp = tp; this.ty = ty
    this.dyeNode = T(this.dye[0]); this.velNode = T(this.vel[0])
    const uv = screenUV
    const px = (this.px = uniform(new THREE.Vector2(1 / VEL[0], 1 / VEL[1])))
    const cell = this.half.mul(2).mul(px) // world size of a grid cell
    const at = (t, x, y) => t.sample(uv.add(vec2(x, -y).mul(px))) // y is up here, textures run down
    const world = vec2(uv.x.sub(0.5), float(0.5).sub(uv.y)).mul(this.half).mul(2)
    const back = (v) => uv.sub(vec2(v.x, v.y.negate()).mul(this.dt).div(this.half.mul(2)))
    const seg = Fn(() => {
      const p = world.sub(this.a), d = this.b.sub(this.a)
      const h = dot(p, d).div(max(dot(d, d), 1e-6)).clamp(0, 1)
      return length(p.sub(d.mul(h)))
    })

    const quad = (node) => {
      const m = new THREE.NodeMaterial()
      m.fragmentNode = node(); m.depthTest = m.depthWrite = false; m.blending = THREE.NoBlending
      return new THREE.QuadMesh(m)
    }

    this.qCurl = quad(Fn(() => {
      const c = at(tv, 1, 0).y.sub(at(tv, -1, 0).y).div(cell.x).sub(at(tv, 0, 1).x.sub(at(tv, 0, -1).x).div(cell.y)).mul(0.5)
      return vec4(c, 0, 0, 1)
    }))

    this.qVel = quad(Fn(() => {
      const p = world.toVar()
      const v = tv.sample(back(tv.sample(uv).xy)).xy.toVar()
      // keep the small eddies alive
      const c = at(tc, 0, 0).x
      const g = vec2(at(tc, 1, 0).x.abs().sub(at(tc, -1, 0).x.abs()), at(tc, 0, 1).x.abs().sub(at(tc, 0, -1).x.abs()))
      const n = g.div(length(g).add(1e-3))
      v.addAssign(vec2(n.y, n.x.negate()).mul(c).mul(this.dt).mul(0.8).clamp(-0.5, 0.5))
      // slow convection, so nothing ever hangs still
      const q = vol(vec3(p.mul(0.085), U.time.mul(0.014)))
      const q2 = vol(vec3(p.mul(0.085).add(0.5), U.time.mul(0.014).add(0.31)))
      v.addAssign(vec2(q.r.sub(0.5), q2.r.sub(0.47)).mul(this.dt).mul(1.1))
      // the wound drags fluid with it
      const s = seg()
      v.addAssign(this.push.sub(v).mul(exp(s.mul(s).mul(-9))).mul(min(length(this.push).mul(0.5), 0.55)))
      const bp = p.sub(this.burst.xy), bd = length(bp).add(1e-3)
      v.addAssign(bp.div(bd).mul(exp(bd.mul(bd).div(this.burst.w).negate())).mul(this.burst.z))
      Loop({ start: 0, end: TIPS, type: 'int', condition: '<' }, ({ i }) => {
        const k = this.tips.element(i)
        const d = k.xy.sub(p), l = length(d).add(1e-3)
        v.addAssign(d.div(l).mul(k.z).mul(exp(l.mul(-1.9))).mul(smoothstep(0, 0.12, l)).mul(this.dt).mul(7))
      })
      const edge = smoothstep(0, 0.04, min(min(uv.x, uv.x.oneMinus()), min(uv.y, uv.y.oneMinus())))
      return vec4(v.mul(exp(this.dt.mul(-0.55))).mul(edge).mul(this.clear), 0, 1)
    }))

    this.qDiv = quad(Fn(() => {
      const d = at(tv, 1, 0).x.sub(at(tv, -1, 0).x).div(cell.x).add(at(tv, 0, 1).y.sub(at(tv, 0, -1).y).div(cell.y)).mul(0.5)
      return vec4(d, 0, 0, 1)
    }))
    this.qPrs = quad(Fn(() => {
      const w = cell.x.mul(cell.y)
      const s = at(tp, 1, 0).x.add(at(tp, -1, 0).x).add(at(tp, 0, 1).x).add(at(tp, 0, -1).x)
      return vec4(s.sub(td.sample(uv).x.mul(w)).mul(0.25), 0, 0, 1)
    }))
    this.qSub = quad(Fn(() => {
      const g = vec2(at(tp, 1, 0).x.sub(at(tp, -1, 0).x).div(cell.x), at(tp, 0, 1).x.sub(at(tp, 0, -1).x).div(cell.y)).mul(0.5)
      return vec4(tv.sample(uv).xy.sub(g), 0, 1)
    }))

    this.qDye = quad(Fn(() => {
      const p = world.toVar()
      const c = ty.sample(back(tv.sample(uv).xy)).xy.mul(vec2(exp(this.dt.mul(-0.075)), exp(this.dt.mul(-0.16)))).toVar()
      const s = seg()
      const clot = vol(vec3(p.mul(0.9), U.time.mul(0.35))).a.mul(1.5).add(0.25)
      c.x.addAssign(exp(s.mul(s).div(this.width.mul(this.width)).negate()).mul(this.flow).mul(clot).mul(this.dt))
      const bd = length(p.sub(this.burst.xy))
      c.x.addAssign(exp(bd.mul(bd).div(this.burst.w).mul(-2.4).sub(clot)).mul(this.burst.z).mul(0.5))
      Loop({ start: 0, end: TIPS, type: 'int', condition: '<' }, ({ i }) => {
        const k = this.tips.element(i)
        const l = length(k.xy.sub(p)), g = exp(l.mul(l).mul(-26))
        c.x.mulAssign(exp(g.mul(k.z).mul(this.dt).mul(-2.6)))
        c.y.addAssign(exp(l.mul(l).mul(-150)).mul(k.w).mul(this.dt))
      })
      return vec4(min(c, 4).mul(this.clear), 0, 1)
    }))
  }

  /** Turn the grid on its side for tall screens, so the cells stay square. */
  fit(aspect) {
    const tall = aspect < 1
    if (tall === !!this.tall) return
    this.tall = tall
    const [a, b] = tall ? [1, 0] : [0, 1]
    for (const t of [...this.vel, ...this.prs, this.curl, this.div]) t.setSize(VEL[a], VEL[b])
    for (const t of this.dye) t.setSize(DYE[a], DYE[b])
    this.px.value.set(1 / VEL[a], 1 / VEL[b]); this.clear.value = 0
  }

  pass(q, target) { this.r.setRenderTarget(target); q.render(this.r) }

  step(dt) {
    const { r, vel, prs, dye } = this
    this.dt.value = Math.min(dt, 1 / 40)
    const old = r.getRenderTarget(), auto = r.autoClear, tm = r.toneMapping
    r.autoClear = false; r.toneMapping = THREE.NoToneMapping
    const swap = (p, ...nodes) => { p.reverse(); nodes.forEach((n) => { n.value = p[0].texture }) }
    this.pass(this.qCurl, this.curl)
    this.pass(this.qVel, vel[1]); swap(vel, this.tv)
    this.pass(this.qDiv, this.div)
    for (let i = 0; i < ITER; i++) { this.pass(this.qPrs, prs[1]); swap(prs, this.tp) }
    this.pass(this.qSub, vel[1]); swap(vel, this.tv, this.velNode)
    this.pass(this.qDye, dye[1]); swap(dye, this.ty, this.dyeNode)
    r.setRenderTarget(old); r.autoClear = auto; r.toneMapping = tm
    this.a.value.copy(this.b.value)
    this.burst.value.z = 0
    this.clear.value = 1
  }

  splash(x, y, k, radius) { this.burst.value.set(x, y, k, radius) }
}
