# Figure Lab

A programmer for an animatronic figure: Pip, an original lantern owl with five servos (head turn, head tilt, beak, eyelids, wing). Pose Pip, set keys on a timeline, add natural blinks, sync the beak to a voice clip, check every move against the joint's limits, and export a sketch that plays the show on an Arduino.

**Why it exists:** Walt Disney Imagineering's Figure Programming internship is about "Audio-Animatronic figures' digital assets", animation rigs and "show programming tools", with Python and C/C++ scripting, and it requires a portfolio review. This project is a show programming tool built from scratch, and it works on real hardware.

## What it does

- **Keys and easing:** linear, ease in and out, or hold, per key. Keys stay sorted; two keys at one time keep the later one.
- **Joint limits:** every channel has a minimum, a maximum and a rest pose. Playback always clamps, and the page lists any key that asks for too much.
- **Speed check:** every move is sampled at 100 fps and compared with what the joint can safely do (degrees per second). An eased move peaks at 1.5x the speed of a linear one, so a move can be fine linear and too fast eased. The check catches that.
- **Natural blinks:** random gaps between 2 and 5 seconds, repeatable with a seed.
- **Lip-sync:** loudness per frame (RMS), a noise gate, attack and release smoothing so the beak doesn't chatter, then Ramer-Douglas-Peucker simplification to keep only the keys needed within 0.75°.
- **Arduino export:** the show is baked at 50 fps into a table in flash (PROGMEM). A button on pin 2 starts it, and Pip parks at rest before and after.

## Run it

Open `index.html` in a browser. Download the sketch and open it in the Arduino IDE or the Arduino Cloud Editor (works on a Chromebook).

## Hardware (optional, yours to test)

- Arduino Uno or Nano, 5 SG90 micro servos, a push button, a 5-6 V supply for the servos (not the Arduino's 5V pin), jumper wires.
- Signal pins: 3 head turn, 5 head tilt, 6 beak, 9 eyelids, 10 wing. Join the supply's ground to the Arduino's ground.
- Start with the servos out of the figure, check each moves the right way, then mount them. Flip a channel with `invert: true` if it moves backwards.

## How it's built

- `figure.js`: the engine (keys, sampling, checks, blinks, lip-sync, export). No page code, so it runs in the browser and in the tests.
- `app.js`: the page: SVG preview of Pip, channel sliders, key list, tools, checks, files.
- `tests/mock/`: a fake Arduino (clock, pins, Servo, PROGMEM) so the exported sketch compiles with g++ and runs on a PC.

## Tests

```bash
npm install   # once, installs jsdom for the page tests
npm test      # also needs g++ to compile the exported sketch
```

- `tests/figure.test.js` (19): easing math, limits, speed checks, blink timing, loudness, lip-sync on synthetic speech with room hum, simplification error bound, servo pulse mapping. One test compiles the exported sketch with `-Wall -Wextra -Werror`, runs it against the fake Arduino and checks every servo write of every frame against the engine, plus the timing and the park at the end.
- `tests/ui.test.js` (9): the real page in jsdom: scrubbing, posing, keys, a speed warning appearing and clearing, blinks, lip-sync, export, save and load, playback.

## What I'd build next

Drag keys on a curve editor, record poses live with a joystick, and a PCA9685 servo board for more channels.
