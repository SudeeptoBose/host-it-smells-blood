// Films a finished 1080x1920 clip in the browser: autopilot, sound and the caption baked in.
export const FILM = { w: 1080, h: 1920, seconds: 34 }

export function createFilm(sound) {
  const cv = document.createElement('canvas')
  cv.width = FILM.w; cv.height = FILM.h
  const x = cv.getContext('2d')
  const stream = cv.captureStream(60)
  let tap
  if (sound.ctx) {
    tap = sound.ctx.createMediaStreamDestination()
    sound.out.connect(tap)
    stream.addTrack(tap.stream.getAudioTracks()[0])
  }
  const type = ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 18e6 })
  const parts = []
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data)
  const done = new Promise((r) => (rec.onstop = () => {
    if (tap) sound.out.disconnect(tap)
    r(new File(parts, 'host-reel.' + (type.includes('mp4') ? 'mp4' : 'webm'), { type: type.split(';')[0] }))
  }))
  rec.start(500)
  return {
    done,
    stop: () => rec.stop(),
    frame(gl, line, ink) {
      x.drawImage(gl, 0, 0, FILM.w, FILM.h)
      x.fillStyle = ink; x.font = '600 104px "Grenze Gotisch Variable"'
      if (line) x.fillText(line, 70, 1480)
    },
  }
}

/** Autopilot: what the pointer and the press do at each second of the clip. */
export function script(t) {
  let x = Math.sin(t * 1.25) * 0.62, y = Math.sin(t * 1.9 + 0.6) * 0.34 - 0.06
  if (t > 15 && t < 17.2) { x += Math.sin(t * 34) * 0.4; y += Math.cos(t * 29) * 0.16 } // shake it off
  if (t > 25) { x = Math.sin(t * 1.4) * 0.5; y = Math.cos(t * 1.1) * 0.4 }
  return { x, y, hold: (t > 4 && t < 5.4) || (t > 8.5 && t < 10) || (t > 18 && t < 20), taps: [28.6, 29.5, 30.2, 30.8, 31.3, 31.7] }
}
