/**
 * The game loop: rules and physics in small steps of equal length, pictures as often as the display shows them.
 * Tools (tests, screenshots, films) can stop the clock and move it by hand through `window.game`.
 */
export interface LoopParts {
  /** Rules and physics. dt is always the same, so the game runs alike on every computer. */
  step?: (dt: number) => void;
  /** Cameras, displays and the picture. dt = seconds since the last picture. */
  draw: (dt: number) => void;
}

export interface GameLoopOptions {
  /** Steps of the physics per second. */
  rate?: number;
}

export class GameLoop {
  /** Seconds of play so far. */
  time = 0;
  paused = false;
  /** 1 = real time, 0.5 = slow motion */
  speed = 1;
  /** Pictures drawn so far. */
  pictures = 0;
  private readonly dt: number;
  private left = 0;
  private last = 0;
  private byHand = false;

  constructor(
    private parts: LoopParts,
    o: GameLoopOptions = {},
  ) {
    this.dt = 1 / (o.rate ?? 120);
  }

  start() {
    const tick = (now: number) => {
      requestAnimationFrame(tick);
      if (this.byHand) return;
      const dt = this.last ? Math.min((now - this.last) / 1000, 0.1) : 1 / 60;
      this.last = now;
      this.advance(this.paused ? 0 : dt * this.speed);
    };
    requestAnimationFrame(tick);
  }

  /** Moves the game on by dt seconds and draws one picture. */
  advance(dt: number) {
    this.left += dt;
    // a computer that is far too slow plays slower instead of falling behind more and more
    for (let i = 0; this.left >= this.dt - 1e-9 && i < 24; i++) {
      this.parts.step?.(this.dt);
      this.left -= this.dt;
      this.time += this.dt;
    }
    this.left = Math.min(this.left, this.dt);
    this.parts.draw(dt);
    this.pictures++;
  }

  /** Plays on for some seconds without drawing. For tests. */
  skip(seconds: number) {
    for (let i = Math.round(seconds / this.dt); i > 0; i--) {
      this.parts.step?.(this.dt);
      this.time += this.dt;
    }
  }

  /** true = the clock stands still until somebody calls `advance`. For films and tests. */
  takeOver(byHand: boolean) {
    this.byHand = byHand;
    this.last = 0;
  }
}
