import { useCallback, useEffect, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three/webgpu'
import { World } from './world/World.js'
import { U } from './world/shared.js'
import { Sound } from './audio.js'
import { createFilm, FILM, script } from './film.js'

const framed = window.self !== window.top // embedded pages cannot start downloads
const params = new URLSearchParams(location.search)
const manual = params.has('manual') // tests step the clock themselves
const LINES = {
  start: ['You are bleeding', 'Move, and it spreads. Hold to bleed harder.'],
  1: ['Something can smell it', 'It follows the blood, not you.'],
  2: ['It sees you', 'It will not look away.'],
  3: ['It wants the source', 'Stay out of reach.'],
  caught: ['It has you', 'Shake hard to tear loose.'],
  torn: ['You tore free', 'It will be back. It knows the taste now.'],
  swallow: ['', ''],
  host: ['You are the host', 'They all follow you. Click an eye shut and two more open.'],
}

function Life({ bind }) {
  const { gl, scene, camera } = useThree()
  const world = useRef(null)
  useEffect(() => {
    // let the loading line paint before the shaders compile
    let off = false
    requestAnimationFrame(() => requestAnimationFrame(() => {
    if (off) return
    const w = new World(gl, scene, camera, (type, k) => bind.current.event(type, k))
    world.current = w; bind.current.world = w; window.host = w
    if (manual) { window.hostTick = (dt) => { w.update(dt); w.render(); bind.current.after(gl.domElement) }; window.hostU = U }
    }))
    return () => { off = true }
  }, [])
  const slow = useRef({ n: 0, sum: 0, dpr: 0 })
  useFrame((state, dt) => {
    const w = world.current
    if (!w || manual) return
    bind.current.before(dt)
    w.update(dt)
    w.render()
    bind.current.after(state.gl.domElement)
    // drop resolution if this machine cannot keep up
    const s = slow.current
    if (bind.current.filming || document.hidden || w.t < 2) { s.n = s.sum = 0; return }
    if (dt < 0.2) { s.n++; s.sum += dt }
    if (s.n >= 50) {
      const avg = s.sum / s.n, d = s.dpr || state.viewport.dpr
      if (avg > 1 / 45 && d > 0.55) { s.dpr = Math.max(0.55, d * 0.85); state.setDpr(s.dpr) }
      s.n = s.sum = 0
    }
  }, 1)
  return null
}

export default function App() {
  const sound = useRef(null)
  if (!sound.current) sound.current = new Sound()
  const [line, setLine] = useState('start')
  const [ready, setReady] = useState(false)
  const [muted, setMuted] = useState(false)
  const [film, setFilm] = useState(null)
  const [error, setError] = useState('')
  const left = useRef(), stageEl = useRef(), ui = useRef()
  const filmRef = useRef(null), lineRef = useRef('start')
  const bind = useRef({ world: null, filming: false })
  const say = (k) => { lineRef.current = k; setLine(k) }

  bind.current.event = (type, k) => {
    const s = sound.current
    if (type === 'ready') setReady(true)
    if (type === 'beat') s.beat(k)
    if (type === 'gulp') s.gulp()
    if (type === 'stage') { say(k); if (k === 1) s.growl(); if (k === 2) s.wake(); if (k === 3) s.growl() }
    if (type === 'caught') { say('caught'); s.growl() }
    if (type === 'torn') { say('torn'); s.tear() }
    if (type === 'swallow') { say('swallow'); s.roar() }
    if (type === 'host') { say('host'); s.wake() }
    if (type === 'split') s.divide(0.42)
    if (type === 'pop') s.divide(0.6, true)
    if (type === 'start') say('start')
  }
  bind.current.before = (dt) => {
    const f = filmRef.current, w = bind.current.world
    if (!f) return
    f.t += dt
    const s = script(f.t)
    w.pointer.set(s.x, s.y); w.pointerOn = true; w.idle = 0
    if (s.hold !== f.hold && w.mode === 'bleed') { f.hold = s.hold; w.press(s.hold) }
    if (w.mode === 'bleed') { // keep the story on the clock
      const want = Math.min(1, f.t < 7 ? f.t * 0.05 : f.t < 21 ? 0.35 + (f.t - 7) * 0.0465 : 1.01)
      w.fed += Math.max(0, want - w.fed) * Math.min(1, dt * 3)
    }
    while (f.tap < s.taps.length && f.t > s.taps[f.tap]) {
      f.tap++
      const e = w.swarm.filter((q) => !q.dead).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))[f.tap]
      if (e) { w.mouse.set(e.x, e.y, 0); w.poke() }
    }
    if (f.t > FILM.seconds) { filmRef.current = null; f.rec.stop() }
  }
  bind.current.after = (canvas) => {
    const w = bind.current.world
    sound.current.update(w)
    const l = (5 * (1 - w.fed)).toFixed(1)
    if (left.current && left.current.textContent !== l) left.current.textContent = l
    // ink on milk, bone on blood
    // the stain climbs from the bottom, so the top row changes later
    const tall = innerWidth < innerHeight || bind.current.filming ? 0.1 : 0, black = U.fade.value > 0.6
    const dark = U.foul.value > 0.4 + tall || black, top = U.foul.value > 0.52 + tall || black
    if (ui.current && ui.current.dataset.top !== String(top)) ui.current.dataset.top = top
    if (ui.current && ui.current.dataset.dark !== String(dark)) ui.current.dataset.dark = dark
    if (filmRef.current) filmRef.current.rec.frame(canvas, LINES[lineRef.current][0], dark ? '#f3ddd2' : '#1d090c')
  }

  const move = (e) => {
    const w = bind.current.world
    if (!w || filmRef.current) return
    if (!w.pointerOn) w.jump = e.pointerType === 'touch' && w.t < 1
    w.pointer.set((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2)
    w.pointerOn = true; w.idle = 0
  }
  const down = useCallback((e) => {
    if (e.button > 0 || filmRef.current) return
    stageEl.current.setPointerCapture?.(e.pointerId)
    move(e)
    sound.current.start()
    const w = bind.current.world
    if (w?.mode === 'host') w.pointerWorld(0)
    w?.press(true)
  }, [])
  const up = useCallback(() => { if (!filmRef.current) bind.current.world?.press(false) }, [])

  const record = async () => {
    const w = bind.current.world
    if (!w || filmRef.current || bind.current.filming) return
    sound.current.start()
    setFilm(true)
    bind.current.filming = true
    await document.fonts.load('600 104px "Grenze Gotisch Variable"')
    await new Promise((r) => setTimeout(r, 900)) // let the canvas resize to 9:16
    w.press(false); w.reset(); w.idle = 0
    const rec = createFilm(sound.current)
    filmRef.current = { t: 0, rec, tap: 0, hold: false }
    const file = await rec.done
    bind.current.filming = false
    setFilm(null)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file); a.download = file.name; a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 6e4)
  }

  useEffect(() => {
    const kd = (e) => {
      if (e.repeat || e.target.tagName === 'BUTTON') return
      if (e.code === 'Space') { e.preventDefault(); sound.current.start(); if (!filmRef.current) bind.current.world?.press(true) }
      if (e.code === 'KeyR' && !framed && !e.ctrlKey && !e.metaKey) record()
    }
    const ku = (e) => { if (e.code === 'Space') up() }
    addEventListener('keydown', kd); addEventListener('keyup', ku); addEventListener('blur', up)
    return () => { removeEventListener('keydown', kd); removeEventListener('keyup', ku); removeEventListener('blur', up) }
  }, [])

  const scale = film ? Math.min(innerWidth / FILM.w, innerHeight / FILM.h) : 1
  const frame = film ? { width: FILM.w, height: FILM.h, left: (innerWidth - FILM.w * scale) / 2, top: 0, transform: `scale(${scale})` } : undefined
  const [big, small] = LINES[line]

  return (
    <>
      <div
        ref={stageEl} className={film ? 'stage film' : 'stage'} style={frame} tabIndex={0}
        role="application" aria-label="Your pointer is an open wound in pale fluid. Move to bleed. A creature hunts the blood."
        onPointerDown={down} onPointerUp={up} onPointerCancel={up} onPointerMove={move}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Canvas
          dpr={film || manual ? 1 : [1, 1.75]} resize={{ offsetSize: true, scroll: false }}
          frameloop={manual ? 'never' : 'always'}
          gl={async (props) => {
            try {
              const r = new THREE.WebGPURenderer({ ...props, antialias: true, powerPreference: 'high-performance', forceWebGL: params.has('webgl') })
              await r.init()
              r.toneMapping = THREE.NeutralToneMapping
              return r
            } catch (e) {
              setError('This needs WebGPU or WebGL 2. Try it in a current version of Chrome, Edge or Safari.')
              throw e
            }
          }}
        >
          <Life bind={bind} />
        </Canvas>
      </div>

      {!film && (
        <div className="ui" ref={ui} data-dark="false">
          <h1>Host</h1>
          <a className="by" href="https://studio.sudeeptobose.com" target="_blank" rel="noopener">by Sudeepto Bose, Really Tired Studios</a>
          <div className="bar">
            {line === 'host' && <button id="again" onClick={() => bind.current.world?.restart()}>Bleed again</button>}
            {!framed && <button id="film" onClick={record}>Film it</button>}
            <button id="sound" aria-pressed={muted} onClick={() => { sound.current.start(); sound.current.mute(!muted); setMuted(!muted) }}>{muted ? 'Sound off' : 'Sound on'}</button>
          </div>
          <div className="read" aria-live="polite" style={{ opacity: ready ? 1 : 0 }}>
            <div className="say" key={line}><p className="big">{big}</p><p className="small">{small}</p></div>
          </div>
          {line !== 'host' && line !== 'swallow' && <p className="left" style={{ opacity: ready ? 1 : 0 }}><b ref={left}>5.0</b> litres left</p>}
        </div>
      )}
      <div className="wait" style={{ opacity: ready && !error ? 0 : 1 }}><p>{error || 'Opening the wound'}</p></div>
    </>
  )
}
