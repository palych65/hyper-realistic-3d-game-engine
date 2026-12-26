/**
 * Keyboard, mouse, touch and game controllers, read as actions ("boost") and axes ("steer") so that the rules of
 * the game do not need to know which device was used.
 */
export interface InputMap {
  /** name -> keys (KeyboardEvent.code) and buttons of a controller (numbers of the standard layout) */
  actions: Record<string, { keys?: string[]; buttons?: number[] }>;
  /** name -> keys for -1 and +1, stick of a controller, pair of its triggers */
  axes: Record<
    string,
    { minus?: string[]; plus?: string[]; stick?: number; minusButton?: number; plusButton?: number }
  >;
}

const DEAD_ZONE = 0.12;

export class Input {
  /** How far the mouse or a finger was dragged since the last picture, in CSS pixels. */
  readonly drag = { x: 0, y: 0 };
  /** Turns of the wheel or a pinch since the last picture, + = away. */
  wheel = 0;
  /** Goes true with the first key, click or touch. Browsers allow sound only after that. */
  touched = false;
  private keys = new Set<string>();
  private pressed = new Set<string>();
  private held = new Set<string>();
  private fingers = new Map<number, { x: number; y: number }>();
  private virtual = new Map<string, number>();
  private padDown = new Set<string>();

  constructor(
    private map: InputMap,
    surface: HTMLElement,
  ) {
    const actionOf = (code: string) =>
      Object.entries(map.actions)
        .filter(([, a]) => a.keys?.includes(code))
        .map(([name]) => name);
    const used = new Set([
      ...Object.values(map.actions).flatMap((a) => a.keys ?? []),
      ...Object.values(map.axes).flatMap((a) => [...(a.minus ?? []), ...(a.plus ?? [])]),
    ]);
    window.addEventListener('keydown', (e) => {
      this.touched = true;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (used.has(e.code)) e.preventDefault();
      if (!e.repeat) for (const name of actionOf(e.code)) this.pressed.add(name);
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.virtual.clear();
    });
    surface.addEventListener('pointerdown', (e) => {
      this.touched = true;
      surface.setPointerCapture(e.pointerId);
      this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    surface.addEventListener('pointermove', (e) => this.moved(e));
    for (const name of ['pointerup', 'pointercancel'] as const) {
      surface.addEventListener(name, (e) => this.fingers.delete(e.pointerId));
    }
    surface.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.wheel += Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 60);
      },
      { passive: false },
    );
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private moved(e: PointerEvent) {
    const old = this.fingers.get(e.pointerId);
    if (!old) return;
    const span = () => {
      const [a, b] = [...this.fingers.values()];
      return b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    const before = span();
    if (this.fingers.size === 1) {
      this.drag.x += e.clientX - old.x;
      this.drag.y += e.clientY - old.y;
    }
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (before) this.wheel += (before - span()) / 40;
  }

  private pad(): Gamepad | null {
    return navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard') ?? null;
  }

  /** Is it held down now? */
  down(name: string): boolean {
    if (this.virtual.get(name) || this.held.has(name)) return true;
    const a = this.map.actions[name];
    const pad = this.pad();
    return Boolean(a?.keys?.some((k) => this.keys.has(k)) || a?.buttons?.some((b) => pad?.buttons[b]?.pressed));
  }

  /** Was it pressed since the last picture? Each press counts once. */
  hit(name: string): boolean {
    const byPad = this.map.actions[name]?.buttons?.some((b) => this.pad()?.buttons[b]?.pressed) ?? false;
    const fresh = byPad && !this.padDown.has(name);
    if (byPad) this.padDown.add(name);
    else this.padDown.delete(name);
    return this.pressed.delete(name) || fresh;
  }

  /** -1..1 */
  axis(name: string): number {
    const a = this.map.axes[name];
    if (!a) return 0;
    let v = this.virtual.get(name) ?? 0;
    if (a.plus?.some((k) => this.keys.has(k))) v += 1;
    if (a.minus?.some((k) => this.keys.has(k))) v -= 1;
    const pad = this.pad();
    if (pad) {
      const stick = a.stick === undefined ? 0 : (pad.axes[a.stick] ?? 0);
      if (Math.abs(stick) > DEAD_ZONE) v += (stick - Math.sign(stick) * DEAD_ZONE) / (1 - DEAD_ZONE);
      if (a.plusButton !== undefined) v += pad.buttons[a.plusButton]?.value ?? 0;
      if (a.minusButton !== undefined) v -= pad.buttons[a.minusButton]?.value ?? 0;
    }
    return Math.max(-1, Math.min(1, v));
  }

  /** For buttons on the screen, tests and films: sets an axis or holds an action (0 = let go). */
  set(name: string, value: number) {
    if (value) this.virtual.set(name, value);
    else this.virtual.delete(name);
  }

  /** For buttons on the screen: one press. */
  press(name: string) {
    this.touched = true;
    this.pressed.add(name);
  }

  /** Call at the end of every picture. */
  endPicture() {
    this.drag.x = this.drag.y = this.wheel = 0;
    this.pressed.clear();
  }
}
