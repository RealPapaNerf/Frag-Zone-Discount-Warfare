import { renderSuburban, SUBURBAN_SEC } from './suburban.js';

const RATE = 22050;

/**
 * The game's first sound. Everything is optional: a browser that will not make
 * noise plays the same match in silence.
 */
export class Sound {
  constructor(volume = 0.8) {
    this.volume = volume;
    this.ctx = null;
    this.arrival = null;
  }

  /** Browsers only allow sound after a tap or click, so call this from one. */
  unlock() {
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.ctx) {
        this.ctx = new Context();
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
        this.setVolume(this.volume);
      }
      this.resume();
    } catch { this.ctx = null; }
  }

  setVolume(volume) {
    this.volume = volume;
    if (this.master) this.master.gain.value = volume;
  }

  pause() { this.ctx?.suspend().catch(() => {}); }
  resume() { this.ctx?.resume().catch(() => {}); }

  /** Build the Suburban while the match loads, not when it is needed. */
  prepareMom() {
    if (!this.ctx || this.buffer) return;
    const samples = renderSuburban(RATE);
    this.buffer = this.ctx.createBuffer(1, samples.length, RATE);
    this.buffer.copyToChannel(samples, 0);
  }

  /**
   * Follow Mom's visit. Driven by the clock in the snapshot rather than by an
   * event, so a guest, or somebody who joined halfway, hears the right part.
   */
  followMom(snapshot, view, driveway) {
    const mom = snapshot.mom;
    const warning = mom?.phase === 'warning' && snapshot.match?.state === 'active';
    if (!warning) { this.stop(); return; }
    if (!this.ctx || !this.buffer) return;
    if (!this.arrival) {
      const source = this.ctx.createBufferSource();
      source.buffer = this.buffer;
      // Distance is only a hint. The whole point is that you hear it from
      // everywhere, so the far end of the yard gets it quieter, not silent.
      const panner = this.ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.refDistance = 22;
      panner.rolloffFactor = 0.55;
      const [x, y, z] = driveway ?? [0, 0, 0];
      panner.setPosition(x, y, z);
      source.connect(panner).connect(this.master);
      source.start(0, Math.max(0, SUBURBAN_SEC - (mom.endsAt - snapshot.time)));
      this.arrival = { source, panner };
    }
    const ears = this.ctx.listener;
    const { x, y, z } = view.position;
    const fx = -Math.sin(view.yaw), fz = -Math.cos(view.yaw);
    if (ears.positionX) {
      ears.positionX.value = x; ears.positionY.value = y; ears.positionZ.value = z;
      ears.forwardX.value = fx; ears.forwardY.value = 0; ears.forwardZ.value = fz;
    } else {
      ears.setPosition(x, y, z);
      ears.setOrientation(fx, 0, fz, 0, 1, 0);
    }
  }

  stop() {
    if (!this.arrival) return;
    try { this.arrival.source.stop(); } catch { /* already over */ }
    this.arrival.panner.disconnect();
    this.arrival = null;
  }
}
