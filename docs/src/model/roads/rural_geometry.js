// Countryside roads use a broad cubic bend and smaller seeded deviations.

export const RURAL_GEOMETRY = Object.freeze({
  minBendSpacing: 60,
  maxBendSpacing: 200,

  minAmplitude: 15,
  maxAmplitude: 40,

  sampleSpacing: 20,
  minSamples: 10,

  maxLength: 1200
});


// Model units. The last argument is a minimum number of intervals.
function preset(minBendSpacing,maxBendSpacing,minAmplitude,maxAmplitude,
                sampleSpacing,minSamples) {
  return Object.freeze({minBendSpacing,maxBendSpacing,minAmplitude,maxAmplitude,
    sampleSpacing,minSamples,maxLength:RURAL_GEOMETRY.maxLength});
}

const PRESETS = Object.freeze({
  broadleaf_forest: RURAL_GEOMETRY,
  coniferous_forest: preset(55,190,18,44,16,12),
  grassland:         preset(100,300, 7,22,25, 8),
  wetland:           preset( 40,110,20,46,12,14),
  mountain:          preset( 40,160,22,50,10,16),
  desert:            preset(110,380, 9,26,28, 8),
  tundra:            preset(80,340, 5,18,22, 9)
});

// Automatic regions and unknown keys use the original geometry.
export function ruralGeometryFor(mode) {
  return Object.hasOwn(PRESETS,mode) ? PRESETS[mode] : RURAL_GEOMETRY;
}

// Sweep is a fraction of longitudinal reach. A separate random stream
// keeps the broad curve independent of the number of local samples.
export const RURAL_CURVE = Object.freeze({
  minSweep: 0.30,
  maxSweep: 0.50,
  minRun: 1,
  changeChance: 0.30,
  response: 0.62,
  maxSlope: 0.32
});

export function ruralSweep(random) {
  const {minSweep, maxSweep} = RURAL_CURVE;
  const side = random() < 0.5 ? -1 : 1;
  return side * (minSweep + (maxSweep - minSweep) * random());
}

// Each run aims at one side of the broad curve. Ease towards its target
// and limit the lateral step on short intervals.
export function buildRuralNoiseProfile(
  random,
  maxLength = RURAL_GEOMETRY.maxLength,
  geometry = RURAL_GEOMETRY
) {
  const {minRun, changeChance, response, maxSlope} = RURAL_CURVE;
  const knots = [{s: 0, offset: 0, slope: 0}];
  let side = random() < 0.5 ? -1 : 1;
  let run = 0;
  while (knots.at(-1).s < maxLength) {
    if (run >= minRun && random() < changeChance) {
      side = -side;
      run = 0;
    }
    const step = geometry.minBendSpacing +
      random() * (geometry.maxBendSpacing - geometry.minBendSpacing);
    const amplitude = geometry.minAmplitude +
      random() * (geometry.maxAmplitude - geometry.minAmplitude);
    const prev = knots.at(-1);
    const move = response * (side * amplitude - prev.offset);
    const limit = maxSlope * step;
    const offset = prev.offset + Math.max(-limit, Math.min(limit, move));
    knots.push({s: prev.s + step, offset, slope: 0});
    run++;
  }

  // A shared slope makes adjacent cubic segments meet smoothly.
  // At a local high or low point the slope stays zero.
  for (let i = 1; i + 1 < knots.length; i++) {
    const a = knots[i-1], b = knots[i], c = knots[i+1];
    const left = (b.offset - a.offset) / (b.s - a.s);
    const right = (c.offset - b.offset) / (c.s - b.s);
    if (left * right > 0) b.slope = 2 * left * right / (left + right);
  }
  return knots;
}

// Make the local cubic Hermite samples and broad curve once per reach.
// The same samples work for every candidate heading and both sides.
export function sampleRuralOffsets(profile, length, geometry = RURAL_GEOMETRY) {
  const n = Math.max(geometry.minSamples, Math.ceil(length / geometry.sampleSpacing));
  const samples = [];
  let k = 0;
  for (let i = 1; i <= n; i++) {
    const s = length * i / n;
    while (k + 2 < profile.length && s > profile[k + 1].s) k++;
    const a = profile[k], b = profile[k + 1];
    const h = b.s - a.s;
    const t = Math.max(0, Math.min(1, (s - a.s) / h));
    const noise = a.offset + (b.offset - a.offset) * t*t*(3 - 2*t)
      + h*t*(1 - t)*((1 - t)*(a.slope ?? 0) - t*(b.slope ?? 0));
    const u = s / length;
    const bow = length * u*u*(1.30 - 0.30*u);
    samples.push({s, bow, noise});
  }
  return samples;
}

export function buildRuralNoisePath({
  start, tangent, direction, length, profile,
  amplitudeScale = 1, transitionLength = 80, geometry = RURAL_GEOMETRY,
  sweep = RURAL_CURVE.minSweep,
  samples = sampleRuralOffsets(profile, length, geometry)
}) {
  const transition = Math.min(transitionLength, length * 0.5);
  const path = [start];
  for (const {s, bow, noise} of samples) {
    const offset = amplitudeScale * (sweep * bow + noise);
    const correction = s < transition ? s * (1 - s / transition) ** 2 : 0;
    path.push({
      x: start.x + direction.x*s - direction.y*offset
         + (tangent.x - direction.x)*correction,
      y: start.y + direction.y*s + direction.x*offset
         + (tangent.y - direction.y)*correction
    });
  }
  return path;
}
