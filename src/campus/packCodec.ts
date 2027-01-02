/**
 * The reference's outdoor packs (`live/campus-mirror/campus/*.pack`: hoo-knows' campus archive's `scene/campus/`, D2),
 * unpacked as its viewer's `pack-codec.js` unpacks them, ported line for line. Imports nothing, so node's tests can
 * read the packs with it (`referenceOutdoor.test.mjs`).
 *
 * A pack is a gzip file. Unpacked, it has the length of a list (uint32), the list (JSON), and the data of all the
 * list's arrays, one after another. The list: [[id, { name: [type, size, n, normalised, coding, …] }], …]. An array
 * holds n items of `size` numbers; type is that of a typed array, or 'Half' for 16-bit floats. Every coding reads whole
 * numbers in columns: first the lowest byte of each, then the next one, and so on.
 */

type Typed = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array;
type TypedCtor = new (n: number) => Typed;

const TYPES: Record<string, TypedCtor> = { Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Float32Array, Half: Uint16Array };

/** One array of a part: its numbers, how many make an item, whether they're normalised, whether they're 16-bit floats. */
export interface PackArray {
  data: Typed;
  size: number;
  normalised: boolean;
  half: boolean;
}
export type PackPart = Record<string, PackArray>;

interface Reader {
  plain(n: number, bytes: number): Uint8Array | Uint32Array;
  deltas(n: number, bytes: number): Uint8Array | Uint32Array;
  skip(bytes: number): void;
  readonly at: number;
}

/** Reads columns from `u8`, one after another. deltas(): the zigzag differences between neighbours, which wrap around at the numbers' size. */
function reader(u8: Uint8Array, at: number): Reader {
  /** Only to be read: numbers of one byte are not copied. */
  function plain(n: number, bytes: number): Uint8Array | Uint32Array {
    const low = at, high = at + n;
    at += n * bytes;
    if (bytes === 1) return u8.subarray(low, high);
    const out = new Uint32Array(n);
    if (bytes) for (let i = 0; i < n; i++) out[i] = u8[low + i] | (u8[high + i] << 8); // else they are all 0
    for (let k = 2; k < bytes; k++) for (let i = 0, from = low + k * n; i < n; i++) out[i] |= u8[from + i] << (k * 8);
    return out;
  }
  function deltas(n: number, bytes: number): Uint8Array | Uint32Array {
    const from = plain(n, bytes), out = bytes === 1 ? new Uint8Array(n) : from, mask = bytes === 4 ? -1 : (1 << (bytes * 8)) - 1;
    for (let i = 0, v = 0; i < n; i++) {
      const z = from[i] | 0;
      out[i] = v = (v + ((z >>> 1) ^ -(z & 1))) & mask;
    }
    return out;
  }
  return {
    plain,
    deltas,
    skip(bytes: number) {
      at += bytes;
    },
    get at() {
      return at;
    },
  };
}

// A loop that writes to arrays of many types is several times slower than one that always meets the same. So there is one for floats and one for all whole numbers.
function floatSteps(out: Float32Array, v: ArrayLike<number>, from: number, size: number, low: number, step: number) {
  for (let i = 0, k = from; i < v.length; i++, k += size) out[k] = (low + v[i]) * step;
}
function wholeSteps(out: Int32Array, v: ArrayLike<number>, from: number, size: number, low: number, step: number) {
  for (let i = 0, k = from; i < v.length; i++, k += size) out[k] = (low + v[i]) * step;
}

interface Coding {
  bytes(size: number, n: number, ...how: never[]): number;
  read(read: Reader, out: Typed, size: number, n: number, ...how: never[]): void;
}

// What each coding takes after its name in the list, how many bytes the data has then, and how it is read.
const CODINGS: Record<string, Coding> = {
  /** [lowest, step, bytes] for each number of an item. What an item has beyond these stays 0. */
  steps: {
    bytes: (_size: number, n: number, columns: [number, number, number][]) => columns.reduce((sum, [, , bytes]) => sum + n * bytes, 0),
    read(read: Reader, out: Typed, size: number, n: number, columns: [number, number, number][]) {
      const floats = out instanceof Float32Array;
      const all = floats || out instanceof Int32Array ? out : new Int32Array(out.length);
      columns.forEach(([low, step, bytes], j) => {
        if (floats) floatSteps(all as Float32Array, read.deltas(n, bytes), j, size, low, step);
        else wholeSteps(all as Int32Array, read.deltas(n, bytes), j, size, low, step);
      });
      if (all !== out) out.set(all);
    },
  },
  /** Floats as they are. */
  bits: {
    bytes: (size: number, n: number) => size * n * 4,
    read(read: Reader, out: Typed, size: number, n: number) {
      const bits = new Uint32Array(out.buffer, out.byteOffset, out.length);
      for (let j = 0; j < size; j++) {
        const v = read.deltas(n, 4);
        for (let i = 0, k = j; i < n; i++, k += size) bits[k] = v[i];
      }
    },
  },
  /** Directions: the points where they leave an octahedron, seen from above, as numbers from 0 to 2 × most. */
  directions: {
    bytes: (_size: number, n: number) => n * 4,
    read(read: Reader, out: Typed, size: number, n: number, most: number) {
      const us = read.deltas(n, 2), vs = read.deltas(n, 2);
      for (let i = 0, k = 0; i < n; i++, k += size) {
        let x = us[i] / most - 1, z = vs[i] / most - 1;
        const y = 1 - Math.abs(x) - Math.abs(z);
        if (y < 0) {
          const was = x;
          x = (1 - Math.abs(z)) * (was < 0 ? -1 : 1);
          z = (1 - Math.abs(was)) * (z < 0 ? -1 : 1);
        }
        const l = 32767 / Math.sqrt(x * x + y * y + z * z); // Math.hypot() is several times slower
        out[k] = Math.round(x * l);
        out[k + 1] = Math.round(y * l);
        out[k + 2] = Math.round(z * l);
      }
    },
  },
  /** The corners of triangles: how far each lies behind the next vertex that has not been used yet, 0 being that one. */
  corners: {
    bytes: (_size: number, n: number, bytes: number) => n * bytes,
    read(read: Reader, out: Typed, _size: number, n: number, bytes: number) {
      const behind = read.plain(n, bytes);
      for (let i = 0, next = 0; i < n; i++) if ((out[i] = next - behind[i]) === next) next++;
    },
  },
  /** A picture `width` wide: the difference to what the neighbours to the left, above and between them suggest (their median edge detector). */
  picture: {
    bytes: (size: number, n: number, _width: number, bytes: number) => size * n * bytes,
    read(read: Reader, out: Typed, size: number, n: number, width: number, bytes: number) {
      const mask = bytes === 1 ? 0xff : 0xffff, row = width * size;
      for (let j = 0; j < size; j++) {
        const v = read.plain(n, bytes);
        for (let i = 0, k = j; i < n; ) {
          const end = Math.min(n, i + width), first = i === 0;
          let b = first ? 0 : out[k - row], a = b, c = b; // the neighbours above, to the left and between them; a row's first pixel only has the one above, the first row none
          for (; i < end; i++, k += size, c = b) {
            if (!first) b = out[k - row];
            const lo = a < b ? a : b, hi = a < b ? b : a, z = v[i], guess = c >= hi ? lo : c <= lo ? hi : a + b - c;
            out[k] = (guess + ((z >>> 1) ^ -(z & 1))) & mask;
            a = out[k]; // it may have a sign
          }
        }
      }
    },
  },
};

/** Takes an unpacked pack. Returns a Map from each id (of `ids` only, if given) to its arrays by name. Throws if the pack is damaged. */
export function readPack(u8: Uint8Array, ids: readonly string[] | null = null): Map<string, PackPart> {
  const length = u8.length < 4 ? 0 : new DataView(u8.buffer, u8.byteOffset).getUint32(0, true);
  if (!length || 4 + length > u8.length) throw new Error("not a pack");
  const list = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + length))) as [string, Record<string, [string, number, number, number, string, ...unknown[]]>][];
  const read = reader(u8, 4 + length), parts = new Map<string, PackPart>();
  for (const [id, arrays] of list) {
    const part: PackPart = {}, wanted = !ids || ids.includes(id);
    for (const [name, [type, size, n, normalised, coding, ...how]] of Object.entries(arrays)) {
      const c = CODINGS[coding];
      if (!c || !TYPES[type]) throw new Error(`a pack's ${id}/${name} has the unknown coding ${coding} or type ${type}`);
      if (!wanted) {
        read.skip(c.bytes(size, n, ...(how as never[])));
        continue;
      }
      const data = new TYPES[type](n * size);
      c.read(read, data, size, n, ...(how as never[]));
      part[name] = { data, size, normalised: Boolean(normalised), half: type === "Half" };
    }
    if (wanted) parts.set(id, part);
  }
  if (read.at !== u8.length) throw new Error("truncated pack");
  return parts;
}

/** Unpacks gzip data. Some servers have the browser do that already. */
export async function gunzip(buffer: ArrayBuffer): Promise<Uint8Array> {
  const u8 = new Uint8Array(buffer);
  if (u8[0] !== 0x1f || u8[1] !== 0x8b) return u8;
  const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
