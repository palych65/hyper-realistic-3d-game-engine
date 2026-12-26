/** How the hovercraft moves. Only numbers, no pictures: tests can run it without a browser. */
export interface Controls {
  /** -1..1, + = right */
  steer: number;
  /** -1..1 */
  throttle: number;
  brake: boolean;
}

export interface Ground {
  /** Height of the water or the land at a place. */
  surface: (x: number, z: number) => number;
  /** true where there is water */
  isWater: (x: number, z: number) => boolean;
  obstacles: { x: number; z: number; radius: number }[];
}

const G = 9.81;
/** Metres from the middle to the four points that feel the ground. */
const HALF_LENGTH = 2.3;
const HALF_WIDTH = 1.05;
/** Radius of the craft for bumping into things. */
const RADIUS = 1.7;
/** Farther out than this a current brings the craft back. */
const EDGE = 460;

export class Driving {
  x = 0;
  z = 0;
  y = 0;
  /** Radians, 0 = north (-z), + = to the right */
  heading = 0;
  pitch = 0;
  roll = 0;
  vx = 0;
  vz = 0;
  /** How hard the last bump was, m/s. The game sets it back to 0. */
  bump = 0;
  thrust = 0;
  private vy = 0;
  private turning = 0;
  private pitchSpeed = 0;
  private rollSpeed = 0;

  private ground: Ground;

  constructor(ground: Ground) {
    this.ground = ground;
  }

  place(x: number, z: number, degrees: number) {
    Object.assign(this, {
      x,
      z,
      heading: (degrees * Math.PI) / 180,
      vx: 0,
      vz: 0,
      vy: 0,
      turning: 0,
      pitch: 0,
      roll: 0,
    });
    this.y = this.ground.surface(x, z);
  }

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  /** Sideways speed, m/s: a hovercraft slides through its turns. */
  get slide() {
    return this.vx * Math.cos(this.heading) + this.vz * Math.sin(this.heading);
  }

  step(dt: number, c: Controls) {
    const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
    // the fans need a moment to spin up
    this.thrust += (c.throttle - this.thrust) * (1 - Math.exp(-dt * 2.2));
    const push = this.thrust * (this.thrust > 0 ? 7.2 : 3.2);
    const ahead = this.vx * sin - this.vz * cos;
    const side = this.slide;
    // little friction ahead, a bit more sideways; the skirt drags when the pilot brakes
    const brake = c.brake ? 1.5 : 0;
    const dry = this.ground.isWater(this.x, this.z) ? 0 : 0.16;
    const aAhead = push - ahead * (0.11 + dry + brake) - 0.0062 * ahead * Math.abs(ahead);
    const aSide = -side * (0.42 + dry + brake) - 0.02 * side * Math.abs(side);

    const h = (forward: number, right: number) =>
      this.ground.surface(this.x + sin * forward + cos * right, this.z - cos * forward + sin * right);
    const [front, back, left, right] = [
      h(HALF_LENGTH, 0),
      h(-HALF_LENGTH, 0),
      h(0, -HALF_WIDTH),
      h(0, HALF_WIDTH),
    ];
    const slopeAhead = (front - back) / (2 * HALF_LENGTH);
    const slopeSide = (right - left) / (2 * HALF_WIDTH);
    const fAhead = aAhead - G * slopeAhead * 0.75;
    const fSide = aSide - G * slopeSide * 0.75;
    this.vx += (fAhead * sin + fSide * cos) * dt;
    this.vz += (-fAhead * cos + fSide * sin) * dt;

    // rudders work with the air of the fans and with the wind of driving
    const grip = 0.35 + 0.65 * Math.min(1, Math.abs(this.thrust) + Math.abs(ahead) / 14);
    this.turning += (c.steer * 1.55 * grip - this.turning * 1.55) * dt * 1.6;
    this.heading += this.turning * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.stayInside(dt);
    this.collide();

    // the cushion of air is a soft spring
    const rest = (front + back + left + right + 2 * h(0, 0)) / 6;
    this.vy += ((rest - this.y) * 42 - this.vy * 7.5) * dt;
    this.y += this.vy * dt;
    const pitchGoal = Math.atan(slopeAhead) + this.thrust * 0.022 - aAhead * 0.002;
    const rollGoal = -Math.atan(slopeSide) - this.turning * 0.075 * Math.min(1, this.speed / 8);
    this.pitchSpeed += ((pitchGoal - this.pitch) * 30 - this.pitchSpeed * 6) * dt;
    this.rollSpeed += ((rollGoal - this.roll) * 30 - this.rollSpeed * 6) * dt;
    this.pitch += this.pitchSpeed * dt;
    this.roll += this.rollSpeed * dt;
  }

  private stayInside(dt: number) {
    const far = Math.hypot(this.x, this.z);
    if (far < EDGE) return;
    const back = (far - EDGE) * 0.3;
    this.vx -= (this.x / far) * back * dt;
    this.vz -= (this.z / far) * back * dt;
  }

  private collide() {
    for (const o of this.ground.obstacles) {
      const dx = this.x - o.x;
      const dz = this.z - o.z;
      const reach = o.radius + RADIUS;
      const far = Math.hypot(dx, dz);
      if (far > reach || far < 1e-4) continue;
      const [nx, nz] = [dx / far, dz / far];
      this.x = o.x + nx * reach;
      this.z = o.z + nz * reach;
      const into = this.vx * nx + this.vz * nz;
      if (into >= 0) continue;
      this.vx -= 1.35 * into * nx;
      this.vz -= 1.35 * into * nz;
      this.bump = Math.max(this.bump, -into);
    }
  }
}
