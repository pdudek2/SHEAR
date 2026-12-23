// The room in its own units: the scene's height is 1, the foot of the door is the origin, x runs right, y up and z towards
// the viewer. The sun comes in over the right shoulder of the wall and travels left, down and into the room.
export const ROOM = { head: 0.44, thick: 0.08, eyeX: 0.12, eyeY: 0.2, eyeZ: 1.5, sunX: 0.08, sunY: 0.52 }
export const opening = (p: number) => {
  const width = Math.max(0.0006, 0.132 - 0.107 * p)
  return [0.0173 * p - width / 2, 0.0173 * p + width / 2] as const
}

const n = (value: number) => value.toFixed(4)

export const FRAGMENT = `
precision highp float;
uniform vec2 size, door, rest;
uniform float scene, p, glow, flood, eye;
uniform sampler2D grain;

const float H = ${n(ROOM.head)}, T = ${n(ROOM.thick)}, SX = ${n(ROOM.sunX)}, SY = ${n(ROOM.sunY)};
const float TL = .72, TR = .40;
const vec3 SUN = vec3(1., .79, .61), SKY = vec3(1., .85, .68), RED = vec3(.86, .030, .052);

float soft(float t) { return smoothstep(0., 1., t); }
float cdf(float t) { return smoothstep(-1., 1., t); }
float g(float t) { return exp(-t * t); }
vec3 lin(vec3 c) { return pow(c / 255., vec3(2.2)); }

float noise(vec2 q) {
  vec2 c = floor(q), f = smoothstep(0., 1., q - c);
  return texture2D(grain, (c + f + .5) / 256.).r - .5;
}
// Detail finer than a pixel fades instead of shimmering; f is its frequency, foot the size of a pixel on the surface.
float octave(vec2 q, float f, float foot) { return noise(q * f) * g(f * foot * 1.1); }

// Exact light of an even, soft-shining rectangle on a matt point; the angle is a fitted fraction instead of atan.
float edge(vec3 a, vec3 b, vec3 n) {
  float x = dot(a, b), y = abs(x);
  float v = (.8543985 + (.4965155 + .0145206 * y) * y) / (3.4175940 + (4.1616724 + y) * y);
  return dot(cross(a, b), n) * (x > 0. ? v : .5 * inversesqrt(max(1. - x * x, 1e-7)) - v);
}
float quad(vec3 at, vec3 n, vec3 a, vec3 b, vec3 c, vec3 d) {
  a = normalize(a - at); b = normalize(b - at); c = normalize(c - at); d = normalize(d - at);
  return max(0., edge(a, b, n) + edge(b, c, n) + edge(c, d, n) + edge(d, a, n));
}

// The one floor, on both sides of the wall: x its cloudiness, yzw its colour.
vec4 stone(vec2 s, float foot) {
  float cloud = octave(s + 3.1, 5., foot) * .5 + octave(s + 7.7, 17., foot) * .3;
  float speck = octave(s, 90., foot) * .32 + octave(s, 260., foot) * .4 + octave(s, 900., foot) * .3;
  return vec4(cloud, vec3(.25, .222, .20) * (1. + cloud * .24 + speck * .4));
}
float polish(float down) { return .015 + .17 * pow(1. - max(0., down), 5.); }

void main() {
  vec2 px = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 q = vec2(px.x - door.x, door.y - px.y) / scene + vec2(0., .511);
  float one = 1. / scene;
  float width = max(.0006, .132 - .107 * p), L = .0173 * p - width / 2., R = L + width, B = R - SX * T;
  float shine = min(1., width / .05);
  vec3 O = vec3(${n(ROOM.eyeX)} * eye / 1.5, ${n(ROOM.eyeY)}, eye), D = vec3(q, 0.) - O;

  vec3 base = lin(mix(vec3(28., 24., 22.), vec3(20., 17., 16.), soft((px.y / size.y - .35) * 1.7)));

  // Text stands on the two sides, so the light keeps to the middle.
  float x = q.x / 1.572 + .606, h = .511 - q.y;
  float keep = (1. - .55 * soft((.56 - x) * 4.) * soft((.55 - h) * 5.)) * (1. - .7 * soft((x - .66) * 5.)) * soft((.90 - h) * 3.6) * soft((x + .02) * 2.4);
  // On a phone the text runs across the whole width: the light is gone by rest.y and does not reach the header above rest.x.
  keep *= mix(soft((px.y / rest.x - .5) * 2.), 1., min(1., flood * 50.)) * (1. - soft((px.y - rest.y) / (rest.y - door.y - .511 * scene) * 1.25 + 1.));
  float amount = mix(keep * glow, 1., flood);
  if (amount < .003) { gl_FragColor = vec4(pow(base, vec3(1. / 2.2)), 1.); return; }

  // What the ray meets inside the room.
  float side = q.x < L ? -1. : q.x > R ? 1. : 0.;
  float tw = side < 0. ? ((L - O.x) * TL - O.z) / (D.z + D.x * TL) : side > 0. ? ((O.x - R) * TR - O.z) / (D.z - D.x * TR) : 1.;
  float tf = D.y < 0. ? -O.y / D.y : 1e5;
  bool ground = tf < tw;
  float t = min(tw, tf);
  vec3 P = O + D * t;
  vec3 N = ground ? vec3(0., 1., 0.) : side < 0. ? normalize(vec3(TL, 0., 1.)) : side > 0. ? normalize(vec3(-TR, 0., 1.)) : normalize(vec3(0., -.55, 1.));
  vec3 V = normalize(D);
  float far = t * one, foot = ground ? far * length(D) * t / max(.02, O.y) * .5 : far;

  float inside = clamp((q.x - L) / one + .5, 0., 1.) * clamp((R - q.x) / one + .5, 0., 1.) * clamp((H - q.y) / one + .5, 0., 1.) * step(0., q.y);
  vec3 color = base;
  if (inside < 1.) {
  // The bright opening as a lamp, the sun through it, and the sunlit floor as a second lamp.
  vec3 a = vec3(L, 0., 0.), b = vec3(R, 0., 0.), c = vec3(R, H, 0.), d = vec3(L, H, 0.);
  float sky = quad(P, N, a, d, c, b);
  float z = max(0., P.z), blur = .0035 + .045 * z;
  float sunX = P.x + SX * z, sunY = P.y + SY * (z + T);
  float sun = !ground ? 0. : (cdf((sunX - L) / blur) - cdf((sunX - B) / blur)) * cdf((H - sunY) / (blur * 1.4)) * step(0., B - L);
  float reach = H / SY - T;
  vec3 e = vec3(L - SX * reach, 0., reach), f = vec3(B - SX * reach, 0., reach);
  float bounce = ground || B < L ? 0. : quad(P, N, a, e, f, vec3(B, 0., 0.));

  vec2 s = ground ? P.xz : vec2(length(P.xz - vec2(side < 0. ? L : R, 0.)) * side, P.y);
  vec3 light;
  if (ground) {
    vec4 floor_ = stone(s, foot);
    float cloud = floor_.x;
    vec3 albedo = floor_.yzw;
    light = albedo * (sky * 4.5 * SKY + sun * 5.6 * SUN);
    // Honed stone: the doorway stands in it, softer the further it is from the floor.
    vec3 M = reflect(V, N);
    float k = -P.z / min(-.001, M.z), rough = .15 + .06 * cloud;
    vec2 m = P.xy + M.xy * k;
    float sx = .002 + rough * k, sy = .004 + rough * k * 2.6;
    float seen = (cdf((m.x - L) / sx) - cdf((m.x - R) / sx)) * cdf((H - m.y) / sy);
    float fresnel = polish(-V.y);
    light += fresnel * (seen * 3.2 * SKY + g((m.x - R) / (.004 + sx * .8)) * min(1., .009 / sx) * cdf((H - m.y) / sy) * 1.6 * RED);
  } else {
    float skim = octave(s + 1.7, 7., foot) * .5 + octave(s * vec2(1., .45) + 5.3, 26., foot) * .45;
    float speck = octave(s, 130., foot) * .3 + octave(s, 420., foot) * .35 + octave(s, 1300., foot) * .3;
    vec3 albedo = vec3(.40, .326, .285) * (1. + skim * .34 + speck * .36);
    light = albedo * (sky * 6. * SKY + bounce * 2.2 * SUN);
  }
  // Where two planes meet, neither sees much of the room.
  float wall = P.x < L ? P.z - (L - P.x) * TL : P.x > R ? P.z - (P.x - R) * TR : length(vec2(min(P.x - L, R - P.x), P.z));
  light *= min(1., .35 + (ground ? sqrt(max(0., wall)) * 2.2 : sqrt(P.y) * 2.4));

  // The red edge gives off a little of its own colour, most when nothing else is lit.
  float closed = soft((p - .72) / .5);
  vec3 toward = vec3(R, clamp(P.y, 0., H), 0.) - P;
  float gap = length(toward);
  light += RED * (.002 + .006 * closed) * max(0., dot(N, toward) / gap + .12) / (gap + .02) * (ground ? .9 : .7);

  color = base * (ground ? 1.06 : 1.) + light;
  }

  // Through the opening: the depth of the wall, then the day outside.
  float sillAt = 0.;
  if (inside > 0.) {
    // Depth into the wall at which the ray meets each reveal, the head or the day.
    float dl = D.x < 0. ? ((L - O.x) / D.x - 1.) * O.z : 1e5, dr = D.x > 0. ? ((R - O.x) / D.x - 1.) * O.z : 1e5, dh = D.y > 0. ? ((H - O.y) / D.y - 1.) * O.z : 1e5;
    float back = 1. + T / O.z, df = D.y < 0. ? (-O.y / D.y - 1.) * O.z : 1e5, d0 = min(min(dl, dr), dh);
    vec3 E = O + D * back;
    vec3 day = mix(vec3(2.5, 2.36, 2.14), vec3(1.7, 1.46, 1.19), soft(q.y / H));
    if (D.y < 0.) {
      float deep = 1. + df / O.z, tread = one * deep * deep * length(D) / O.y * .5;
      vec2 g0 = vec2(O.x + D.x * deep, -df);
      // The floor runs on through the wall and out into the day, until the haze takes it.
      vec3 slab = stone(g0, tread).yzw;
      day = mix(day, slab * (3.6 * SKY + 5.6 * SUN), exp(-max(0., df - T) * 2.2));
      vec3 sill = slab * ((2.25 + 1.1 * min(1., df / T)) * SKY + 5.6 * SUN * cdf((R - g0.x - SX * (T - df)) / .0035));
      sill = (sill + polish(-V.y) * 3.2 * SKY) * min(1., .35 + sqrt(max(0., min(g0.x - L, R - g0.x))) * 2.2);
      sillAt = clamp((T - df) / (tread + one) + .5, 0., 1.) * step(df, d0);
      day = mix(day, sill, sillAt);
    }
    float cover = clamp(max(max(L - E.x, E.x - R), E.y - H) / (one * back) + .5, 0., 1.);
    float u = min(d0, T) / T, y = O.y + D.y * (1. + min(d0, T) / O.z);
    vec3 w;
    if (df < d0) w = day;
    else if (dl <= d0) {
      float hit = cdf((H - y - SY * T * (1. - u)) / .006);
      w = SKY * (.16 + .34 * u) * (.9 - .3 * y / H) + SUN * .85 * hit;
    } else if (dr <= d0) w = dr < .014 ? RED * (.5 + 26. * dr) * (1.12 - .35 * y / H) : SKY * (.12 + .30 * u) * (.9 - .3 * y / H);
    else w = SKY * (.10 + .22 * u);
    if (d0 <= df) w *= 1. + .07 * octave(vec2(u * T, y), 300., one) + .08 * octave(vec2(u * T, y), 1100., one);
    vec3 view = mix(day, w, cover);
    color = mix(color, view, inside * min(1., width / .004));
  }

  // Lit air: the length of the ray's path through the sun's shaft.
  if (B > L) {
    vec2 x = vec2(O.x + SX * O.z, D.x + SX * D.z), y = vec2(O.y + SY * (O.z + T), D.y + SY * D.z);
    float t1 = (L - x.x) / x.y, t2 = (B - x.x) / x.y;
    float from = min(t1, t2), to = max(t1, t2), th = (H - y.x) / y.y;
    if (y.y > 0.) to = min(to, th); else from = max(from, th);
    from = max(from, 0.); to = min(to, min(t, 1.));
    float way = max(0., to - from) * length(D);
    float deep = max(0., O.z + D.z * mix(from, to, .5));
    color += SUN * way * (1. - inside * (1. - sillAt)) * .55 * exp(-deep * 2.1) * (1. + .5 * noise(q * 9. + 40.));
  }
  // The eye's own bloom round the opening.
  vec2 off = max(vec2(max(L - q.x, q.x - R), max(-q.y, q.y - H)), 0.);
  float away = length(off);
  color += SKY * shine * (.055 * exp(-away * 34.) + .02 * exp(-away * 8.)) * (1. - inside * (1. - sillAt));

  float line = max(.0025, 1.3 * one);
  float red = clamp((q.x - R) / one + 1., 0., 1.) * clamp((R + line - q.x) / one, 0., 1.) * clamp(q.y / one + .5, 0., 1.) * clamp((H - q.y) / one + .5, 0., 1.);
  // Its face turns to the room, so it is lit from the bright floor up; closed, it glows by itself.
  color = mix(color, RED * mix(.92, .40 + .56 * exp(-q.y * 4.6), shine), red);

  color = mix(base, color, amount);

  // A long shoulder: the day outside keeps its colour instead of turning into flat white.
  float lum = dot(color, vec3(.2126, .7152, .0722));
  color *= (1. + lum / 6.) / (1. + lum * .92);
  // The strongest channel bends before it clips, so the brightest stone keeps its grain and does not turn yellow.
  float top = color.r, over = max(0., top - .74);
  color *= (min(top, .74) + .26 * (1. - exp(-over / .16))) / max(top, 1e-4);
  color = pow(max(color, 0.), vec3(1. / 2.2));
  color = mix(color, vec3(239., 231., 220.) / 255., soft((flood - .45) / .5));
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
  gl_FragColor = vec4(color + dither / 255., 1.);
}`
