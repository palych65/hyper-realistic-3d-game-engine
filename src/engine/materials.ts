/**
 * Materials. Every function here returns an ordinary three.js material with a note in `userData.surface` that
 * tells the shader (shaders/surface.wgsl) which kind of real surface it is. The fine structure (the grain of
 * wood, the weave of cloth, the brush marks on steel) is worked out in code and needs no picture files.
 *
 * Any other three.js material works as well, for example those of a loaded glTF model: it is drawn from its
 * colour, roughness, metalness, clear coat, sheen, normal map and so on.
 */
import { Color, type ColorRepresentation, DoubleSide, MeshPhysicalMaterial, type Texture } from 'three';

/** Order = number of the kind in shaders/surface.wgsl. */
export const KINDS = [
  'standard',
  'paint',
  'plastic',
  'wood',
  'metal',
  'carbon',
  'glass',
  'cloth',
  'leather',
  'rubber',
  'rope',
  'skin',
  'concrete',
  'stone',
  'asphalt',
  'ground',
  'foliage',
  'canvas',
  'screen',
  'glow',
  'grip',
] as const;
export type Kind = (typeof KINDS)[number];

export interface Surface {
  kind: Kind;
  /** Size of the fine structure, 1 = as in life. */
  scale?: number;
  /** Scratches, rust, rubbed edges, 0..1 */
  wear?: number;
  /** Dust and stains, 0..1 */
  dirt?: number;
  /** How much water the surface takes in when it rains, 0 = it only gets drops, 1 = it goes dark. */
  soak?: number;
  /** Always this wet, 0..1, whatever the weather. */
  wet?: number;
  /** Share of the light that comes through from behind, for sails, leaves, lamp shades. */
  translucency?: number;
  /** Numbers with a meaning of their own for each kind, see the functions below. */
  special?: [number?, number?, number?, number?];
  /** The outside of the object in focus: it mirrors the sky and not the inside of the cockpit. */
  exterior?: boolean;
  /** A flat floor at the height of `engine.mirrorHeight`: it mirrors the scene when it is smooth or wet. */
  mirror?: boolean;
}

/** What all functions below take. */
export interface Look {
  color?: ColorRepresentation;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  map?: Texture | null;
  scale?: number;
  wear?: number;
  dirt?: number;
  wet?: number;
  exterior?: boolean;
  mirror?: boolean;
}

function make(
  kind: Kind,
  look: Look,
  defaults: Look & { metalness?: number; sheen?: number },
  more: Partial<Surface> = {},
) {
  const l = { ...defaults, ...look };
  const material = new MeshPhysicalMaterial({
    color: new Color(l.color ?? '#ffffff'),
    roughness: l.roughness ?? 0.6,
    metalness: l.metalness ?? 0,
    clearcoat: l.clearcoat ?? 0,
    clearcoatRoughness: l.clearcoatRoughness ?? 0.1,
    sheen: l.sheen ?? 0,
    map: l.map ?? null,
  });
  const surface: Surface = {
    kind,
    scale: l.scale,
    wear: l.wear,
    dirt: l.dirt,
    wet: l.wet,
    exterior: l.exterior,
    mirror: l.mirror,
    ...more,
  };
  material.userData.surface = surface;
  material.name = kind;
  return material;
}

/** Car paint: colour under a clear coat. flakes = metal flakes in it, 0..1 */
export const paint = (look: Look & { flakes?: number } = {}) =>
  make(
    'paint',
    look,
    { color: '#b3121d', roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.03, wear: 0.15, dirt: 0.1 },
    { special: [look.flakes ?? 0] },
  );

/** Moulded plastic with a fine grain. grain = how deep it is, 0..1 */
export const plastic = (look: Look & { grain?: number } = {}) =>
  make(
    'plastic',
    look,
    { color: '#2a2c2f', roughness: 0.5, wear: 0.2, dirt: 0.15 },
    { special: [look.grain ?? 0.5] },
  );

/** Wood. grain = the axis of the object along which it runs; gloss = varnish, 0..1 */
export const wood = (look: Look & { grain?: 'x' | 'y' | 'z'; gloss?: number } = {}) =>
  make(
    'wood',
    look,
    {
      color: '#8a5a34',
      roughness: 0.62,
      clearcoat: look.gloss ?? 0,
      clearcoatRoughness: 0.08,
      wear: 0.2,
      dirt: 0.25,
    },
    { special: [{ z: 0, x: 1, y: 2 }[look.grain ?? 'z']], soak: (look.gloss ?? 0) > 0.5 ? 0.1 : 0.8 },
  );

/** How bright common metals are, for `metal({ color })`. */
export const METALS = {
  steel: '#c9c5bd',
  aluminium: '#e3e4e6',
  gold: '#ffd488',
  copper: '#f5b79a',
  brass: '#e8c777',
  titanium: '#bcb3a8',
  chrome: '#dfe2e4',
} as const;

/** Bare metal. brushed = length of the brush marks, 0 = polished; wear brings scratches and rust. */
export const metal = (look: Look & { brushed?: number } = {}) =>
  make(
    'metal',
    look,
    { color: METALS.steel, roughness: 0.22, metalness: 1, wear: 0.15, dirt: 0.1 },
    { special: [look.brushed ?? 0.5] },
  );

/** Carbon fibre under clear lacquer. */
export const carbon = (look: Look = {}) =>
  make('carbon', look, {
    color: '#1b1c1e',
    roughness: 0.36,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    wear: 0.1,
    dirt: 0.05,
  });

/** Window glass. tint = its colour, opacity = how much of what is behind it is hidden. */
export const glass = (look: Look & { opacity?: number } = {}) => {
  const m = make('glass', look, { color: '#0c1412', roughness: 0.03, wear: 0.1, dirt: 0.15 });
  m.transparent = true;
  m.opacity = look.opacity ?? 0.12;
  return m;
};

/** Woven cloth. folds = small creases, 0..1 */
export const cloth = (look: Look & { folds?: number; sheen?: number } = {}) =>
  make(
    'cloth',
    look,
    { color: '#6d7f8c', roughness: 0.92, sheen: look.sheen ?? 0.5, dirt: 0.1 },
    { special: [look.folds ?? 0.3], soak: 1 },
  );

/** Leather. */
export const leather = (look: Look = {}) =>
  make('leather', look, { color: '#6b3f25', roughness: 0.5, wear: 0.3, dirt: 0.1 }, { soak: 0.3 });

/** Rubber: tyres, seals, skirts. */
export const rubber = (look: Look = {}) =>
  make('rubber', look, { color: '#161616', roughness: 0.78, wear: 0.3, dirt: 0.35 }, { soak: 0.1 });

/** Braided rope. The geometry has to come from `ropeGeometry` in the kit; diameter in metres. */
export const rope = (look: Look & { diameter?: number } = {}) =>
  make(
    'rope',
    look,
    { color: '#d8cfb8', roughness: 0.8, sheen: 0.35 },
    { special: [look.diameter ?? 0.012], soak: 1 },
  );

/** Human skin: a little light comes through it. */
export const skin = (look: Look = {}) =>
  make('skin', look, { color: '#c98d6b', roughness: 0.46 }, { translucency: 0.04 });

/** Poured concrete. */
export const concrete = (look: Look = {}) =>
  make('concrete', look, { color: '#8f8c85', roughness: 0.88, wear: 0.4, dirt: 0.4 }, { soak: 0.9 });

/** Natural rock. */
export const stone = (look: Look = {}) =>
  make('stone', look, { color: '#7d7469', roughness: 0.85, wear: 0.5, dirt: 0.3 }, { soak: 0.7 });

/** Road surface. puddles = share of the low places that stand under water, 0..1 */
export const asphalt = (look: Look & { puddles?: number } = {}) =>
  make(
    'asphalt',
    look,
    { color: '#3a3a3b', roughness: 0.86, dirt: 0.4 },
    { special: [look.puddles ?? 0], soak: 0.8 },
  );

/**
 * Land: sand near the water, grass on flat ground, rock where it is steep. `color` is the colour of the grass.
 * sand = height in metres up to which there is sand, rock = how steep it has to be for rock (cosine, 0..1),
 * dry = how yellow the grass is, 0..1
 */
export const ground = (look: Look & { sand?: number; rock?: number; dry?: number } = {}) =>
  make(
    'ground',
    look,
    { color: '#5c6b2f', roughness: 0.92 },
    { special: [look.sand ?? 1.6, look.rock ?? 0.8, look.dry ?? 0.35], soak: 0.7 },
  );

/** Leaves and grass blades: thin, seen from both sides, light comes through. */
export const foliage = (look: Look & { translucency?: number } = {}) => {
  const m = make(
    'foliage',
    look,
    { color: '#6f8a35', roughness: 0.6 },
    { translucency: look.translucency ?? 0.5 },
  );
  m.side = DoubleSide;
  return m;
};

/** Thin cloth that light comes through: sails, awnings, lamp shades, flags. */
export const canvas = (look: Look & { translucency?: number } = {}) => {
  const m = make(
    'canvas',
    look,
    { color: '#e9e4d8', roughness: 0.7, dirt: 0.15 },
    { translucency: look.translucency ?? 0.4, soak: 0.4 },
  );
  m.side = DoubleSide;
  return m;
};

/** A display behind glass. map = the picture on it, for example a CanvasTexture; brightness 1 = readable in sunlight. */
export const screen = (look: Look & { brightness?: number } = {}) =>
  make('screen', look, { color: '#ffffff', roughness: 0.06, dirt: 0.2 }, { special: [look.brightness ?? 1] });

/** Shines by itself and takes no light from outside. strength 1 = as bright as white paper in the sun. */
export const glow = (look: Look & { strength?: number } = {}) => {
  const m = make('glow', look, { color: '#ffffff' });
  m.emissive.copy(m.color);
  m.emissiveIntensity = look.strength ?? 1;
  return m;
};

/** Moulded non-slip pattern on floors and steps. */
export const grip = (look: Look = {}) =>
  make('grip', look, { color: '#8e9092', roughness: 0.6, dirt: 0.3 }, { soak: 0.3 });

/** Changes only some numbers of the surface of a material, also of one that comes from a model file. */
export function tuneSurface(material: { userData: Record<string, unknown> }, change: Partial<Surface>) {
  const old = material.userData.surface as Surface | undefined;
  material.userData.surface = { ...(old ?? { kind: 'standard' }), ...change };
}
