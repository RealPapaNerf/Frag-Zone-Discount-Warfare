/**
 * Mom's old Suburban, coming up the drive with a hole in the muffler.
 *
 * Built from the engine up rather than recorded: every cylinder that fires adds
 * a low thump and a rasp of escaping exhaust. A big V8 on a split manifold does
 * not fire evenly, and that lope is the thing you recognise from inside a house.
 *
 * Plain arithmetic into an array, so it can be tested and listened to without a
 * browser. Everything is timed back from her walking in at SUBURBAN_SEC.
 */
export const SUBURBAN_SEC = 15;
/** When the key is turned off, which the engine takes as a suggestion. */
export const KEY_OFF = 8.2;

const LOPE = [1, 0.62, 0.92, 0.5, 1.05, 0.74, 0.58, 0.88];

function rpmAt(t) {
  if (t < 2.6) return 1750 - t * 130;             // up the road
  if (t < 3.1) return 1412 + (t - 2.6) * 900;     // one stab at the gas for the drive
  if (t < 5.4) return 1862 - (t - 3.1) * 520;     // rolling in
  if (t < KEY_OFF) return 640 + Math.sin(t * 5.1) * 45; // idling badly
  return Math.max(210, 520 - (t - KEY_OFF) * 260); // dieseling on, key in her hand
}

export function renderSuburban(rate = 22050) {
  const out = new Float32Array(Math.ceil(SUBURBAN_SEC * rate));
  let seed = 90210;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

  /** Add a decaying sound at time t: a few tones plus filtered noise. */
  const hit = (t, { tones = [], noise = 0, decay, bright = 0.5, gain = 1, len = decay * 6 }, into = out) => {
    const start = Math.floor(t * rate);
    const n = Math.min(Math.floor(len * rate), into.length - start);
    let low = 0, slow = 0;
    for (let i = 0; i < n; i++) {
      const s = i / rate;
      const env = Math.exp(-s / decay) * Math.min(1, i / 12);
      let v = 0;
      for (const [hz, amp, d] of tones) v += Math.sin(2 * Math.PI * hz * s) * amp * Math.exp(-s / (d ?? decay));
      if (noise) {
        low += (rnd() * 2 - 1 - low) * bright;
        slow += (low - slow) * 0.05;
        v += (low - slow) * noise * env;
      }
      into[start + i] += v * gain * Math.min(1, i / 12);
    }
  };

  // A dozen exhaust notes made once and reused. Nearly a thousand cylinders
  // fire in here, and a phone should not have to work each one out.
  const notes = Array.from({ length: 12 }, () => {
    const note = new Float32Array(Math.ceil(rate * 0.13));
    hit(0, {
      tones: [[58, 0.5, 0.05], [96, 0.55, 0.035], [171, 0.6, 0.022], [288, 0.45, 0.014]],
      noise: 2, bright: 0.42, decay: 0.017, len: 0.13,
    }, note);
    return note;
  });

  // The engine. Four firings per turn of the crank.
  const engineEnds = KEY_OFF + 1.15;
  let t = 0.02, n = 0;
  while (t < engineEnds) {
    const rpm = rpmAt(t);
    const near = Math.min(1, 0.1 + (t / 5) ** 1.6);
    const stopping = t > KEY_OFF;
    const misfire = rnd() < (stopping ? 0.4 : t > 5.4 ? 0.07 : 0.03);
    const power = LOPE[n % 8] * near * (misfire ? 0.25 : 1) * (0.85 + rnd() * 0.3);
    const working = rpm > 1300 ? 1 : 0.72;
    const note = notes[Math.floor(rnd() * notes.length)];
    const from = Math.floor(t * rate);
    for (let i = 0; i < note.length; i++) out[from + i] += note[i] * power * working;
    // The muffler itself, hanging by one strap and buzzing.
    if (n % 4 === 0 && rnd() < 0.7) {
      hit(t + rnd() * 0.004, { tones: [[1130, 0.09], [1910, 0.06], [2740, 0.035]], decay: 0.03, gain: near });
    }
    t += (60 / rpm / 4) * (1 + (n % 2 ? 0.13 : -0.13)) * (0.97 + rnd() * 0.06);
    n += 1;
  }

  // Gravel, thick while she rolls and gone when she stops.
  for (let g = 1.8; g < 5.5; g += 0.004 + rnd() * 0.022) {
    const amount = Math.min(1, (g - 1.8) / 2) * Math.min(1, (5.5 - g) / 0.5);
    hit(g, { noise: 1, bright: 0.9, decay: 0.004 + rnd() * 0.006, gain: 0.34 * amount * rnd() });
  }
  // The brakes, which are also due.
  for (let i = 0; i < 24; i++) {
    const b = 4.75 + i * 0.026;
    hit(b, { tones: [[2350 - i * 9, 0.05], [3140 - i * 12, 0.03]], decay: 0.03, gain: Math.sin((i / 24) * Math.PI) });
  }
  // One last opinion out of the tailpipe.
  hit(engineEnds + 0.12, {
    tones: [[74, 1.1, 0.09], [142, 0.7, 0.05]], noise: 3.4, bright: 0.6, decay: 0.045, len: 0.5, gain: 1.25,
  });
  // The door: hinge, then a slab of 1980s steel shutting.
  for (let i = 0; i < 18; i++) hit(10.5 + i * 0.021, { tones: [[610 + i * 13, 0.05], [1240 + i * 21, 0.03]], decay: 0.016 });
  hit(11.35, { tones: [[82, 1, 0.08], [163, 0.5, 0.05], [415, 0.14, 0.04]], noise: 1.8, bright: 0.35, decay: 0.03, len: 0.5 });
  // Keys.
  for (let i = 0; i < 16; i++) {
    const hz = 3300 + rnd() * 2600;
    hit(12.5 + i * 0.085 + rnd() * 0.05, { tones: [[hz, 0.11], [hz * 1.47, 0.06]], decay: 0.028, gain: 0.5 + rnd() * 0.5 });
  }

  // Overdrive it slightly, as it is. Then bring it to a sensible peak.
  let peak = 0;
  for (let i = 0; i < out.length; i++) { out[i] = Math.tanh(out[i] * 0.95); peak = Math.max(peak, Math.abs(out[i])); }
  for (let i = 0; i < out.length; i++) out[i] *= 0.92 / peak;
  return out;
}
