/**
 * The hovercraft of the starter game, made in code: no model files. It is also an example of how the materials
 * are used. Axes: x right, y up, -z ahead. The skirt touches the ground at y = 0.
 */
import {
  CatmullRomCurve3,
  CircleGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  type Material,
  Mesh,
  Object3D,
  PlaneGeometry,
  Raycaster,
  SphereGeometry,
  SpotLight,
  type Texture,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
} from 'three';
import { materials as M, tuneSurface } from '../engine';
import { DrawnTexture } from '../kit/screens';
import { loft, ropeGeometry, skinOver, softBox } from '../kit/shapes';

/** What the displays show and what moves. The game fills this in. */
export interface CraftState {
  speed: number;
  /** -1..1 */
  steer: number;
  throttle: number;
  /** degrees, 0 = north */
  heading: number;
  /** way to the next lantern: metres, and degrees to the right */
  next: { distance: number; bearing: number } | null;
  found: number;
  total: number;
  lights: boolean;
}

const AROUND = 96;
type Row = [number, number, number][];

/** Outline of the craft seen from above: longer than wide, blunt at the back. */
function outline(scale: number, y: number, inset = 0): Row {
  return Array.from({ length: AROUND }, (_, i) => {
    const a = (i / AROUND) * 2 * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const n = 2 / 2.9;
    const front = s < 0 ? 1.06 : 0.97;
    const x = Math.sign(c) * Math.abs(c) ** n * (1.42 - (s < 0 ? 0.16 * s * s : 0)) * scale;
    const z = Math.sign(s) * Math.abs(s) ** n * 3.05 * front * scale;
    const l = Math.hypot(x, z) || 1;
    return [x - (x / l) * inset, y, z - (z / l) * inset];
  });
}

/** Opening of the cockpit. */
function opening(y: number, grow = 0): Row {
  return Array.from({ length: AROUND }, (_, i) => {
    const a = (i / AROUND) * 2 * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const n = 2 / 4.2;
    const x = Math.sign(c) * Math.abs(c) ** n * (0.83 + grow);
    const z = 0.16 + Math.sign(s) * Math.abs(s) ** n * (1.13 + grow);
    return [x, y, z];
  });
}

const between = (a: Row, b: Row, t: number, lift = 0): Row =>
  a.map((p, i) => [
    p[0] + (b[i][0] - p[0]) * t,
    p[1] + (b[i][1] - p[1]) * t + lift,
    p[2] + (b[i][2] - p[2]) * t,
  ]);

/** The rows of these rings run inwards and upwards, so they are listed the other way round to face out. */
const rings = (rows: Row[]) =>
  skinOver(
    rows.map((r) => [...r].reverse()),
    true,
  );

export class Craft extends Group {
  readonly state: CraftState = {
    speed: 0,
    steer: 0,
    throttle: 0,
    heading: 0,
    next: null,
    found: 0,
    total: 0,
    lights: false,
  };
  /** Height of the eyes of the pilot. */
  readonly eyes = new Vector3(-0.36, 1.62, 0.52);
  readonly lamps: SpotLight[] = [];
  private screens: DrawnTexture[] = [];
  private displays: Material[] = [];
  private fans: Object3D[] = [];
  private rudders: Object3D[] = [];
  private deck!: Mesh;
  private yoke = new Group();
  private lever = new Group();
  private lampGlass = M.glow({ color: '#fff1d6', strength: 0.02 });
  private cabinGlow = M.glow({ color: '#ffb36b', strength: 0.02 });

  constructor() {
    super();
    this.name = 'hovercraft';
    this.body();
    this.cabin();
    this.dashboard();
    this.windscreen();
    this.propulsion();
    this.fittings();
  }

  private put<G extends BufferGeometry>(
    shape: G,
    material: Material,
    x = 0,
    y = 0,
    z = 0,
    parent: Object3D = this,
  ) {
    const m = new Mesh(shape, material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  // ---------------------------------------------------------------- hull, deck and skirt

  private body() {
    const rubber = M.rubber({ color: '#1b1b1c', wear: 0.5, dirt: 0.35 });
    // the skirt: a bag with many folded fingers at its lower edge
    const rows: Row[] = [];
    for (let j = 0; j <= 18; j++) {
      const t = j / 18;
      const bulge = Math.sin(Math.min(1, t * 1.08) * Math.PI) * 0.12;
      const row = outline(0.9 + 0.055 * t, 0.02 + t * 0.52, -bulge);
      rows.push(
        row.map((p, i) => {
          const fold = (1 - t) ** 1.5 * 0.045 * (i % 2 ? 1 : -1);
          const l = Math.hypot(p[0], p[2]);
          return [p[0] + (p[0] / l) * fold, p[1], p[2] + (p[2] / l) * fold];
        }),
      );
    }
    const skirt = this.put(rings(rows), rubber);
    skirt.userData.keepsWaterOut = true;

    const paint = M.paint({
      color: '#e9e6dd',
      clearcoatRoughness: 0.025,
      wear: 0.2,
      dirt: 0.12,
      exterior: true,
    });
    const accent = M.paint({ color: '#c2410c', wear: 0.2, dirt: 0.1, exterior: true });
    const side = [
      outline(0.945, 0.5),
      outline(0.985, 0.52),
      outline(1.0, 0.58),
      outline(1.0, 0.64),
      outline(0.995, 0.7),
      outline(0.98, 0.755),
      outline(0.955, 0.79),
      outline(0.92, 0.81),
    ];
    this.put(rings(side.slice(0, 5)), accent);
    const rim = opening(1.03, 0.06);
    const deck: Row[] = side.slice(4);
    for (let i = 1; i <= 14; i++) {
      const t = i / 14;
      // a crown in the deck, then up to the rim of the cockpit
      deck.push(between(side[7], rim, t, 0.05 * Math.sin(t * Math.PI) - 0.1 * Math.sin(t * Math.PI) * t));
    }
    deck.push(opening(1.055, 0.045), opening(1.062, 0.02));
    this.deck = this.put(rings(deck), paint);

    // rubber edge all round, with a thin line of polished metal on it
    const edge = new CatmullRomCurve3(
      outline(1.012, 0.6).map((p) => new Vector3(...p)),
      true,
    );
    this.put(new TubeGeometry(edge, 240, 0.035, 12, true), M.rubber({ color: '#121212' }));
    const line = new CatmullRomCurve3(
      outline(1.03, 0.6).map((p) => new Vector3(...p)),
      true,
    );
    this.put(new TubeGeometry(line, 240, 0.009, 8, true), M.metal({ brushed: 0.2, roughness: 0.16 }));

    // wooden walkways on the foredeck
    const teak = M.wood({ color: '#a27a52', grain: 'z', wear: 0.45, dirt: 0.2 });
    for (let i = -4; i <= 4; i++) {
      const length = 1.02 - 0.035 * i * i * 0.5;
      this.layOnDeck(this.put(softBox(0.088, 0.03, length, 0.006), teak), i * 0.094, -1.92);
    }
  }

  // ---------------------------------------------------------------- inside

  private cabin() {
    const trim = M.leather({ color: '#5a3520', wear: 0.35 });
    const lining = M.plastic({ color: '#26282b', roughness: 0.62, grain: 0.7 });
    const padded: Row[] = [
      opening(1.062, 0.022),
      opening(1.078, 0.0),
      opening(1.07, -0.03),
      opening(1.02, -0.045),
    ];
    this.put(rings(padded), trim);
    this.put(
      rings([opening(1.03, -0.043), opening(0.8, -0.055), opening(0.6, -0.075), opening(0.56, -0.11)]),
      lining,
    );
    const floor = this.put(
      new PlaneGeometry(1.6, 2.2),
      M.grip({ color: '#55585b', scale: 0.55 }),
      0,
      0.575,
      0.16,
    );
    floor.rotation.x = -Math.PI / 2;
    // a strip of light under the padding
    const strip = new CatmullRomCurve3(
      opening(0.985, -0.052).map((p) => new Vector3(...p)),
      true,
    );
    this.put(new TubeGeometry(strip, 200, 0.006, 6, true), this.cabinGlow);
    for (const x of [-0.36, 0.36]) this.seat(x, 0.72);
  }

  private seat(x: number, z: number) {
    const seat = new Group();
    seat.position.set(x, 0.58, z);
    this.add(seat);
    const hide = M.leather({ color: '#8a5230', wear: 0.4 });
    const dark = M.leather({ color: '#2b211c', wear: 0.25, scale: 1.1 });
    const shell = M.carbon();
    const steel = M.metal({ brushed: 0.4 });
    this.put(softBox(0.42, 0.1, 0.44, 0.045, 5), dark, 0, 0.3, 0, seat);
    this.put(softBox(0.3, 0.045, 0.4, 0.022, 4), hide, 0, 0.35, 0.0, seat);
    for (const s of [-1, 1]) this.put(softBox(0.075, 0.13, 0.44, 0.036, 5), dark, s * 0.2, 0.33, 0, seat);
    const back = new Group();
    back.position.set(0, 0.34, 0.2);
    back.rotation.x = 0.2;
    seat.add(back);
    this.put(softBox(0.44, 0.62, 0.07, 0.034, 5), dark, 0, 0.31, 0.02, back);
    this.put(softBox(0.27, 0.52, 0.04, 0.019, 4), hide, 0, 0.31, -0.022, back);
    for (const s of [-1, 1]) this.put(softBox(0.08, 0.5, 0.11, 0.038, 5), dark, s * 0.2, 0.3, -0.012, back);
    this.put(softBox(0.47, 0.64, 0.035, 0.016, 3), shell, 0, 0.31, 0.068, back);
    this.put(softBox(0.25, 0.15, 0.075, 0.034, 5), dark, 0, 0.73, 0.01, back);
    for (const s of [-1, 1])
      this.put(new CylinderGeometry(0.007, 0.007, 0.14, 12), steel, s * 0.06, 0.65, 0.02, back);
    // seams in a light thread
    const thread = M.cloth({ color: '#d8c3a0', folds: 0 });
    for (const s of [-1, 1])
      this.put(softBox(0.004, 0.5, 0.004, 0.0015, 1), thread, s * 0.128, 0.31, -0.043, back);
    this.put(softBox(0.3, 0.12, 0.3, 0.02), M.plastic({ color: '#1d1f21' }), 0, 0.12, 0.02, seat);
  }

  private dashboard() {
    const dash = new Group();
    dash.position.set(0, 1.0, -0.66);
    this.add(dash);
    const top = M.leather({ color: '#1f1a18', wear: 0.15, scale: 1.2 });
    // a long padded roll above, a varnished board below
    const roll = this.put(padding(), top, 0, 0.032, 0, dash);
    roll.rotation.x = 0.06;
    const board = new Group();
    board.position.set(0, -0.085, 0.1);
    board.rotation.x = -0.42;
    dash.add(board);
    this.put(
      softBox(1.5, 0.25, 0.03, 0.012),
      M.wood({ color: '#6e3f22', grain: 'x', gloss: 1, wear: 0.05 }),
      0,
      0,
      0,
      board,
    );
    const bezel = M.metal({ brushed: 0.3, roughness: 0.2 });
    const main = new DrawnTexture(768, 416, (p, w, h) => this.paintSpeed(p, w, h));
    const map = new DrawnTexture(768, 416, (p, w, h) => this.paintFinder(p, w, h));
    this.screens.push(main, map);
    [main, map].forEach((s, i) => {
      const x = i ? 0.09 : -0.36;
      this.put(softBox(0.37, 0.212, 0.014, 0.01), bezel, x, 0, 0.017, board);
      this.put(new PlaneGeometry(0.352, 0.1906), this.glassOf(s.texture), x, 0, 0.0246, board);
    });
    // knobs and switches on the right
    const knob = M.metal({ color: M.METALS.aluminium, brushed: 0.7 });
    const black = M.plastic({ color: '#141516', grain: 0.2 });
    for (let i = 0; i < 4; i++) {
      const k = this.put(
        new CylinderGeometry(0.019, 0.021, 0.026, 40),
        knob,
        0.36 + i * 0.085,
        0.048,
        0.028,
        board,
      );
      k.rotation.x = Math.PI / 2;
      this.put(softBox(0.003, 0.016, 0.004, 0.001, 1), black, 0.36 + i * 0.085, 0.056, 0.042, board);
      const ring = this.put(
        new TorusGeometry(0.02, 0.0025, 8, 40),
        bezel,
        0.36 + i * 0.085,
        -0.05,
        0.016,
        board,
      );
      ring.userData.noShadow = true;
      const bat = this.put(
        new CylinderGeometry(0.0035, 0.0055, 0.036, 16),
        knob,
        0.36 + i * 0.085,
        -0.045,
        0.032,
        board,
      );
      bat.rotation.x = Math.PI / 2 - 0.45 * (i % 2 ? 1 : -1);
    }
    this.controls(dash);
  }

  /** A yoke with leather grips, and a lever for the fans. */
  private controls(dash: Group) {
    const steel = M.metal({ color: '#9a9c9e', brushed: 0.6, roughness: 0.3 });
    const grip = M.leather({ color: '#201a17', wear: 0.4, scale: 0.7 });
    this.yoke.position.set(-0.36, -0.03, 0.42);
    dash.add(this.yoke);
    const column = this.put(new CylinderGeometry(0.02, 0.024, 0.36, 24), steel, -0.36, -0.09, 0.25, dash);
    column.rotation.x = Math.PI / 2 - 0.3;
    this.put(softBox(0.13, 0.075, 0.045, 0.02, 4), M.carbon(), 0, 0, 0, this.yoke);
    this.put(
      new CylinderGeometry(0.017, 0.017, 0.006, 32),
      M.metal({ color: M.METALS.brass, brushed: 0.2 }),
      0,
      0,
      0.024,
      this.yoke,
    ).rotation.x = Math.PI / 2;
    for (const s of [-1, 1]) {
      const arm = new CatmullRomCurve3([
        new Vector3(s * 0.05, -0.005, 0),
        new Vector3(s * 0.115, -0.012, 0.004),
        new Vector3(s * 0.158, 0.012, 0.006),
        new Vector3(s * 0.168, 0.06, 0.004),
        new Vector3(s * 0.158, 0.118, -0.002),
      ]);
      this.put(new TubeGeometry(arm, 40, 0.0105, 16), steel, 0, 0, 0, this.yoke);
      const hold = new CatmullRomCurve3(arm.getPoints(40).slice(21));
      this.put(new TubeGeometry(hold, 30, 0.0175, 20), grip, 0, 0, 0, this.yoke);
      this.put(new SphereGeometry(0.0176, 20, 14), grip, s * 0.158, 0.118, -0.002, this.yoke);
    }
    this.lever.position.set(0.0, -0.22, 0.52);
    dash.add(this.lever);
    this.put(softBox(0.12, 0.05, 0.26, 0.02, 4), M.carbon(), 0, -0.25, 0.52, dash);
    this.put(new CylinderGeometry(0.008, 0.01, 0.17, 20), steel, 0, 0.085, 0, this.lever);
    this.put(
      softBox(0.075, 0.034, 0.034, 0.016, 5),
      M.rubber({ color: '#17181a', wear: 0.2 }),
      0,
      0.175,
      0,
      this.lever,
    );
  }

  private windscreen() {
    const n = 40;
    const lower: Row = [];
    const upper: Row = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * 2 - 1;
      const bend = Math.abs(t) ** 2.4;
      const [x, z] = [t * 0.93, -1.12 + bend * 0.72];
      lower.push([x, (this.deckAt(x, z)?.point.y ?? 1.045) + 0.006, z]);
      upper.push([t * 0.8, 1.5 - 0.13 * bend, -0.8 + bend * 0.62]);
    }
    const rows = Array.from({ length: 9 }, (_, j) =>
      between(lower, upper, j / 8, 0.02 * Math.sin((j / 8) * Math.PI)),
    );
    // rows run upwards, points to the right as seen from ahead: turn them so that the outside faces ahead
    this.put(
      skinOver(rows.map((r) => [...r].reverse())),
      M.glass({ color: '#0b1513', opacity: 0.1, dirt: 0.25 }),
    );
    const steel = M.metal({ color: '#b9bbbd', brushed: 0.3, roughness: 0.2 });
    const frame = [...rows.map((r) => r[0]), ...upper.slice(1, -1), ...rows.map((r) => r[n]).reverse()].map(
      (p) => new Vector3(...p),
    );
    this.put(new TubeGeometry(new CatmullRomCurve3(frame), 160, 0.012, 12), steel);
    const foot = new CatmullRomCurve3(lower.map((p) => new Vector3(p[0], p[1] - 0.004, p[2])));
    this.put(new TubeGeometry(foot, 100, 0.014, 10), M.rubber());
  }

  // ---------------------------------------------------------------- fans

  private propulsion() {
    const paint = M.paint({ color: '#e9e6dd', wear: 0.15, exterior: true });
    const dark = M.paint({ color: '#22262b', flakes: 0.35, exterior: true });
    const carbon = M.carbon({ exterior: true });
    const steel = M.metal({ brushed: 0.4 });
    // ring of the duct: profile like that of a wing
    const profile = Array.from({ length: 33 }, (_, i) => {
      const a = (i / 32) * 2 * Math.PI;
      const thick = Math.sin(a) > 0 ? 0.062 : 0.028;
      return new Vector2(0.62 + thick * Math.sin(a) * (1 - 0.35 * Math.cos(a)), -0.21 * Math.cos(a));
    });
    for (const s of [-1, 1]) {
      const unit = new Group();
      unit.position.set(s * 0.7, 1.52, 2.02);
      this.add(unit);
      const duct = this.put(new LatheGeometry(profile, 96), dark, 0, 0, 0, unit);
      duct.rotation.x = Math.PI / 2;
      const lip = this.put(new TorusGeometry(0.624, 0.012, 12, 96), steel, 0, 0, -0.212, unit);
      lip.userData.noShadow = true;
      const fan = new Group();
      unit.add(fan);
      this.fans.push(fan);
      const nose = this.put(new SphereGeometry(0.105, 32, 20), steel, 0, 0, -0.05, fan);
      nose.scale.set(1, 1, 1.5);
      for (let i = 0; i < 6; i++) {
        const arm = new Group();
        arm.rotation.z = (i / 6) * 2 * Math.PI;
        fan.add(arm);
        this.put(blade(), carbon, 0, 0, 0, arm);
      }
      // struts, and vanes that steer the air
      for (let i = 0; i < 3; i++) {
        const strut = this.put(softBox(0.022, 0.56, 0.09, 0.01), steel, 0, 0, 0.13, unit);
        strut.rotation.z = (i / 3) * 2 * Math.PI + Math.PI / 6;
        strut.position.set(-Math.sin(strut.rotation.z) * 0.33, Math.cos(strut.rotation.z) * 0.33, 0.13);
      }
      for (const x of [-0.24, 0.24]) {
        const vane = new Group();
        vane.position.set(x, 0, 0.235);
        unit.add(vane);
        this.rudders.push(vane);
        const plate = softBox(0.02, 0.98, 0.2, 0.0095, 3);
        this.put(plate, paint, 0, 0, 0.08, vane);
      }
      const pylon = loft(
        [
          { z: 1.7, width: 0.1, low: 0.7, high: 0.92, power: 3 },
          { z: 1.86, width: 0.3, low: 0.7, high: 0.95, power: 3 },
          { z: 2.1, width: 0.34, low: 0.7, high: 0.97, power: 3 },
          { z: 2.35, width: 0.2, low: 0.7, high: 0.93, power: 3 },
        ],
        32,
        5,
      );
      this.put(pylon, paint, s * 0.7, 0, 0);
    }
    // cover of the engine between the fans
    const cover = loft(
      [
        { z: 1.36, width: 0.5, low: 0.74, high: 1.0, power: 3.4 },
        { z: 1.55, width: 0.74, low: 0.72, high: 1.13, power: 3.4 },
        { z: 2.1, width: 0.66, low: 0.72, high: 1.16, power: 3.4 },
        { z: 2.55, width: 0.44, low: 0.72, high: 0.96, power: 3 },
      ],
      56,
      6,
    );
    this.put(cover, dark);
    const slot = M.plastic({ color: '#0c0d0e', grain: 0.1 });
    for (let i = 0; i < 6; i++)
      this.put(softBox(0.34, 0.012, 0.022, 0.005, 2), slot, 0, 1.158, 1.72 + i * 0.055);
  }

  // ---------------------------------------------------------------- lamps, ropes, cleats

  private fittings() {
    const steel = M.metal({ brushed: 0.15, roughness: 0.14 });
    const lens = M.glass({ color: '#101312', opacity: 0.08, dirt: 0.1 });
    for (const s of [-1, 1]) {
      const pod = new Group();
      pod.position.set(s * 0.52, 0.915, -2.42);
      pod.rotation.y = -s * 0.06;
      this.add(pod);
      const shell = loft(
        [
          { z: -0.14, width: 0.24, low: -0.075, high: 0.075, power: 3 },
          { z: 0.02, width: 0.26, low: -0.09, high: 0.085, power: 3 },
          { z: 0.24, width: 0.14, low: -0.08, high: 0.0, power: 2.6 },
        ],
        40,
        5,
      );
      this.put(shell, M.paint({ color: '#22262b', flakes: 0.35, exterior: true }), 0, 0, 0, pod);
      for (const x of [-0.055, 0.055]) {
        const cup = this.put(
          new CylinderGeometry(0.046, 0.026, 0.05, 40, 1, true),
          M.metal({ brushed: 0, roughness: 0.05 }),
          x,
          0,
          -0.128,
          pod,
        );
        cup.rotation.x = -Math.PI / 2;
        const lamp = this.put(new CircleGeometry(0.03, 32), this.lampGlass, x, 0, -0.112, pod);
        lamp.rotation.y = Math.PI;
      }
      const dome = loft(
        [
          { z: -0.174, width: 0.17, low: -0.045, high: 0.045, power: 2.6 },
          { z: -0.165, width: 0.218, low: -0.065, high: 0.065, power: 3 },
          { z: -0.139, width: 0.239, low: -0.0745, high: 0.0745, power: 3 },
        ],
        40,
        5,
      );
      const cover = this.put(dome, lens, 0, 0, 0, pod);
      cover.userData.noShadow = true;
      const light = new SpotLight('#ffe3b8', 0, 130, 0.42, 0.75);
      // in front of the bow, or the lamps would light the deck
      light.position.set(s * 0.52, 0.92, -3.6);
      light.target.position.set(s * 0.9, -0.9, -23);
      this.add(light, light.target);
      this.lamps.push(light);
    }
    // a grab rail on each side of the foredeck
    for (const s of [-1, 1]) {
      const rail = new CatmullRomCurve3([
        new Vector3(s * 0.74, 0.86, -2.02),
        new Vector3(s * 0.76, 0.98, -1.96),
        new Vector3(s * 0.88, 1.03, -1.5),
        new Vector3(s * 0.99, 1.02, -1.02),
        new Vector3(s * 1.0, 0.88, -0.94),
      ]);
      this.put(new TubeGeometry(rail, 64, 0.0125, 14), steel);
      this.cleat(s * 0.72, -2.12, steel);
      this.cleat(s * 1.14, 1.2, steel);
    }
    this.coil();
  }

  private cleat(x: number, z: number, steel: Material) {
    const g = new Group();
    this.add(g);
    this.layOnDeck(g, x, z);
    for (const d of [-0.03, 0.03])
      this.put(new CylinderGeometry(0.011, 0.015, 0.045, 18), steel, 0, 0.02, d, g);
    const horn = this.put(new CylinderGeometry(0.0115, 0.0115, 0.19, 18), steel, 0, 0.047, 0, g);
    horn.rotation.x = Math.PI / 2;
    for (const d of [-1, 1]) this.put(new SphereGeometry(0.0115, 16, 12), steel, 0, 0.047, d * 0.095, g);
  }

  private deckAt(x: number, z: number) {
    return new Raycaster(new Vector3(x, 3, z), new Vector3(0, -1, 0)).intersectObject(this.deck)[0];
  }

  /** Finds the height and the slope of the deck at a place and puts a thing there. */
  private layOnDeck(thing: Object3D, x: number, z: number) {
    const hit = this.deckAt(x, z);
    if (!hit?.face) return;
    thing.position.copy(hit.point);
    thing.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), hit.face.normal);
  }

  /** A rope laid out in a flat coil on the foredeck. */
  private coil() {
    const points: Vector3[] = [];
    for (let i = 0; i <= 150; i++) {
      const a = (i / 22) * 2 * Math.PI;
      const r = 0.055 + 0.0165 * (a / (2 * Math.PI));
      points.push(new Vector3(Math.cos(a) * r, 0.008 + 0.002 * Math.sin(a * 5.3), Math.sin(a) * r));
    }
    points.push(new Vector3(0.2, 0.007, 0.12), new Vector3(0.26, 0.007, 0.02), new Vector3(0.29, 0.02, -0.05));
    const rope = ropeGeometry(new CatmullRomCurve3(points), 0.0145, 900, 12);
    const m = this.put(rope, M.rope({ color: '#d9cdb0', diameter: 0.0145 }));
    this.layOnDeck(m, 0.64, -1.56);
  }

  // ---------------------------------------------------------------- displays

  private glassOf(map: Texture) {
    const m = M.screen({ map });
    this.displays.push(m);
    return m;
  }

  private paintSpeed(p: CanvasRenderingContext2D, w: number, h: number) {
    const s = this.state;
    p.fillStyle = '#05080c';
    p.fillRect(0, 0, w, h);
    const x = w * 0.36;
    const y = h * 0.6;
    const r = h * 0.44;
    const from = Math.PI * 0.8;
    const to = Math.PI * 2.2;
    p.lineCap = 'butt';
    p.lineWidth = 20;
    p.strokeStyle = '#14202b';
    p.beginPath();
    p.arc(x, y, r, from, to);
    p.stroke();
    p.strokeStyle = '#ff8a3c';
    p.beginPath();
    p.arc(x, y, r, from, from + (to - from) * Math.min(1, (s.speed * 3.6) / 100));
    p.stroke();
    p.strokeStyle = '#8fa3b3';
    p.lineWidth = 3;
    for (let i = 0; i <= 10; i++) {
      const a = from + ((to - from) * i) / 10;
      p.beginPath();
      p.moveTo(x + Math.cos(a) * (r - 16), y + Math.sin(a) * (r - 16));
      p.lineTo(x + Math.cos(a) * (r - 30), y + Math.sin(a) * (r - 30));
      p.stroke();
    }
    p.textAlign = 'center';
    p.fillStyle = '#f3f7fa';
    p.font = '600 124px system-ui, sans-serif';
    p.fillText(String(Math.round(s.speed * 3.6)), x, y + 34);
    p.font = '500 30px system-ui, sans-serif';
    p.fillStyle = '#8fa3b3';
    p.fillText('km/h', x, y + 80);
    // the fans on the right
    p.textAlign = 'left';
    p.fillText('FANS', w * 0.76, h * 0.2);
    p.fillStyle = '#14202b';
    p.fillRect(w * 0.76, h * 0.26, 62, h * 0.58);
    p.fillStyle = s.throttle < 0 ? '#58a6ff' : '#4fd08a';
    const full = h * 0.58 * Math.abs(s.throttle);
    p.fillRect(w * 0.76, h * 0.84 - full, 62, full);
    p.fillStyle = s.lights ? '#ffd27a' : '#26323d';
    p.beginPath();
    p.arc(w * 0.94, h * 0.18, 15, 0, 7);
    p.fill();
  }

  private paintFinder(p: CanvasRenderingContext2D, w: number, h: number) {
    const s = this.state;
    p.fillStyle = '#05080c';
    p.fillRect(0, 0, w, h);
    const x = w * 0.34;
    const y = h * 0.54;
    p.strokeStyle = '#1b3a35';
    p.lineWidth = 3;
    for (const r of [60, 115, 170]) {
      p.beginPath();
      p.arc(x, y, r, 0, 7);
      p.stroke();
    }
    p.textAlign = 'center';
    p.font = '600 30px system-ui, sans-serif';
    p.fillStyle = '#6fd8b8';
    ['N', 'E', 'S', 'W'].forEach((t, i) => {
      const a = ((i * 90 - s.heading - 90) * Math.PI) / 180;
      p.fillText(t, x + Math.cos(a) * 146, y + Math.sin(a) * 146 + 10);
    });
    p.fillStyle = '#e8fff7';
    p.beginPath();
    p.moveTo(x, y - 24);
    p.lineTo(x + 15, y + 18);
    p.lineTo(x - 15, y + 18);
    p.fill();
    if (s.next) {
      const a = ((s.next.bearing - 90) * Math.PI) / 180;
      const r = Math.min(170, 24 + s.next.distance * 0.42);
      const spot = p.createRadialGradient(
        x + Math.cos(a) * r,
        y + Math.sin(a) * r,
        2,
        x + Math.cos(a) * r,
        y + Math.sin(a) * r,
        24,
      );
      spot.addColorStop(0, '#ffe0a3');
      spot.addColorStop(0.35, '#ff9a3c');
      spot.addColorStop(1, 'rgba(255,140,50,0)');
      p.fillStyle = spot;
      p.fillRect(0, 0, w, h);
    }
    p.textAlign = 'left';
    p.fillStyle = '#8fa3b3';
    p.font = '500 30px system-ui, sans-serif';
    p.fillText('LANTERNS', w * 0.67, h * 0.24);
    p.fillText('NEXT', w * 0.67, h * 0.62);
    p.fillStyle = '#f3f7fa';
    p.font = '600 72px system-ui, sans-serif';
    p.fillText(`${s.found}/${s.total}`, w * 0.67, h * 0.43);
    p.fillText(s.next ? `${Math.round(s.next.distance)} m` : 'none', w * 0.67, h * 0.81);
  }

  /** Moves the fans, the rudders and the controls, and draws the displays. */
  update(dt: number, dark: number) {
    const s = this.state;
    const spin = 9 + Math.abs(s.throttle) * 26;
    this.fans.forEach((f, i) => (f.rotation.z += (i ? 1 : -1) * spin * dt));
    for (const r of this.rudders) r.rotation.y += (s.steer * 0.5 - r.rotation.y) * Math.min(1, dt * 8);
    this.yoke.rotation.z += (-s.steer * 0.9 - this.yoke.rotation.z) * Math.min(1, dt * 9);
    this.lever.rotation.x += (-0.45 * s.throttle - this.lever.rotation.x) * Math.min(1, dt * 6);
    this.lampGlass.emissiveIntensity = s.lights ? 9 : 0.02;
    this.cabinGlow.emissiveIntensity = 0.02 + dark * 0.035;
    for (const l of this.lamps) l.intensity = s.lights ? 17 : 0;
    // displays dim themselves in the dark
    for (const m of this.displays) tuneSurface(m, { special: [1.1 - 0.96 * dark] });
    for (const t of this.screens) t.update(dt);
  }
}

/** The padded top of the dashboard: curved towards the front, thin at the edge. */
function padding(): BufferGeometry {
  const rows: Row[] = [];
  for (let j = 0; j <= 40; j++) {
    const t = (j / 40) * 2 - 1;
    const x = t * 0.775;
    const front = -0.27 + 0.17 * Math.abs(t) ** 2.6;
    const back = 0.115 - 0.03 * t * t;
    const thick = 0.034 * (1 - 0.35 * t ** 4);
    rows.push(
      Array.from({ length: 28 }, (_, i) => {
        const a = (i / 28) * 2 * Math.PI;
        const u = Math.sign(Math.cos(a)) * Math.abs(Math.cos(a)) ** 0.55;
        const v = Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.8;
        const crown = 0.022 * (1 - u * u);
        return [x, v * thick + crown, (front + back) / 2 - (u * (back - front)) / 2];
      }),
    );
  }
  return skinOver(rows, true);
}

let bladeShape: BufferGeometry | null = null;
/** One blade of a fan: twisted, thinner towards its end. */
function blade(): BufferGeometry {
  if (bladeShape) return bladeShape;
  const rows: Row[] = [];
  for (let j = 0; j <= 14; j++) {
    const t = j / 14;
    const r = 0.07 + t * 0.515;
    const wide = 0.075 + 0.05 * Math.sin(t * Math.PI * 0.85);
    const twist = 1.05 - 0.62 * t;
    const thick = 0.011 * (1 - 0.6 * t);
    rows.push(
      Array.from({ length: 20 }, (_, i) => {
        const a = (i / 20) * 2 * Math.PI;
        const u = Math.cos(a) * wide;
        const v = Math.sin(a) * thick * (1 + 0.5 * Math.cos(a));
        return [u * Math.cos(twist) - v * Math.sin(twist), r, u * Math.sin(twist) + v * Math.cos(twist)];
      }),
    );
  }
  return (bladeShape = skinOver(rows, true));
}
