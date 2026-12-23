# Host

Your pointer is an open wound in milk-white fluid. Moving it bleeds. Something follows the blood, drinks it, and grows until it takes you.

    npm install
    npm run dev      # http://localhost:5174
    npm run build    # one self-contained file: dist/index.html

**Controls:** move to bleed, hold (mouse, touch or space bar) to bleed harder, shake hard to tear loose when it grabs you. In the last scene, click an eye shut and two more open. `R` or "Film it" records a finished 1080x1920 clip.
Add `?webgl` to the address to force the WebGL 2 fallback.

| File | What it does |
| --- | --- |
| `src/world/fluid.js` | The blood: a real fluid simulation (velocity, pressure, eddies, two inks) on the GPU |
| `src/world/tendrils.js` | 46 ropes that pick a scent, reach it, drink, and pass the gulp to the body |
| `src/world/eyes.js` | Skin that parts around a slit, the eye behind it, teeth and virus spikes |
| `src/world/iris.js` | Grows the iris: branching fibres, crypts and the raised ring round the pupil |
| `src/world/cells.js` | Red blood cells carried by the simulated current |
| `src/world/shared.js` | Milk, infection, wet lighting |
| `src/world/World.js` | The story, the heartbeat, camera and light absorption through blood |
| `src/audio.js` | All sound, synthesised |
| `src/film.js` | The reel recorder and its autopilot script |
