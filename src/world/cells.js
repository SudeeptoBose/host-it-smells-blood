import * as THREE from 'three/webgpu'
import { Fn, If, instancedArray, instanceIndex, hash, uniform, attribute, varyingProperty, cameraPosition, vec2, vec3, vec4, float, mix, smoothstep, dot, normalize, length, sin, exp, sign, max } from 'three/tsl'
import { U, hex, wet, foggy, turn } from './shared.js'

/** Red blood cells that leave the wound and ride the simulated current. */
export class Cells {
  constructor(renderer, fluid, count) {
    this.r = renderer; this.count = count; this.head = 0
    this.from = uniform(0); this.num = uniform(0); this.wound = uniform(new THREE.Vector3()); this.kick = uniform(new THREE.Vector2()); this.spread = uniform(0.06)
    const pos = instancedArray(count, 'vec4'), vel = instancedArray(count, 'vec4')
    this.init = Fn(() => {
      pos.element(instanceIndex).assign(vec4(0, 0, 0, -1)); vel.element(instanceIndex).assign(vec4(0))
    })().compute(count)
    this.step = Fn(() => {
      const pn = pos.element(instanceIndex), vn = vel.element(instanceIndex)
      const p = pn.xyz.toVar(), life = pn.w.toVar(), v = vn.xyz.toVar(), id = float(instanceIndex), dt = fluid.dt
      const uv = vec2(p.x.div(fluid.half.x.mul(2)).add(0.5), float(0.5).sub(p.y.div(fluid.half.y.mul(2))))
      const w = fluid.velNode.sample(uv).level(0).xy
      v.assign(mix(v, vec3(w, sin(U.time.mul(0.7).add(id)).mul(0.07)), float(1).sub(exp(dt.mul(-5)))))
      p.addAssign(v.mul(dt)); life.subAssign(dt.mul(0.11))
      const k = id.sub(this.from).add(count).mod(count)
      If(k.lessThan(this.num), () => {
        const s = instanceIndex.add(U.time.mul(977).toUint().mul(31))
        const r = vec3(hash(s), hash(s.add(7919)), hash(s.add(15731))).sub(0.5)
        p.assign(this.wound.add(r.mul(vec3(2, 2, 3)).mul(this.spread)))
        v.assign(vec3(this.kick.mul(0.35), 0).add(r.mul(1.4)))
        life.assign(float(0.75).add(r.x.mul(0.5)))
      })
      pn.assign(vec4(p, life)); vn.assign(vec4(v, 0))
    })().compute(count)

    // biconcave disc
    const pts = []
    for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI, x = Math.sin(a), e = x * x; pts.push(new THREE.Vector2(x, Math.cos(a) * (0.21 + 0.42 * e - 0.1 * e * e) )) }
    const src = new THREE.LatheGeometry(pts, 18)
    const g = new THREE.InstancedBufferGeometry()
    g.index = src.index; for (const n of ['position', 'normal', 'uv']) g.setAttribute(n, src.attributes[n]); g.instanceCount = count
    const m = new THREE.NodeMaterial(); m.side = THREE.DoubleSide
    const vN = varyingProperty('vec3', 'vCeN'), vW = varyingProperty('vec3', 'vCeW'), vR = varyingProperty('float', 'vCeR')
    const A = pos.toAttribute()
    m.positionNode = Fn(() => {
      const id = float(instanceIndex), h = hash(instanceIndex.add(5))
      const t = U.time.mul(mix(0.4, 1.3, h)).add(id.mul(1.7))
      const size = mix(0.022, 0.05, h.mul(h)).mul(smoothstep(0, 0.2, A.w))
      vN.assign(turn(attribute('normal'), t, t.mul(0.7).add(h.mul(6))))
      const w = turn(attribute('position'), t, t.mul(0.7).add(h.mul(6))).mul(size).add(A.xyz).toVar()
      vW.assign(w); vR.assign(length(attribute('position').xz))
      return w
    })()
    m.fragmentNode = Fn(() => {
      const V = normalize(cameraPosition.sub(vW)), N = normalize(vN).toVar()
      N.assign(N.mul(sign(dot(N, V).add(1e-4))))
      const alb = mix(hex('#8c0508'), hex('#d4181a'), smoothstep(0.2, 0.9, vR))
      return vec4(foggy(wet(N, V, alb, float(0.9), hex('#ff5a3a').mul(0.35)), vW.z), 1)
    })()
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false
    renderer.compute(this.init)
  }

  emit(n, x, y, z, kx, ky, spread = 0.06) { this.num.value = n; this.from.value = this.head; this.head = (this.head + n) % this.count; this.wound.value.set(x, y, z); this.kick.value.set(kx, ky); this.spread.value = spread }
  update() { this.r.compute(this.step); this.num.value = 0 }
}
