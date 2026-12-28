// Generate organic countryside road geometry using
// deterministic smoothed value noise.

export const RURAL_GEOMETRY = Object.freeze({
  minBendSpacing: 120,
  maxBendSpacing: 500,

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
  coniferous_forest: preset(105,390,18,44,16,12),
  grassland:         preset(200,600, 7,22,25, 8),
  wetland:           preset( 90,310,20,46,12,14),
  mountain:          preset( 80,260,22,50,10,16),
  desert:            preset(230,680, 5,18,28, 8),
  tundra:            preset(170,540, 9,26,22, 9)
});

// Automatic regions and unknown keys use the original geometry.
export function ruralGeometryFor(mode) {
  return Object.hasOwn(PRESETS,mode) ? PRESETS[mode] : RURAL_GEOMETRY;
}

// Cubic smoothstep interpolation.
function smoothstep(t) {
  return t * t * (3 - 2 * t);
}


// Generate deterministic lateral offset control points.
//
// Generate the profile once per road, rather than
// generating new random values for every candidate.
export function buildRuralNoiseProfile(
  random,
  maxLength = RURAL_GEOMETRY.maxLength,
  geometry = RURAL_GEOMETRY
) {
  const knots = [{ s: 0, offset: 0 }];

  let s = 0;
  let sign = random() < 0.5 ? -1 : 1;

  while (s < maxLength) {
    const spacing =
      geometry.minBendSpacing +
      random() * (
        geometry.maxBendSpacing -
        geometry.minBendSpacing
      );

    const amplitude =
      geometry.minAmplitude +
      random() * (
        geometry.maxAmplitude -
        geometry.minAmplitude
      );

    s += spacing;

    knots.push({
      s,
      offset: sign * amplitude
    });

    // Alternate sides to produce multiple meanders.
    sign *= -1;
  }

  return knots;
}


// Generate a sampled countryside road.
//
// start: city exit point
// tangent: incoming urban road direction
// direction: candidate countryside heading
// length: longitudinal road reach
// profile: deterministic lateral offsets
// amplitudeScale: strength of meanders
// transitionLength: distance over which the road
//                  transitions to its new heading
export function buildRuralNoisePath({
  start,
  tangent,
  direction,
  length,
  profile,
  amplitudeScale = 1,
  transitionLength = 80,
  geometry = RURAL_GEOMETRY
}) {
  const normal = {
    x: -direction.y,
    y: direction.x
  };

  const transition = Math.min(
    transitionLength,
    length * 0.5
  );

  const N = Math.max(
    geometry.minSamples,
    Math.ceil(
      length / geometry.sampleSpacing
    )
  );

  const path = [start];

  let knotIndex = 0;

  for (let i = 1; i <= N; i++) {
    const s = length * i / N;

    // Find the current noise interval.
    while (
      knotIndex < profile.length - 2 &&
      s > profile[knotIndex + 1].s
    ) {
      knotIndex++;
    }

    const a = profile[knotIndex];
    const b = profile[knotIndex + 1];

    const t = Math.max(
      0,
      Math.min(1, (s - a.s) / (b.s - a.s))
    );

    // Smoothly interpolate lateral displacement.
    const offset = amplitudeScale * (
      a.offset +
      (b.offset - a.offset) * smoothstep(t)
    );

    // Correct the initial heading.
    //
    // At s = 0, the derivative of the path
    // follows the incoming urban road tangent.
    //
    // The correction gradually disappears.
    let correction = 0;

    if (s < transition) {
      const u = s / transition;
      correction = s * (1 - u) * (1 - u);
    }

    path.push({
      x:
        start.x +
        direction.x * s +
        normal.x * offset +
        (tangent.x - direction.x) * correction,

      y:
        start.y +
        direction.y * s +
        normal.y * offset +
        (tangent.y - direction.y) * correction
    });
  }

  return path;
}
