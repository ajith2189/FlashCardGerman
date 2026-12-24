/** The tiny part of protobuf needed for Anki's `meta`, media map and template configs. Bounds-checked. */
import { ImportError } from './errors.js';

export interface ProtoField {
  field: number;
  /** Varint value (wire type 0); 0 for other types. */
  value: number;
  /** Payload (wire type 2); empty for other types. */
  bytes: Uint8Array;
}

const bad = () => new ImportError('The package contains damaged metadata.');

export function* readProto(buf: Uint8Array): Generator<ProtoField> {
  let p = 0;
  const varint = (): number => {
    let result = 0;
    let scale = 1;
    for (let i = 0; i < 10; i++) {
      const b = buf[p++];
      if (b === undefined) throw bad();
      result += (b & 0x7f) * scale;
      scale *= 128;
      if (b < 0x80) return result;
    }
    throw bad();
  };
  while (p < buf.length) {
    const tag = varint();
    const field = Math.floor(tag / 8);
    const type = tag % 8;
    if (type === 0) {
      yield { field, value: varint(), bytes: new Uint8Array() };
    } else if (type === 2) {
      const length = varint();
      if (p + length > buf.length) throw bad();
      yield { field, value: 0, bytes: buf.subarray(p, p + length) };
      p += length;
    } else if (type === 1 || type === 5) {
      p += type === 1 ? 8 : 4;
      if (p > buf.length) throw bad();
    } else {
      throw bad();
    }
  }
}
