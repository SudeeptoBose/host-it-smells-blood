import * as THREE from 'three/webgpu'
import { Fn, uniform, texture3D, vec2, vec3, float, mix, smoothstep, exp, dot, pow, length, max, sin, cos, positionWorld, screenUV } from 'three/tsl'
import { createNoiseTexture } from './noise.js'

export const noiseTex = createNoiseTexture()
/** Sample the shared noise volume. Explicit LOD so it also works in vertex and compute stages. */
export const vol = (p) => texture3D(noiseTex, p, 0)

export const U = {
  time: uniform(0),
  aspect: uniform(1),
  foul: uniform(0), // 0 = clean milk, 1 = the inside of something
  fog: uniform(0.2),
  beat: uniform(0), // heartbeat envelope
  fade: uniform(0), // 1 = black
}

export const hex = (c) => { const k = new THREE.Color(c); return vec3(k.r, k.g, k.b) }
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const ss = (a, b, x) => { x = clamp((x - a) / (b - a)); return x * x * (3 - 2 * x) }

// Four taps, half a voxel apart, hide the grid of the noise volume when it is stretched over the whole screen.
const soft = (p) => { const h = 0.6 / 48; return vol(p.add(vec3(h, h, h))).add(vol(p.add(vec3(-h, -h, h)))).add(vol(p.add(vec3(-h, h, -h)))).add(vol(p.add(vec3(h, -h, -h)))).mul(0.25) }

/** The fluid everything floats in. Infection spreads through it in blotches, from the bottom and the edges inward. */
export const backdrop = Fn(([uvIn]) => {
  const p = vec2(uvIn.x.sub(0.5).mul(U.aspect), float(0.5).sub(uvIn.y)).toVar()
  const t = U.time
  const n = soft(vec3(p.mul(0.3), t.mul(0.006))).toVar()
  const n2 = soft(vec3(p.mul(0.62).add(n.r.mul(0.5)), t.mul(0.009).add(0.4))).toVar()
  const d = length(p.sub(vec2(0, 0.06)))

  const milk = mix(hex('#c2b5aa'), hex('#fffaf2'), smoothstep(1.05, 0.05, d.add(n.r.sub(0.5).mul(0.5)).sub(p.y.mul(0.35))))
    .mul(n2.r.sub(0.5).mul(0.16).add(1))

  const glow = exp(d.mul(d).mul(-4.2))
  const fold = smoothstep(0.32, 0.68, n2.r)
  const vein = pow(float(1).sub(n2.r.mul(0.7).add(n2.a.mul(0.3)).sub(0.5).abs().mul(9).clamp(0, 1)), 3)
  const gore = mix(hex('#120103'), hex('#8e0a0b'), glow.mul(fold.mul(0.6).add(0.4)))
    .add(hex('#ff3a1c').mul(exp(d.mul(d).mul(-16))).mul(0.16).mul(U.beat.mul(0.5).add(0.8)))
    .sub(hex('#5a0508').mul(vein).mul(glow).mul(0.6)).max(0)

  const reach = n2.r.mul(0.7).add(vol(vec3(p.mul(1.15).add(n2.rg.mul(0.6)), t.mul(0.012))).r.sub(0.5).mul(0.3)).add(0.06).add(p.y.mul(0.28)).add(smoothstep(0.95, 0, d).mul(0.42))
  const f = smoothstep(reach.sub(0.05), reach.add(0.2), U.foul.mul(1.5).sub(0.12))
  // the front of the stain is fresh blood, not grey
  return milk.mul(mix(vec3(1), vec3(0.72, 0.03, 0.035), smoothstep(0, 0.6, f))).mul(f.oneMinus()).add(gore.mul(f))
})

/** Studio light: a white overhead bank in the milk, a red furnace once it is infected. */
export const env = Fn(([d]) => {
  const up = d.y.mul(0.5).add(0.5)
  const bank = smoothstep(0.5, 0.86, d.y.add(d.z.mul(0.25))).toVar()
  const strip = smoothstep(0.1, 0.02, d.x.add(0.62).abs().sub(0.06)).mul(smoothstep(-0.4, 0.3, d.y))
  const clean = mix(vec3(0.17, 0.15, 0.15), vec3(0.88, 0.86, 0.83), up).add(vec3(1.5, 1.45, 1.38).mul(bank)).add(vec3(0.9).mul(strip))
  const sick = mix(vec3(0.05, 0.002, 0.004), vec3(0.42, 0.025, 0.02), up.mul(up)).add(vec3(2.6, 1.25, 0.95).mul(bank)).add(vec3(1.5, 0.2, 0.12).mul(strip))
  return mix(clean, sick, U.foul)
})
const ambient = (N) => mix(
  mix(vec3(0.2, 0.17, 0.17), vec3(1, 0.98, 0.95), N.y.mul(0.5).add(0.5)),
  mix(vec3(0.09, 0.006, 0.008), vec3(0.95, 0.3, 0.24), N.y.mul(0.5).add(0.5).pow(1.6)), U.foul)

/** Wet surface: soft body light, a hard skin of reflection, and red light leaking through the edges. */
export const wet = (N, V, albedo, gloss, leak) => {
  const nv = max(dot(N, V), 0).toVar()
  const F = pow(nv.oneMinus(), 5).mul(0.9).add(0.045)
  const R = N.mul(nv.mul(2)).sub(V)
  const H = V.add(vec3(-0.42, 0.8, 0.42).normalize()).normalize()
  const nh = max(dot(N, H), 0)
  return albedo.mul(ambient(N)).add(env(R).mul(F).mul(gloss))
    .add(mix(vec3(1), vec3(1, 0.55, 0.42), U.foul).mul(pow(nh, 220).mul(1.6).add(pow(nh, 40).mul(0.16))).mul(gloss))
    .add(leak.mul(pow(nv.oneMinus(), 2)))
}

/** Things deep in the fluid dissolve into it. */
export const foggy = (col, z = positionWorld.z) => mix(col, backdrop(screenUV), exp(max(z.negate().sub(0.6), 0).mul(U.fog).negate()).oneMinus())

/** Bump: tilt a normal by the slope of the noise volume. */
export const bump = (N, p, k) => {
  const e = 0.018
  const h = (q) => { const s = vol(q); return s.a.mul(0.6).add(s.b.mul(0.5)) }
  const c = h(p).toVar()
  const g = vec3(h(p.add(vec3(e, 0, 0))).sub(c), h(p.add(vec3(0, e, 0))).sub(c), h(p.add(vec3(0, 0, e))).sub(c))
  return N.sub(g.sub(N.mul(dot(g, N))).mul(k)).normalize()
}

/** Turn a vector: roll, then pitch, then yaw. */
export const turn = (v, yaw, pitch, roll = float(0)) => {
  const cr = cos(roll), sr = sin(roll), cp = cos(pitch), sp = sin(pitch), cy = cos(yaw), sy = sin(yaw)
  const a = vec3(v.x.mul(cr).sub(v.y.mul(sr)), v.x.mul(sr).add(v.y.mul(cr)), v.z)
  const b = vec3(a.x, a.y.mul(cp).add(a.z.mul(sp)), a.z.mul(cp).sub(a.y.mul(sp)))
  return vec3(b.x.mul(cy).add(b.z.mul(sy)), b.y, b.z.mul(cy).sub(b.x.mul(sy)))
}
