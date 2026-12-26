/** Everything on the page over the picture: numbers, arrow, messages, buttons and the small panel for the scene. */
import { type Engine, WEATHERS, type WeatherName } from '../engine';

const byId = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const NAMES: Record<WeatherName, string> = {
  clear: 'Clear',
  fair: 'Fair, small clouds',
  broken: 'Many clouds',
  feathers: 'High feather clouds',
  mackerel: 'Mackerel sky',
  veiled: 'Veiled sun',
  overcast: 'Overcast',
  rain: 'Rain',
  storm: 'Storm',
  haze: 'Haze',
};

export interface Buttons {
  start: () => void;
  camera: () => void;
  lights: () => void;
  sound: () => boolean;
  axis: (name: string, value: number) => void;
}

export class Display {
  private messageEnds = 0;
  private shown = new Map<string, string>();

  constructor(
    private engine: Engine,
    buttons: Buttons,
  ) {
    const click = (id: string, act: () => void) => {
      const b = byId<HTMLButtonElement>(id);
      b.addEventListener('click', () => {
        act();
        // else the space bar would press the button again instead of braking
        b.blur();
      });
    };
    click('start', buttons.start);
    click('camera', buttons.camera);
    click('lights', buttons.lights);
    click('sound', () => byId('sound').setAttribute('aria-pressed', String(buttons.sound())));
    click('settings', () => {
      const panel = byId<HTMLElement>('panel');
      panel.hidden = !panel.hidden;
      byId('settings').setAttribute('aria-expanded', String(!panel.hidden));
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('#touch button')) {
      const { axis, value } = b.dataset;
      b.addEventListener('pointerdown', () => buttons.axis(axis!, Number(value)));
      for (const end of ['pointerup', 'pointercancel', 'pointerleave']) {
        b.addEventListener(end, () => buttons.axis(axis!, 0));
      }
    }
    this.panel();
  }

  private panel() {
    const { daylight, weather, quality } = this.engine;
    const hour = byId<HTMLInputElement>('hour');
    hour.addEventListener('input', () => {
      daylight.hour = Number(hour.value) % 24;
    });
    const moves = byId<HTMLInputElement>('clock');
    const usual = daylight.speed;
    moves.addEventListener('change', () => {
      daylight.speed = moves.checked ? usual : 0;
    });
    const sky = byId<HTMLSelectElement>('weather');
    for (const name of Object.keys(WEATHERS) as WeatherName[]) sky.add(new Option(NAMES[name], name));
    sky.value = 'fair';
    sky.addEventListener('change', () => weather.set(sky.value as WeatherName, 6));
    const scale = byId<HTMLSelectElement>('scale');
    const sizes: [string, string][] = [
      ['Automatic', 'auto'],
      ['Full', '1'],
      ['75 %', '0.75'],
      ['55 %', '0.55'],
    ];
    for (const [text, value] of sizes) scale.add(new Option(text, value));
    scale.addEventListener('change', () => {
      quality.scale = scale.value === 'auto' ? 'auto' : Number(scale.value);
    });
    const blur = byId<HTMLInputElement>('blur');
    blur.addEventListener('change', () => {
      quality.motionBlur = blur.checked ? 1 : 0;
    });
  }

  ready() {
    const b = byId<HTMLButtonElement>('start');
    b.disabled = false;
    b.textContent = 'Start';
  }

  play() {
    byId<HTMLElement>('intro').hidden = true;
    byId<HTMLElement>('display').hidden = false;
  }

  /** Writes only what has changed. */
  text(id: string, value: string) {
    if (this.shown.get(id) === value) return;
    this.shown.set(id, value);
    byId<HTMLElement>(id).textContent = value;
  }

  lights(on: boolean) {
    byId('lights').setAttribute('aria-pressed', String(on));
  }

  say(text: string, seconds = 3) {
    this.text('message', text);
    byId('message').classList.add('show');
    this.messageEnds = seconds;
  }

  /** The arrow to the next lantern. bearing: degrees to the right. */
  next(goal: { distance: number; bearing: number } | null) {
    const arrow = byId<HTMLElement>('arrow');
    arrow.hidden = !goal;
    if (!goal) return;
    (arrow.firstElementChild as SVGElement).style.transform = `rotate(${goal.bearing.toFixed(1)}deg)`;
    this.text('distance', `${Math.round(goal.distance)} m`);
  }

  update(dt: number) {
    if (this.messageEnds > 0) {
      this.messageEnds -= dt;
      if (this.messageEnds <= 0) byId('message').classList.remove('show');
    }
    const panel = byId<HTMLElement>('panel');
    if (panel.hidden) return;
    const { hour } = this.engine.daylight;
    this.text('hourText', clock(hour * 60));
    const slider = byId<HTMLInputElement>('hour');
    if (document.activeElement !== slider) slider.value = String(hour < 4 ? hour + 24 : hour);
    const s = this.engine.stats;
    this.text(
      'numbers',
      `${s.size[0]} × ${s.size[1]} drawn, ${s.size[2]} × ${s.size[3]} shown, ${s.draws} draws`,
    );
  }
}

/** Tells people whose browser cannot show the game what to do. */
export function apologise(error: unknown) {
  const b = byId<HTMLButtonElement>('start');
  b.hidden = true;
  const p = document.createElement('p');
  p.setAttribute('role', 'alert');
  p.textContent = error instanceof Error ? error.message : String(error);
  b.after(p);
}
