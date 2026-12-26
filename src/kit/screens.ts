/** A picture that a game draws itself with the 2D canvas, for the displays in a cockpit and for signs. */
import { CanvasTexture, SRGBColorSpace } from 'three';

export class DrawnTexture {
  readonly canvas = document.createElement('canvas');
  readonly texture: CanvasTexture;
  readonly pen: CanvasRenderingContext2D;
  private wait = 0;

  /** every = seconds between two pictures. A display does not need more than about ten per second. */
  constructor(
    readonly width: number,
    readonly height: number,
    private paint: (pen: CanvasRenderingContext2D, width: number, height: number) => void,
    private every = 0.1,
  ) {
    this.canvas.width = width;
    this.canvas.height = height;
    this.pen = this.canvas.getContext('2d')!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.name = 'drawn';
    this.redraw();
  }

  redraw() {
    this.paint(this.pen, this.width, this.height);
    this.texture.needsUpdate = true;
  }

  update(dt: number) {
    this.wait -= dt;
    if (this.wait > 0) return;
    this.wait = this.every;
    this.redraw();
  }
}
