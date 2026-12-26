/**
 * A block of numbers for the shaders. The fields are listed once: from this list come both the WGSL text of
 * the struct and the places of the fields in memory, so the two can never drift apart.
 */

/** Sizes in floats of what a field may hold. `Lamp` is the only struct of our own in a block. */
const FLOATS: Record<string, number> = { mat4x4f: 16, vec4f: 4, Lamp: 12 };

export class UniformBlock<K extends string> {
  /** WGSL text of the struct. */
  readonly wgsl: string;
  /** Size in floats. */
  readonly length: number;
  private readonly places = {} as Record<K, number>;

  /** fields: name -> WGSL type, for example { sun: 'vec4f', waves: 'array<vec4f, 11>' } */
  constructor(name: string, fields: Record<K, string>) {
    let at = 0;
    const lines: string[] = [];
    for (const [key, type] of Object.entries(fields) as [K, string][]) {
      const array = /^array<(\w+), (\d+)>$/.exec(type);
      const floats = array ? FLOATS[array[1]] * Number(array[2]) : FLOATS[type];
      if (!floats) throw new Error(`UniformBlock ${name}: unknown type "${type}" of "${key}"`);
      this.places[key] = at;
      at += floats;
      lines.push(`  ${key}: ${type},`);
    }
    this.length = at;
    this.wgsl = `struct ${name} {\n${lines.join('\n')}\n}\n`;
  }

  /** Writes numbers into a field. `skip` = floats to leave out at its start, `base` = start of the block in `target`. */
  set(target: Float32Array, field: K, values: ArrayLike<number>, skip = 0, base = 0) {
    const at = base + this.places[field] + skip;
    for (let i = 0; i < values.length; i++) target[at + i] = values[i];
  }
}
