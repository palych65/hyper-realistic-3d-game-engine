/** Where the sun and the moon stand, and what light they give. */
import { clamp, cross, DEG, norm, smooth, type Vec3 } from './gpu/math';

/** Light of the sun on a plate, above the air. Every other light is measured against it. */
export const SUN_POWER = 5.2;

export class Daylight {
  /** Local solar time in hours, 12 = the sun is highest. */
  hour = 15;
  /** 1..365. 172 = longest day in the north. */
  day = 172;
  /** Degrees, north is positive. */
  latitude = 45;
  /** How many hours pass per real second. 0 = the time stands still. */
  speed = 0;
  /** Light of the moon, 0 = new moon, 1 = full moon. */
  moon = 0.6;
  /** Where the moon stands, x y z. */
  moonDirection: Vec3 = norm([-0.42, 0.5, -0.55]);
  private fixed: Vec3 | null = null;

  /**
   * Puts the sun at a fixed place instead of the one that the time gives.
   * azimuth: degrees, 0 = north (-z), 90 = east (+x). elevation: degrees above the horizon, below 0 = night.
   */
  setSun(azimuth: number, elevation: number) {
    const c = Math.cos(elevation * DEG);
    this.fixed = [Math.sin(azimuth * DEG) * c, Math.sin(elevation * DEG), -Math.cos(azimuth * DEG) * c];
  }
  /** Back to the sun of the time of day. */
  freeSun() {
    this.fixed = null;
  }

  update(dt: number) {
    if (this.speed) this.hour = (((this.hour + this.speed * dt) % 24) + 24) % 24;
  }

  /** Direction to the sun: x east, y up, z south. */
  sun(): Vec3 {
    if (this.fixed) return this.fixed;
    const tilt = 23.44 * DEG * Math.sin(((this.day - 81) / 365.25) * 2 * Math.PI);
    const turn = (this.hour - 12) * 15 * DEG;
    const la = this.latitude * DEG;
    const up = Math.sin(la) * Math.sin(tilt) + Math.cos(la) * Math.cos(tilt) * Math.cos(turn);
    const east = -Math.cos(tilt) * Math.sin(turn);
    const north = Math.cos(la) * Math.sin(tilt) - Math.sin(la) * Math.cos(tilt) * Math.cos(turn);
    return norm([east, up, -north]);
  }

  /** 0 = day, 1 = night */
  night(): number {
    return smooth(-0.015, -0.17, this.sun()[1]);
  }

  /**
   * The light that throws shadows now: the sun, or the moon when it is dark. haze: 1 = clear air.
   * `power` is its light on a plate that faces it, without clouds.
   */
  light(haze: number, cover: number): { direction: Vec3; power: Vec3; isSun: boolean; moonlight: number } {
    const sun = this.sun();
    const night = this.night();
    const moonlight = this.moon * night;
    if (sun[1] < -0.03 && night > 0.5) {
      const k = moonlight * (1 - 0.8 * cover);
      return {
        direction: norm(this.moonDirection),
        power: [0.027 * k, 0.032 * k, 0.041 * k],
        isSun: false,
        moonlight,
      };
    }
    const up = smooth(-0.02, 0.02, sun[1]) * SUN_POWER;
    const color = sunColor(sun, haze);
    return { direction: sun, power: [color[0] * up, color[1] * up, color[2] * up], isSun: true, moonlight };
  }
}

/** Colour of the sun after its way through the air. */
export function sunColor(sun: Vec3, haze: number): Vec3 {
  const up = Math.max(sun[1], -0.02);
  const degrees = Math.asin(clamp(up, -1, 1)) / DEG;
  // how much more air the light goes through than from straight above (Kasten and Young)
  const air = Math.min(38, 1 / (up + 0.15 * Math.max(3.885 + degrees, 0.2) ** -1.253));
  const mist = 3.996e-3 * 1.11 * haze * 1.2;
  const channel = (scatter: number, ozone: number) =>
    Math.exp(-air * (scatter * 8 + mist) - Math.min(air, 14) * ozone * 15);
  return [channel(5.802e-3, 0.65e-3), channel(13.558e-3, 1.881e-3), channel(33.1e-3, 0.085e-3)];
}

/** Two directions at right angles to a third one. */
export function axesFor(d: Vec3): { right: Vec3; up: Vec3 } {
  const right = norm(cross(Math.abs(d[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0], d));
  return { right, up: cross(d, right) };
}

/** Haze as the air shader wants it (1 = clear) from the visibility in kilometres. */
export const hazeOf = (visibility: number) => clamp(16 / (visibility / 1.852), 0.7, 9);
