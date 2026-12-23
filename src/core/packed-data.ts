/**
 * Compact, exact binary form of plain data: null, booleans, finite numbers, strings, arrays, records
 * and byte arrays. A chunk carries its own names, so it reads alone.
 *
 * - A repeated string is written once. A string ending in a number, such as an entity ID, is written
 *   as its repeated start and the number.
 * - Records with the same fields share one list of field names. Large records with their own keys,
 *   such as lookup tables, write their keys in place.
 * - Every number returns with the same bits. Whole and half numbers and float32 values are shorter.
 */

const NULL = 0;
const FALSE = 1;
const TRUE = 2;
const WHOLE = 3;
const HALF = 4;
const FLOAT32 = 5;
const FLOAT64 = 6;
const NEW_TEXT = 7;
const TEXT = 8;
const NEW_NUMBERED = 9;
const NUMBERED = 10;
const LIST = 11;
const NEW_RECORD = 12;
const RECORD = 13;
const LOOKUP = 14;
const BYTES = 15;
/** Tags from here to SMALL_RECORD hold the whole numbers 0 to 111 themselves. */
const SMALL_WHOLE = 16;
/** Tags from here up are the first 128 record layouts. */
const SMALL_RECORD = 128;

const MAX_DEPTH = 128;
const MAX_LAYOUT_FIELDS = 32;
const MAX_LAYOUTS = 4096;

const fail = (message: string): never => {
  throw new Error(message);
};

/** Assigning `__proto__` would change a record's prototype instead of adding a field. */
const fieldName = (value: string): string =>
  value === '__proto__' ? fail('Invalid packed field.') : value;

/** One step of a record's field list. Records with the same fields end at the same step. */
class FieldStep {
  public readonly next = new Map<string, FieldStep>();
  public lastKey: string | undefined;
  public last: FieldStep | undefined;
  public layout = -1;
}

const numeric = (code: number): boolean => code >= 48 && code <= 57;

/** Where a trailing number starts, or the length if it could not be written back identically. */
function numberStart(value: string): number {
  let start = value.length;
  while (start > 0 && value.length - start < 15 && numeric(value.charCodeAt(start - 1))) start--;
  // Leading zeros belong to the text, so the number alone restores the original spelling.
  while (start < value.length - 1 && value.charCodeAt(start) === 48) start++;
  return start;
}

class Packer {
  private bytes = new Uint8Array(64 * 1024);
  private view = new DataView(this.bytes.buffer);
  private at = 0;
  private readonly texts = new Map<string, number>();
  private readonly starts = new Map<string, number>();
  private readonly fields = new FieldStep();
  private readonly encoder = new TextEncoder();
  private layouts = 0;

  private reserve(length: number): void {
    if (this.at + length <= this.bytes.length) return;
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.at + length));
    next.set(this.bytes.subarray(0, this.at));
    this.bytes = next;
    this.view = new DataView(next.buffer);
  }

  private count(value: number): void {
    this.reserve(8);
    while (value >= 128) {
      this.bytes[this.at++] = (value % 128) | 128;
      value = Math.floor(value / 128);
    }
    this.bytes[this.at++] = value;
  }

  private tag(value: number): void {
    this.reserve(1);
    this.bytes[this.at++] = value;
  }

  private raw(value: Uint8Array): void {
    this.count(value.length);
    this.reserve(value.length);
    this.bytes.set(value, this.at);
    this.at += value.length;
  }

  private characters(value: string): void {
    const bytes = this.encoder.encode(value);
    // A lone surrogate has no UTF-8 form and would come back as a different string.
    if (/[\ud800-\udfff]/.test(value) && new TextDecoder().decode(bytes) !== value)
      fail('Packed data contains invalid text.');
    this.raw(bytes);
  }

  private whole(value: number, tag: number): void {
    this.tag(tag);
    // The sign takes the lowest bit; doubling stays exact because the caller bounds the value.
    this.count(value < 0 ? -value * 2 - 1 : value * 2);
  }

  private number(value: number): void {
    if (!Number.isFinite(value)) fail('Packed data contains a nonfinite number.');
    if (Object.is(value, -0)) {
      this.tag(FLOAT32);
      this.reserve(4);
      this.view.setFloat32(this.at, value, true);
      this.at += 4;
    } else if (Number.isInteger(value) && value >= 0 && value < SMALL_RECORD - SMALL_WHOLE)
      this.tag(SMALL_WHOLE + value);
    else if (Number.isInteger(value) && Math.abs(value) < 2 ** 48) this.whole(value, WHOLE);
    else if (Number.isInteger(value * 2) && Math.abs(value) < 2 ** 20) this.whole(value * 2, HALF);
    else if (Math.fround(value) === value) {
      this.tag(FLOAT32);
      this.reserve(4);
      this.view.setFloat32(this.at, value, true);
      this.at += 4;
    } else {
      this.tag(FLOAT64);
      this.reserve(8);
      this.view.setFloat64(this.at, value, true);
      this.at += 8;
    }
  }

  private text(value: string): void {
    const known = this.texts.get(value);
    if (known !== undefined) {
      this.tag(TEXT);
      this.count(known);
      return;
    }
    const split = numberStart(value);
    if (split > 0 && split < value.length) {
      const start = value.slice(0, split);
      const index = this.starts.get(start);
      if (index === undefined) {
        this.starts.set(start, this.starts.size);
        this.tag(NEW_NUMBERED);
        this.characters(start);
      } else {
        this.tag(NUMBERED);
        this.count(index);
      }
      this.count(Number(value.slice(split)));
      return;
    }
    this.texts.set(value, this.texts.size);
    this.tag(NEW_TEXT);
    this.characters(value);
  }

  private record(value: Record<string, unknown>, depth: number): void {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      fail('Packed data must be plain records.');
    const keys = Object.keys(value);
    if (keys.length > MAX_LAYOUT_FIELDS || this.layouts >= MAX_LAYOUTS) {
      this.tag(LOOKUP);
      this.count(keys.length);
      for (const key of keys) {
        this.text(fieldName(key));
        this.value(value[key], depth + 1);
      }
      return;
    }
    let step = this.fields;
    for (const key of keys) {
      if (step.lastKey !== key) {
        let next = step.next.get(key);
        if (!next) step.next.set(key, (next = new FieldStep()));
        step.lastKey = key;
        step.last = next;
      }
      step = step.last!;
    }
    if (step.layout < 0) {
      step.layout = this.layouts++;
      this.tag(NEW_RECORD);
      this.count(keys.length);
      for (const key of keys) this.characters(fieldName(key));
    } else if (step.layout < 256 - SMALL_RECORD) this.tag(SMALL_RECORD + step.layout);
    else {
      this.tag(RECORD);
      this.count(step.layout);
    }
    for (const key of keys) this.value(value[key], depth + 1);
  }

  public value(value: unknown, depth: number): void {
    if (depth > MAX_DEPTH) fail('Packed data is too deeply nested.');
    switch (typeof value) {
      case 'number':
        this.number(value);
        return;
      case 'string':
        this.text(value);
        return;
      case 'boolean':
        this.tag(value ? TRUE : FALSE);
        return;
      case 'object':
        if (value === null) this.tag(NULL);
        else if (Array.isArray(value)) {
          this.tag(LIST);
          this.count(value.length);
          for (const member of value) this.value(member, depth + 1);
        } else if (value instanceof Uint8Array) {
          this.tag(BYTES);
          this.raw(value);
        } else this.record(value as Record<string, unknown>, depth);
        return;
      default:
        fail(`Packed data cannot hold ${typeof value}.`);
    }
  }

  public finish(): Uint8Array<ArrayBuffer> {
    return this.bytes.slice(0, this.at);
  }
}

class Unpacker {
  private at = 0;
  private readonly view: DataView;
  private readonly texts: string[] = [];
  private readonly starts: string[] = [];
  private readonly layouts: (readonly string[])[] = [];
  private readonly decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

  // Assigned here, not declared in the parameters, so Node tools can run this file directly.
  private readonly bytes: Uint8Array;

  public constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  public get finished(): boolean {
    return this.at === this.bytes.length;
  }

  private tag(): number {
    if (this.at >= this.bytes.length) fail('Packed data ends early.');
    return this.bytes[this.at++];
  }

  private count(): number {
    let value = 0;
    for (let scale = 1; scale <= 2 ** 49; scale *= 128) {
      const byte = this.tag();
      value += (byte & 127) * scale;
      if (byte < 128) return Number.isSafeInteger(value) ? value : fail('Invalid packed number.');
    }
    return fail('Invalid packed number.');
  }

  /** A length can never exceed the bytes left, which bounds every allocation by the input size. */
  private length(): number {
    const value = this.count();
    if (value > this.bytes.length - this.at) fail('Packed data ends early.');
    return value;
  }

  private raw(): Uint8Array {
    const length = this.length();
    this.at += length;
    return this.bytes.subarray(this.at - length, this.at);
  }

  private characters(): string {
    return this.decoder.decode(this.raw());
  }

  private whole(): number {
    const value = this.count();
    return value % 2 ? -(value + 1) / 2 : value / 2;
  }

  private float(size: 4 | 8): number {
    if (this.bytes.length - this.at < size) fail('Packed data ends early.');
    const value =
      size === 4 ? this.view.getFloat32(this.at, true) : this.view.getFloat64(this.at, true);
    this.at += size;
    return Number.isFinite(value) ? value : fail('Packed data contains a nonfinite number.');
  }

  private known<T>(values: readonly T[], index = this.count()): T {
    return index < values.length ? values[index] : fail('Unknown packed reference.');
  }

  private record(keys: readonly string[], depth: number): Record<string, unknown> {
    const value: Record<string, unknown> = {};
    for (const key of keys) value[key] = this.value(depth + 1);
    return value;
  }

  private text(tag: number): string {
    switch (tag) {
      case NEW_TEXT: {
        const value = this.characters();
        this.texts.push(value);
        return value;
      }
      case TEXT:
        return this.known(this.texts);
      case NEW_NUMBERED: {
        const start = this.characters();
        this.starts.push(start);
        return start + this.count();
      }
      case NUMBERED: {
        const start = this.known(this.starts);
        return start + this.count();
      }
      default:
        return fail('Invalid packed text.');
    }
  }

  public value(depth: number): unknown {
    if (depth > MAX_DEPTH) fail('Packed data is too deeply nested.');
    const tag = this.tag();
    if (tag >= SMALL_RECORD)
      return this.record(this.known(this.layouts, tag - SMALL_RECORD), depth);
    if (tag >= SMALL_WHOLE) return tag - SMALL_WHOLE;
    switch (tag) {
      case NULL:
        return null;
      case FALSE:
        return false;
      case TRUE:
        return true;
      case WHOLE:
        return this.whole();
      case HALF:
        return this.whole() / 2;
      case FLOAT32:
        return this.float(4);
      case FLOAT64:
        return this.float(8);
      case LIST: {
        const length = this.length();
        const value: unknown[] = [];
        for (let index = 0; index < length; index++) value.push(this.value(depth + 1));
        return value;
      }
      case NEW_RECORD: {
        const length = this.length();
        const keys: string[] = [];
        for (let index = 0; index < length; index++) keys.push(fieldName(this.characters()));
        if (new Set(keys).size !== keys.length) fail('Repeated packed field.');
        this.layouts.push(keys);
        return this.record(keys, depth);
      }
      case RECORD:
        return this.record(this.known(this.layouts), depth);
      case LOOKUP: {
        const length = this.length();
        const value: Record<string, unknown> = {};
        for (let index = 0; index < length; index++) {
          const key = fieldName(this.text(this.tag()));
          if (Object.hasOwn(value, key)) fail('Repeated packed field.');
          value[key] = this.value(depth + 1);
        }
        return value;
      }
      case BYTES:
        return this.raw().slice();
      default:
        return this.text(tag);
    }
  }
}

export function packData(value: unknown): Uint8Array<ArrayBuffer> {
  const packer = new Packer();
  packer.value(value, 0);
  return packer.finish();
}

/** Read one packed value. Throws on damaged or incomplete bytes; the caller checks its meaning. */
export function unpackData(bytes: Uint8Array): unknown {
  const unpacker = new Unpacker(bytes);
  const value = unpacker.value(0);
  if (!unpacker.finished) fail('Packed data has unexpected trailing bytes.');
  return value;
}
