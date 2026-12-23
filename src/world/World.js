import * as THREE from 'three/webgpu'
import { Fn, pass, screenUV, vec2, vec3, vec4, float, mix, smoothstep, dot, pow, length, normalize, uniform, fract, sin, exp, max, min } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { U, hex, backdrop, vol, clamp, ss } from './shared.js'
import { Fluid } from './fluid.js'
import { Eyes } from './eyes.js'
import { Tendrils } from './tendrils.js'
import { Cells } from './cells.js'

const lerp = THREE.MathUtils.lerp
const CAP = 64
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt))

export class World {
  constructor(renderer, scene, camera, emit) {
    Object.assign(this, { renderer, scene, camera, emit })
    this.t = 0; this.mode = 'bleed'; this.clock = 0; this.fed = 0; this.appetite = 1; this.warm = 3
    this.pointer = new THREE.Vector2(0.25, -0.1); this.pointerOn = false; this.idle = 99; this.hold = false; this.squeeze = 0
    this.mouse = new THREE.Vector3(); this.wound = new THREE.Vector3(1, -0.4, 0); this.woundV = new THREE.Vector2(); this.pull = 0
    this.scents = []; this.walk = 0; this.grip = 0; this.fight = 0; this.calmFor = 0; this.beatPh = 0; this.fear = 0; this.kick = uniform(0)
    this.body = { pos: new THREE.Vector3(0.4, 0.2, -5.5), scale: 0.9, q: new THREE.Quaternion(), yaw: 0, pitch: 0, roll: 0, open: 0 }
    this.gaze = { yaw: 0, pitch: 0, dil: 0.4, dart: 0, dx: 0, dy: 0 }; this.blink = 3; this.lid = 1
    this.look = new THREE.Vector3(); this.tmp = new THREE.Vector3(); this.ray = new THREE.Vector3(); this.eul = new THREE.Euler()
    this.swarm = []; this.split = 0
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches

    const gpu = renderer.backend.isWebGPUBackend
    scene.backgroundNode = vec4(backdrop(screenUV), 1)
    this.fluid = new Fluid(renderer)
    this.beast = new Eyes(1, { cols: 220, rows: 220, spikes: 110, teeth: 96, id: 'A' })
    this.beast.count = 1
    this.eyes = new Eyes(CAP + 8, { cols: 48, rows: 44, spikes: 16, teeth: 0, id: 'B' })
    this.tendrils = new Tendrils()
    this.tendrils.onGulp = () => this.emit('gulp')
    this.cells = new Cells(renderer, this.fluid, gpu ? 2600 : 900)
    scene.add(this.beast.group, this.eyes.group, this.tendrils.group, this.cells.mesh)

    camera.fov = 30; camera.near = 0.1; camera.far = 60; camera.position.set(0, 0, 12); camera.updateProjectionMatrix()
    this.compose()
  }

  compose() {
    const pipe = new THREE.RenderPipeline(this.renderer)
    const p = pass(this.scene, this.camera)
    const tex = p.getTextureNode(), vz = p.getViewZNode()
    this.inv = uniform(new THREE.Matrix3()); this.vz = uniform(new THREE.Vector3())
    this.woundU = uniform(new THREE.Vector4()) // xy, radius, alpha
    this.pale = uniform(0) // in the last scene the pointer is a single healthy cell, and it glows
    this.bloom = bloom(tex, 0.3, 0.6, 1)
    this.bloomK = uniform(0.2)
    const dye = this.fluid.dyeNode, half = this.fluid.half

    pipe.outputNode = Fn(() => {
      const uv = screenUV, c = uv.sub(0.5)
      // where this pixel's ray meets the plane of the blood
      const h = this.inv.mul(vec3(uv.x.mul(2).sub(1), float(1).sub(uv.y.mul(2)), 1)).toVar()
      const w = h.xy.div(h.z).toVar()
      const planeD = dot(this.vz, vec3(w, 1)).negate()
      const over = smoothstep(-0.28, 0.42, vz.negate().sub(planeD)).toVar()
      const duv = vec2(w.x.div(half.x.mul(2)).add(0.5), float(0.5).sub(w.y.div(half.y.mul(2)))).toVar()
      const e = 0.0022
      const d = dye.sample(duv).xy.toVar()
      const gx = dye.sample(duv.add(vec2(e, 0))).x.sub(dye.sample(duv.sub(vec2(e, 0))).x)
      const gy = dye.sample(duv.add(vec2(0, e))).x.sub(dye.sample(duv.sub(vec2(0, e))).x)
      d.mulAssign(over)
      const n = normalize(vec3(gx.negate(), gy, 0.55)).toVar()
      const bend = n.xy.mul(vec2(1, -1)).mul(0.012).mul(min(d.x, 1)) // blood is a lens too
      const ab = c.mul(dot(c, c)).mul(this.kick.mul(0.05).add(0.008))
      const s = vec3(tex.sample(uv.add(bend).sub(ab)).r, tex.sample(uv.add(bend)).g, tex.sample(uv.add(bend).add(ab)).b).toVar()
      // light is absorbed channel by channel: thin blood is pink, deep blood is nearly black
      const T = exp(vec3(0.62, 3.9, 3.4).mul(d.x).negate()).mul(exp(vec3(3.1, 3.5, 3.0).mul(d.y).negate()))
      const lit = n.y.mul(0.5).add(0.62).mul(mix(1, 0.75, U.foul))
      const body = hex('#7c0206').mul(lit).mul(exp(d.x.mul(-2.4)).oneMinus()).mul(exp(d.y.mul(-1.6))).mul(mix(0.55, 0.9, U.foul))
      const gl = pow(max(dot(n, normalize(vec3(-0.42, 0.62, 0.66))), 0), 42).mul(smoothstep(0.35, 1.3, d.x)).mul(0.34)
      const col = s.mul(T).add(body).add(gl).toVar()
      col.addAssign(this.bloom.rgb.mul(this.bloomK))

      // the wound itself: one bead of blood
      const near = length(w.sub(this.woundU.xy)).toVar()
      const halo = exp(near.mul(-2.1)).mul(0.34).add(exp(near.mul(near).mul(-16)).mul(0.55)).mul(U.beat.mul(0.25).add(0.85))
      col.addAssign(vec3(1, 0.8, 0.62).mul(halo).mul(this.pale).mul(this.woundU.w))
      const q = w.sub(this.woundU.xy).div(this.woundU.z).clamp(-1, 1).toVar(), r2 = dot(q, q)
      const bn = vec3(q, max(float(1).sub(r2), 0).sqrt())
      const bead = mix(hex('#4d0003'), hex('#e0151a'), bn.y.mul(0.4).add(bn.z.mul(0.5)).add(0.1))
        .add(pow(max(dot(bn, normalize(vec3(-0.45, 0.62, 0.64))), 0), 60).mul(1.4)).add(pow(bn.z.oneMinus(), 3).mul(vec3(0.5, 0.05, 0.05))).toVar()
      const grain = vol(vec3(q.mul(0.16), U.time.mul(0.05))).a
      const core = smoothstep(0.62, 0.36, length(q.sub(vec2(0.12, -0.08))).add(grain.sub(0.5).mul(0.5)))
      const cell = mix(vec3(1.25, 1.12, 0.95), vec3(0.72, 0.42, 0.5), core.mul(0.75)).mul(bn.y.mul(0.18).add(0.9)).add(pow(bn.z.oneMinus(), 2).mul(vec3(0.5, 0.42, 0.34)))
      bead.assign(mix(bead, cell, this.pale))
      col.assign(mix(col, bead, smoothstep(1, 0.86, r2).mul(this.woundU.w)))

      const vig = smoothstep(1.1, 0.25, length(c.mul(vec2(1, 1.1))).mul(1.25))
      const g = fract(sin(dot(uv.mul(vec2(1271, 911)).add(U.time.fract().mul(17)), vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5)
      col.mulAssign(mix(mix(0.9, 0.45, U.foul), 1, vig))
      col.mulAssign(g.mul(0.055).add(1))
      return vec4(col.mul(U.fade.oneMinus()), 1)
    })()
    this.pipe = pipe
  }

  press(on) {
    if (this.mode === 'host') { if (on) this.poke(); return }
    this.hold = on && this.mode === 'bleed'
  }

  restart() {
    if (this.mode === 'heal') return
    this.mode = 'heal'; this.clock = 0; this.emit('heal')
  }
  reset() {
    this.fed = 0; this.mode = 'bleed'; this.clock = 0; this.scents = []; this.swarm = []; this.eyes.count = 0
    this.beast.count = 1; this.tendrils.group.visible = this.cells.mesh.visible = true
    this.body.pos.set(0.4, 0.2, -5.5); this.body.scale = 0.9; this.body.open = 0; this.pull = this.grip = this.fight = 0; this.calmFor = 0
    this.tendrils.rows.forEach((r) => { r.on = 0; r.len = 0.1; r.latched = false; r.rest = 1 }); this.tendrils.seeded = false
    this.fluid.clear.value = 0; U.foul.value = 0; this.fear = 0; this.stage = 0
    this.emit('start')
  }

  /** Shut one eye, and two open. */
  poke() {
    let hit = null, best = 1e9
    for (const e of this.swarm) { const d = Math.hypot(e.x - this.mouse.x, e.y - this.mouse.y) / e.s; if (d < best && !e.dead) { best = d; hit = e } }
    if (!hit || best > 1.25) return
    this.fluid.splash(hit.x, hit.y, 2.6, 0.12 * hit.s + 0.03)
    this.cells.emit(90, hit.x, hit.y, hit.z + 0.4, 0, 0, 0.12)
    this.kick.value = 0.8
    hit.shut = 1.1
    this.breed(hit); this.emit('pop', this.swarm.length)
  }
  breed(e) {
    const a = Math.random() * 6.28
    this.swarm.push({ x: e.x + Math.cos(a) * 0.1, y: e.y + Math.sin(a) * 0.1, z: e.z, vx: 0, vy: 0, s: e.s * 0.25, seed: Math.random(), shut: 0.5 + Math.random() * 0.8, open: 0, roll: (Math.random() - 0.5) * 2.4, yaw: 0, pitch: 0, dz: Math.random(), next: 2 + Math.random() * 6, size: 0.7 + Math.random() * 0.75 })
    const live = this.swarm.filter((q) => !q.dead)
    if (live.length > CAP) { const o = live.find((q) => q !== e); o.dead = true }
  }

  heart(dt) {
    // lub-dub, and quicker the worse it gets
    const alive = this.mode === 'bleed' || this.mode === 'swallow'
    const rate = alive ? 1.05 + this.fear * 1.35 : this.mode === 'host' ? 0.55 : 0.9
    const p0 = this.beatPh; this.beatPh += dt * rate
    const f = this.beatPh % 1
    if (Math.floor(this.beatPh) > Math.floor(p0)) { this.emit('beat', this.fear); this.spurt = 1 }
    const b = Math.exp(-f * 9) + 0.6 * Math.exp(-Math.max(f - 0.27, 0) * 10) * (f > 0.27 ? 1 : 0)
    U.beat.value = b
    this.spurt = (this.spurt || 0) * Math.exp(-dt * 7)
  }

  pointerWorld(dt) {
    const cam = this.camera
    this.idle += dt
    const free = !this.pointerOn || this.idle > 14
    if (free && this.mode !== 'heal') this.pointer.set(Math.sin(this.t * 0.53 + 0.6) * 0.5, Math.sin(this.t * 0.81) * 0.42) // left alone, it wanders
    this.ray.set(this.pointer.x, this.pointer.y, 0.5).unproject(cam).sub(cam.position).normalize()
    this.mouse.copy(this.ray).multiplyScalar(-cam.position.z / this.ray.z).add(cam.position)
  }

  bleed(dt) {
    const w = this.wound, m = this.mouse, B = this.body
    const held = this.tendrils.held || 0
    this.calmFor -= dt
    const on = this.mode === 'bleed'
    // caught: the wound is dragged toward the mouth, and only shaking tears it loose
    this.grip = damp(this.grip, on && held > 1 ? 1 : 0, held > 1 ? 0.9 : 6, dt)
    this.pull = damp(this.pull, this.mode === 'swallow' ? 1 : this.grip * 0.62, 2, dt)
    const mouthX = B.pos.x, mouthY = B.pos.y
    const gx = lerp(m.x, mouthX, this.pull), gy = lerp(m.y, mouthY, this.pull)
    const ox = w.x, oy = w.y, k = this.jump ? 1 : 1 - Math.exp(-dt * (this.grip > 0.2 ? 7 : 24)); this.jump = false
    w.x += (gx - w.x) * k; w.y += (gy - w.y) * k; w.z = lerp(0, 0.35, this.pull)
    const vx = (w.x - ox) / Math.max(dt, 1e-3), vy = (w.y - oy) / Math.max(dt, 1e-3)
    this.woundV.set(damp(this.woundV.x, vx, 16, dt), damp(this.woundV.y, vy, 16, dt))
    const sp = Math.min(this.woundV.length(), 14)
    const ms = this.lastM ? Math.hypot(m.x - this.lastM.x, m.y - this.lastM.y) : 0
    ;(this.lastM ||= new THREE.Vector2()).set(m.x, m.y)
    if (on) {
      if (held > 1) {
        if (!this.caught && this.grip > 0.3) { this.caught = true; this.fight = 0; this.emit('caught') }
        this.fight = Math.max(0, this.fight + Math.max(0, ms - dt * 2) - dt * 0.5)
        if (this.fight > 11) {
          this.caught = false; this.calmFor = 5.5; this.fight = 0; this.grip = 0; this.pull = 0; this.kick.value = 1
          this.tendrils.scatter(w.x, w.y, 2); this.fluid.splash(w.x, w.y, 4, 0.16); this.cells.emit(220, w.x, w.y, 0, 0, 0, 0.2)
          this.emit('torn')
        }
      } else if (held === 0) this.caught = false
    }
    this.squeeze = damp(this.squeeze, this.hold ? 1 : 0, 9, dt)

    // what leaks out
    const live = on ? 1 : this.mode === 'swallow' ? 1.4 : 0
    const F = this.fluid
    F.b.value.set(w.x, w.y)
    if (this.warm > 0 || !live) F.a.value.copy(F.b.value)
    F.push.value.set(this.woundV.x * 0.55, this.woundV.y * 0.55).clampLength(0, 5)
    F.flow.value = live * Math.min(30, 0.7 + this.spurt * 3 + sp * 4.2 + this.squeeze * (13 + this.spurt * 14) + this.grip * 6)
    F.width.value = 0.07 + this.squeeze * 0.09 + this.spurt * 0.03
    this.owe = (this.owe || 0) + live * dt * (10 + sp * 26 + this.squeeze * 260 + this.spurt * 60)
    const n = Math.min(40, Math.floor(this.owe)); this.owe -= n
    if (n && !this.cells.num.value) this.cells.emit(n, w.x, w.y, 0, this.woundV.x, this.woundV.y, 0.05 + this.squeeze * 0.09)

    // a scent for the animal to follow
    this.walk += sp * dt + dt * (0.25 + this.squeeze * 3)
    if (live && this.walk > 0.42) {
      this.walk = 0
      this.scents.push({ x: w.x, y: w.y, z: 0, amount: 0.3 + this.squeeze * 0.35, age: 0, taken: 0 })
      if (this.scents.length > 34) this.scents.shift()
    }
    for (const s of this.scents) { s.age += dt; s.amount -= dt * 0.016 }
    this.scents = this.scents.filter((s) => s.amount > 0.02)
    const host = this.mode === 'host' || (this.mode === 'heal' && this.swarm.length > 0)
    this.pale.value = host ? 1 : 0
    this.woundU.value.set(w.x, w.y, host ? 0.15 * (1 + U.beat.value * 0.08) : 0.075 * (1 + this.spurt * 0.28 + this.squeeze * 0.35), host ? ss(1.2, 2.6, this.clock) + (this.mode === 'heal' ? 1 : 0) : ss(0, 1, this.t))
  }

  creature(dt) {
    const t = this.t, B = this.body, G = this.gaze, w = this.wound, f = this.fed, end = this.mode === 'swallow' ? ss(0, 2.2, this.clock) : 0
    const near = ss(0.02, 0.5, f)
    const tx = lerp(0.35 + Math.sin(t * 0.23) * 0.5, w.x * 0.22, near), ty = lerp(0.15 + Math.sin(t * 0.31) * 0.25, w.y * 0.16, near)
    B.pos.x = damp(B.pos.x, tx * (1 - end), 0.7, dt); B.pos.y = damp(B.pos.y, ty * (1 - end), 0.7, dt)
    B.pos.z = damp(B.pos.z, lerp(-5.2, -1.45, near) + end * 2.2, 1.1 + end * 3, dt)
    B.scale = damp(B.scale, lerp(0.95, 1.62, ss(0.1, 0.8, f)) + end * 0.25, 1, dt)
    // it turns its face to the wound, and its eye gets there first
    const dx = w.x - B.pos.x, dy = w.y - B.pos.y, dz = 3.1
    const awake = ss(0.3, 0.42, f)
    G.dart -= dt
    if (G.dart < 0) { G.dart = 0.5 + Math.random() * 1.8; G.dx = (Math.random() - 0.5) * 0.14; G.dy = (Math.random() - 0.5) * 0.12 }
    const yaw = Math.atan2(dx, dz), pit = Math.atan2(dy, Math.hypot(dx, dz))
    G.yaw = damp(G.yaw, clamp(yaw * 0.95, -0.72, 0.72) + G.dx, 9, dt); G.pitch = damp(G.pitch, clamp(pit * 0.95, -0.6, 0.6) + G.dy, 9, dt)
    const lazy = lerp(0.6, 0.42, awake)
    B.yaw = damp(B.yaw, yaw * lazy * awake + (1 - awake) * Math.sin(t * 0.2) * 0.3, 1.6, dt); B.pitch = damp(B.pitch, pit * lazy * awake, 1.6, dt)
    B.roll = 0.16 * Math.sin(t * 0.27) - 0.12
    B.q.setFromEuler(this.eul.set(-B.pitch, B.yaw, B.roll, 'YXZ'))
    G.dil = damp(G.dil, clamp(0.12 + 0.5 * this.squeeze + 0.35 * this.grip + 0.12 * U.beat.value + end * 0.5), 5, dt)
    this.blink -= dt
    if (this.blink < 0) { this.blink = 2 + Math.random() * 4.5; this.shut = 0.16 }
    this.shut = Math.max(0, (this.shut || 0) - dt)
    this.lid = damp(this.lid, this.shut > 0 && !end ? 0.05 : 1, this.shut > 0 ? 30 : 11, dt)
    B.open = damp(B.open, awake * lerp(0.5, 0.86, ss(0.42, 0.95, f)) * (1 - this.squeeze * -0.08) + end * 0.2, 2.6, dt)
    this.beast.set(0, B.pos.x, B.pos.y, B.pos.z, B.scale, B.yaw, B.pitch, B.roll, clamp(B.open * this.lid, 0, 1.05), G.yaw, G.pitch, G.dil, 0.37)
    this.beast.flush()

    B.eye = (B.eye || new THREE.Vector3()).set(0, 0, 1).applyQuaternion(B.q).multiplyScalar(B.scale * 0.8).add(B.pos); B.clear = 0.86 * awake
    const grab = this.mode === 'swallow' || (f > 0.5 && this.calmFor <= 0)
    const drunk = this.tendrils.update(dt, t, B, this.scents, w, {
      grown: 0.12 + 0.88 * ss(0.0, 0.62, f), hunters: this.t < 1.5 ? 0 : 0.12 + 0.55 * ss(0.03, 0.75, f) + end, mood: ss(0.3, 1, f) + this.squeeze * 0.4, grab, all: this.mode === 'swallow',
    }, this.fluid)
    if (this.mode === 'bleed') {
      this.fed = Math.min(1, this.fed + Math.min(drunk, dt * 1.6) * 0.0175 * this.appetite)
      const s = f < 0.012 ? 0 : f < 0.33 ? 1 : f < 0.5 ? 2 : 3
      if (s > (this.stage || 0)) { this.stage = s; this.emit('stage', s) }
      if (this.fed >= 1) { this.mode = 'swallow'; this.clock = 0; this.hold = false; this.emit('swallow') }
    }
  }

  crowd(dt) {
    const live = this.swarm.filter((e) => !e.dead).length, W = this.vis.x, H = this.vis.y
    this.split -= dt
    if (this.split < 0 && live < 34) {
      const now = this.swarm.filter((e) => !e.dead)
      now.forEach((e) => { if (this.swarm.length < 36) this.breed(e) })
      this.emit('split', live); this.split = Math.max(0.75, 1.9 - live * 0.1); this.kick.value = 0.4
    }
    const unit = Math.min(1.5, Math.sqrt((W * H * 4 * 0.86) / (Math.max(live, 1) * Math.PI)))
    const S = this.swarm
    for (const e of S) {
      e.s = damp(e.s, e.dead ? 0 : unit * (live < 3 ? 1 : e.size), e.dead ? 4 : 2.4, dt)
      let ax = -e.x * 0.6 * Math.min(1, (H / W) ** 2), ay = -e.y * 0.6 * Math.min(1, (W / H) ** 2)
      for (const o of S) {
        if (o === e) continue
        const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy) + 1e-3, r = (e.s + o.s) * 1.02
        if (d < r) { const k = (r - d) / r * 60; ax += dx / d * k; ay += dy / d * k }
      }
      const fr = Math.exp(-dt * 4.5)
      e.vx = (e.vx + ax * dt) * fr; e.vy = (e.vy + ay * dt) * fr; e.x += e.vx * dt; e.y += e.vy * dt
      e.z = damp(e.z, -1.9 + e.dz * 1.1, 1, dt)
      const dx = this.mouse.x - e.x, dy = this.mouse.y - e.y, far = Math.hypot(dx, dy)
      // one shared point of focus: the angle is limited, the direction never is
      const ang = Math.min(Math.atan(far / 1.5), 0.86), k = Math.sin(ang) / (far + 1e-4)
      const yaw = Math.atan2(dx * k, Math.cos(ang)), pit = Math.asin(dy * k)
      e.yaw = damp(e.yaw, yaw, 9 + e.dz * 7, dt); e.pitch = damp(e.pitch, pit, 9 + e.dz * 7, dt)
      e.next -= dt; e.shut -= dt
      if (e.next < 0) { e.next = 2.5 + Math.random() * 7; e.shut = 0.14 }
      const wide = 0.5 + 0.35 * Math.exp(-far * far * 0.35)
      e.open = damp(e.open, e.shut > 0 || e.dead || this.mode === 'heal' ? 0 : wide, e.shut > 0 ? 24 : 7, dt)
    }
    this.swarm = S.filter((e) => !(e.dead && e.s < 0.02))
    this.swarm.forEach((e, i) => this.eyes.set(i, e.x, e.y, e.z, e.s, e.yaw * 0.55, e.pitch * 0.55, e.roll, e.open, e.yaw, e.pitch, 0.15 + 0.5 * Math.exp(-Math.hypot(this.mouse.x - e.x, this.mouse.y - e.y)), e.seed))
    this.eyes.count = this.swarm.length; this.eyes.flush()
  }

  update(dt) {
    dt = Math.min(dt, 1 / 24)
    this.t += dt; this.clock += dt
    const f = this.fed, cam = this.camera, end = this.mode === 'swallow'
    U.time.value = this.t
    this.kick.value *= Math.exp(-dt * 3)
    this.fear = damp(this.fear, clamp(ss(0.05, 0.9, f) * 0.7 + this.grip * 0.4 + this.squeeze * 0.1 + (end ? 0.5 : 0)), 1.2, dt)
    this.heart(dt)

    if (end) {
      U.fade.value = ss(2.9, 3.5, this.clock)
      if (this.clock > 4.3) {
        this.mode = 'host'; this.clock = 0; this.beast.count = 0; this.tendrils.group.visible = false; this.fluid.clear.value = 0
        this.swarm = []; this.split = 2.2; this.scents = []; this.pull = this.grip = 0; this.tendrils.held = 0
        this.breed({ x: 0, y: 0, z: -1.6, s: 1.6 }); this.swarm[0].roll = 0; this.swarm[0].shut = 1.3
        cam.position.set(0, 0, this.dist || 12); this.look.set(0, 0, 0)
        this.emit('host')
      }
    } else if (this.mode === 'host') U.fade.value = 1 - ss(0.2, 1.8, this.clock)
    else if (this.mode === 'heal') {
      U.fade.value = ss(0.5, 1.4, this.clock)
      if (this.clock > 1.5) this.reset()
    } else U.fade.value = 1 - ss(0, 1.8, this.clock)
    const foul = this.mode === 'host' || (this.mode === 'heal' && this.swarm.length) ? 1 : ss(0.3, 0.92, f) * 0.88 + (end ? ss(0, 2, this.clock) * 0.14 : 0)
    U.foul.value = damp(U.foul.value, foul, this.mode === 'host' ? 30 : 1.5, dt)
    this.bloomK.value = lerp(0.12, 1, U.foul.value)
    U.fog.value = lerp(0.25, 0.08, ss(0, 0.45, f))

    // camera
    this.dist = 12 * Math.max(1, Math.pow(1.05 / cam.aspect, 0.62))
    const dive = end ? ss(1.2, 3.3, this.clock) : 0, sway = this.calm ? 0.15 : 1
    this.tmp.set(this.pointer.x * 0.45 * sway, this.pointer.y * 0.3 * sway, this.dist - this.grip * 0.9)
    if (dive) {
      const B = this.body, s = B.scale
      this.tmp.lerp(this.look.clone().set(B.pos.x + Math.sin(this.gaze.yaw) * s, B.pos.y + Math.sin(this.gaze.pitch) * s, B.pos.z + s * 1.25), dive * dive)
    }
    const shake = (this.grip * 0.03 + (end ? 0.06 * ss(0, 1, this.clock) : 0)) * sway
    this.tmp.x += Math.sin(this.t * 41) * shake; this.tmp.y += Math.sin(this.t * 53) * shake
    cam.position.lerp(this.tmp, 1 - Math.exp(-dt * (dive ? 9 : 2.4)))
    this.look.lerp(this.tmp.set(dive ? this.body.pos.x : 0, dive ? this.body.pos.y : 0, dive ? this.body.pos.z : 0), 1 - Math.exp(-dt * 4))
    cam.lookAt(this.look); cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert()
    U.aspect.value = cam.aspect
    const hh = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * this.dist
    this.vis = (this.vis || new THREE.Vector2()).set(hh * cam.aspect, hh)
    this.fluid.fit(cam.aspect)
    this.fluid.half.value.set(hh * cam.aspect * 1.16, hh * 1.16)

    this.pointerWorld(dt)
    if (this.warm > 0) { this.eyes.count = 1 } // compile every shader behind the loading screen
    this.bleed(dt)
    if (this.mode === 'bleed' || end || (this.mode === 'heal' && !this.swarm.length)) this.creature(dt)
    if (this.swarm.length) this.crowd(dt)
    else if (this.warm <= 0) this.eyes.count = 0
    this.cells.update()

    // screen -> plane z = 0
    const m = this.vpm = (this.vpm || new THREE.Matrix4()).multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), e = m.elements
    this.inv.value.set(e[0], e[4], e[12], e[1], e[5], e[13], e[3], e[7], e[15]).invert()
    const v = cam.matrixWorldInverse.elements
    this.vz.value.set(v[2], v[6], v[14])
    this.dtF = dt
  }

  render() {
    this.fluid.step(this.dtF)
    this.pipe.render()
    if (this.warm > 0 && --this.warm === 0) this.emit('ready')
  }
}
