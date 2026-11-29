// Visual evidence only. Articulation and laughter are not labels supplied by MediaPipe.
export function expressionFeatures(categories = []) {
  const values = new Map(categories.map(c => [c.categoryName, Number.isFinite(c.score) ? Math.max(0, Math.min(1, c.score)) : 0]));
  const get = name => values.get(name) || 0;
  const left = get('mouthSmileLeft'), right = get('mouthSmileRight');
  return {
    smile: .8 * Math.min(left, right) + .2 * Math.max(left, right),
    balance: Math.max(left, right) ? Math.min(left, right) / Math.max(left, right) : 1,
    // A blink must not corroborate a weak smile caused by speech.
    eyes: Math.max(get('eyeBlinkLeft'), get('eyeBlinkRight')) < .45 ? Math.min(get('eyeSquintLeft'), get('eyeSquintRight')) : 0,
    cheeks: Math.min(get('cheekSquintLeft'), get('cheekSquintRight')),
    articulation: Math.max(get('mouthPucker'), get('mouthFunnel')),
    jaw: get('jawOpen'), stretch: Math.max(get('mouthStretchLeft'), get('mouthStretchRight')),
  };
}
export const expressionScore = categories => expressionFeatures(categories).smile;
const percentile = (samples, key, fraction) => {
  const sorted = samples.map(sample => sample[key]).sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] || 0;
};
export class FacialExpression {
  constructor({ calibrate = false } = {}) { this.reset(calibrate); }
  reset(calibrate = false) {
    this.phase = calibrate ? 'neutral' : 'ready'; this.samples = []; this.start = null; this.lastTime = -Infinity;
    this.neutral = { smile: 0, eyes: 0, cheeks: 0 };
  }
  observe(categories, time, visible = true) {
    const frame = expressionFeatures(categories);
    if (!Number.isFinite(time) || time <= this.lastTime) return { ready: false, phase: this.phase, remaining: 0, score: 0 };
    const interrupted = !visible || time - this.lastTime > .5;
    this.lastTime = time;
    if (this.phase !== 'ready') {
      if (interrupted) { this.samples = []; this.start = null; }
      const duration = 1;
      if (!visible) return { ready: false, phase: this.phase, remaining: duration, score: 0 };
      this.start ??= time;
      this.samples.push(frame);
      if (this.samples.length > 240) this.samples.shift();
      const remaining = Math.max(0, duration - (time - this.start));
      if (remaining <= .000001 && this.samples.length >= 6) {
        for (const key of ['smile', 'eyes', 'cheeks']) this.neutral[key] = percentile(this.samples, key, .5);
        this.phase = 'ready';
        this.samples = []; this.start = null;
      }
      return { ready: false, phase: this.phase, remaining, score: 0 };
    }
    if (!visible) return { ready: true, score: 0, reason: 'missing' };
    const normalized = Math.max(0, (frame.smile - this.neutral.smile) / Math.max(.1, 1 - this.neutral.smile));
    const eyeSupport = frame.eyes - this.neutral.eyes >= .06;
    const cheekSupport = frame.cheeks - this.neutral.cheeks >= .04;
    const strong = normalized >= .62;
    const supported = normalized >= .12 && (eyeSupport || cheekSupport);
    const articulationDominates = frame.articulation > .45 && frame.articulation > frame.smile + .12;
    const accepted = frame.balance >= .55 && !articulationDominates && (strong || supported);
    const moving = frame.smile > .1 || frame.jaw > .1 || frame.articulation > .1;
    return { ready: true, phase: 'ready', score: accepted ? Math.min(1, normalized) : 0, reason: accepted ? 'smile' : moving ? 'speech' : 'neutral' };
  }
}
export class EpisodeCounter {
  constructor({ threshold = .3, onsetSeconds = .4, releaseSeconds = .8, repeatSeconds = 4 } = {}) {
    if (!Number.isFinite(repeatSeconds) || repeatSeconds <= 0) throw new Error('Intervalo de repetição inválido.');
    Object.assign(this, { threshold, onsetSeconds, releaseSeconds, repeatSeconds }); this.reset();
  }
  reset() {
    this.active = false; this.onset = this.neutral = null;
    this.lastTime = -Infinity; this.count = 0;
    this.continuousSeconds = 0; this.previousPositive = false;
  }
  update(score, time, visible = true) {
    const result = (counted, repeated = false) => ({ counted, repeated, active: this.active, count: this.count });
    if (!Number.isFinite(time) || time <= this.lastTime) return result(false);
    const delta = time - this.lastTime;
    if (delta > .5) {
      this.onset = this.neutral = null;
      this.continuousSeconds = 0; this.previousPositive = false;
    }
    this.lastTime = time;
    if (!visible || !Number.isFinite(score)) {
      this.continuousSeconds = 0; this.previousPositive = false;
      this.onset = this.neutral = null; return result(false);
    }
    if (this.active) {
      if (score < this.threshold * .65) {
        this.continuousSeconds = 0; this.previousPositive = false;
        this.neutral ??= time;
        if (time - this.neutral >= this.releaseSeconds) {
          this.active = false; this.neutral = null;
        }
      } else {
        this.neutral = null;
        if (this.previousPositive) this.continuousSeconds += delta;
        this.previousPositive = true;
        if (this.continuousSeconds >= this.repeatSeconds - .000001) {
          this.continuousSeconds -= this.repeatSeconds;
          this.count++; return result(true, true);
        }
      }
      return result(false);
    }
    if (score >= this.threshold) {
      this.onset ??= time;
      if (time - this.onset >= this.onsetSeconds - .000001) {
        this.active = true; this.onset = null;
        this.continuousSeconds = 0; this.previousPositive = true;
        this.count++; return result(true);
      }
    } else this.onset = null;
    return result(false);
  }
}
