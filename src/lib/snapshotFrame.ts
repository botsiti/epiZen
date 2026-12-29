import type { NoteNavMeta, NoteText } from './api';

const MAGIC_0 = 0x45; // 'E'
const MAGIC_1 = 0x5a; // 'Z'
const MAGIC_2 = 0x42; // 'B'
const MAGIC_V1 = 0x31; // '1'
const MAGIC_V2 = 0x32; // '2'

const EZN_0 = 0x45; // 'E'
const EZN_1 = 0x5a; // 'Z'
const EZN_2 = 0x4e; // 'N'
const EZN_3 = 0x31; // '1'

const decoder = new TextDecoder('utf-8');
const encoder = new TextEncoder();

function readU32(view: DataView, bytes: Uint8Array, ref: { offset: number }): number {
  if (ref.offset + 4 > bytes.byteLength) throw new Error('Binary nav index is truncated.');
  const val = view.getUint32(ref.offset, true);
  ref.offset += 4;
  return val;
}

function readU16(view: DataView, bytes: Uint8Array, ref: { offset: number }): number {
  if (ref.offset + 2 > bytes.byteLength) throw new Error('Binary nav index is truncated.');
  const val = view.getUint16(ref.offset, true);
  ref.offset += 2;
  return val;
}

function readU8(bytes: Uint8Array, ref: { offset: number }): number {
  if (ref.offset + 1 > bytes.byteLength) throw new Error('Binary nav index is truncated.');
  const val = bytes[ref.offset]!;
  ref.offset += 1;
  return val;
}

function readU64AsNumber(view: DataView, bytes: Uint8Array, ref: { offset: number }): number {
  if (ref.offset + 8 > bytes.byteLength) throw new Error('Binary nav index is truncated.');
  const val = Number(view.getBigUint64(ref.offset, true));
  ref.offset += 8;
  return val;
}

function readI64AsNumber(view: DataView, bytes: Uint8Array, ref: { offset: number }): number {
  if (ref.offset + 8 > bytes.byteLength) throw new Error('Binary nav index is truncated.');
  const val = Number(view.getBigInt64(ref.offset, true));
  ref.offset += 8;
  return val;
}

function readStr(view: DataView, bytes: Uint8Array, ref: { offset: number }): string {
  const len = readU32(view, bytes, ref);
  if (ref.offset + len > bytes.byteLength) throw new Error('Binary nav index string is truncated.');
  const str = decoder.decode(bytes.subarray(ref.offset, ref.offset + len));
  ref.offset += len;
  return str;
}

function readOptStr(view: DataView, bytes: Uint8Array, ref: { offset: number }): string | undefined {
  const present = readU8(bytes, ref);
  if (present === 0) return undefined;
  if (present === 1) return readStr(view, bytes, ref);
  throw new Error('Invalid optional string tag in binary nav index.');
}

/**
 * Decodes Rust `EZN1` (v1 to v3) binary nav-index bytes directly via `DataView` into a
 * `Map<string, NoteNavMeta>`, avoiding JSON serialization/parse of thousands of entries.
 */
export function decodeNavIndexBinary(bytes: Uint8Array): Map<string, NoteNavMeta> {
  if (bytes.byteLength === 0) return new Map();
  if (
    bytes.byteLength < 12 ||
    bytes[0] !== EZN_0 ||
    bytes[1] !== EZN_1 ||
    bytes[2] !== EZN_2 ||
    bytes[3] !== EZN_3
  ) {
    throw new Error('Invalid EZN1 nav index header.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ref = { offset: 4 };
  const version = readU32(view, bytes, ref);
  if (version !== 1 && version !== 2 && version !== 3) {
    throw new Error(`Unsupported EZN1 nav index version: ${version}`);
  }
  const count = readU32(view, bytes, ref);
  const map = new Map<string, NoteNavMeta>();

  for (let i = 0; i < count; i += 1) {
    const path = readStr(view, bytes, ref);
    if (version >= 2) {
      // Skip Rust-only FileStamp prefix: mtime_secs (i64) + mtime_nanos (u32) + ino (u64) = 20 bytes.
      if (ref.offset + 20 > bytes.byteLength) throw new Error('Binary nav index stamp is truncated.');
      ref.offset += 20;
    }
    const modified = readU64AsNumber(view, bytes, ref);
    const size = readU64AsNumber(view, bytes, ref);
    const title = readOptStr(view, bytes, ref);
    const hasMs = readU8(bytes, ref);
    let fmCreatedMs: number | undefined;
    if (hasMs === 1) fmCreatedMs = readI64AsNumber(view, bytes, ref);
    else if (hasMs !== 0) throw new Error('Invalid fmCreatedMs tag in binary nav index.');
    const fmCreatedDay = readOptStr(view, bytes, ref);
    const excerpt = readStr(view, bytes, ref);
    const rawCover = readOptStr(view, bytes, ref);
    const tagCount = readU32(view, bytes, ref);
    const tags: string[] = new Array<string>(tagCount);
    for (let t = 0; t < tagCount; t += 1) {
      tags[t] = readStr(view, bytes, ref);
    }
    const fmTagCount = readU16(view, bytes, ref);
    const propCount = readU32(view, bytes, ref);
    const props: [string, string][] = new Array<[string, string]>(propCount);
    for (let p = 0; p < propCount; p += 1) {
      const k = readStr(view, bytes, ref);
      const v = readStr(view, bytes, ref);
      props[p] = [k, v];
    }
    const tasksTotal = readU16(view, bytes, ref);
    const tasksOpen = readU16(view, bytes, ref);

    const item: NoteNavMeta = {
      path,
      modified,
      size,
      ...(title !== undefined ? { title } : {}),
      ...(fmCreatedMs !== undefined ? { fmCreatedMs } : {}),
      ...(fmCreatedDay !== undefined ? { fmCreatedDay } : {}),
      excerpt,
      ...(rawCover !== undefined ? { rawCover } : {}),
      tags,
      fmTagCount,
      props,
      tasksTotal,
      tasksOpen,
    };
    map.set(path, item);
  }
  return map;
}

/** Encodes `NoteNavMeta` entries into EZN1 v3 binary format (for round-trip tests and benches). */
export function encodeNavIndexBinary(entries: readonly NoteNavMeta[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let totalLen = 12;

  const pushBytes = (arr: Uint8Array) => {
    chunks.push(arr);
    totalLen += arr.byteLength;
  };
  const pushU8 = (v: number) => pushBytes(new Uint8Array([v]));
  const pushU16 = (v: number) => {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, true);
    pushBytes(b);
  };
  const pushU32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    pushBytes(b);
  };
  const pushU64 = (v: number) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(Math.max(0, Math.trunc(v))), true);
    pushBytes(b);
  };
  const pushI64 = (v: number) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(Math.trunc(v)), true);
    pushBytes(b);
  };
  const pushStr = (s: string) => {
    const encoded = encoder.encode(s);
    pushU32(encoded.byteLength);
    pushBytes(encoded);
  };
  const pushOptStr = (s?: string) => {
    if (s === undefined) {
      pushU8(0);
    } else {
      pushU8(1);
      pushStr(s);
    }
  };

  for (const e of entries) {
    pushStr(e.path);
    pushBytes(new Uint8Array(20)); // zeroed FileStamp placeholder
    pushU64(e.modified);
    pushU64(e.size);
    pushOptStr(e.title);
    if (e.fmCreatedMs !== undefined) {
      pushU8(1);
      pushI64(e.fmCreatedMs);
    } else {
      pushU8(0);
    }
    pushOptStr(e.fmCreatedDay);
    pushStr(e.excerpt);
    pushOptStr(e.rawCover);
    pushU32(e.tags.length);
    for (const tag of e.tags) pushStr(tag);
    pushU16(e.fmTagCount);
    pushU32(e.props.length);
    for (const [k, v] of e.props) {
      pushStr(k);
      pushStr(v);
    }
    pushU16(e.tasksTotal);
    pushU16(e.tasksOpen);
  }

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  out[0] = EZN_0;
  out[1] = EZN_1;
  out[2] = EZN_2;
  out[3] = EZN_3;
  view.setUint32(4, 3, true);
  view.setUint32(8, entries.length, true);
  let offset = 12;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Decodes a length-prefixed binary snapshot frame produced by Rust `encode_snapshot_frame` (`EZB1`)
 * or `encode_snapshot_frame_v2` (`EZB2`, carrying raw `EZN1` nav-index bytes alongside `meta` & `notes`).
 */
export function decodeSnapshotFrame<M>(buffer: ArrayBuffer): {
  meta: M;
  notes: NoteText[];
  navIndexMap?: Map<string, NoteNavMeta>;
} {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 12) {
    throw new Error('Snapshot frame is truncated.');
  }
  const isV1 = bytes[0] === MAGIC_0 && bytes[1] === MAGIC_1 && bytes[2] === MAGIC_2 && bytes[3] === MAGIC_V1;
  const isV2 = bytes[0] === MAGIC_0 && bytes[1] === MAGIC_1 && bytes[2] === MAGIC_2 && bytes[3] === MAGIC_V2;
  if (!isV1 && !isV2) {
    throw new Error('Invalid snapshot frame header.');
  }
  const view = new DataView(buffer);
  let offset = 4;
  const metaLen = view.getUint32(offset, true);
  offset += 4;
  if (offset + metaLen + (isV2 ? 8 : 4) > bytes.byteLength) {
    throw new Error('Snapshot frame metadata is truncated.');
  }
  const metaJson = decoder.decode(bytes.subarray(offset, offset + metaLen));
  offset += metaLen;
  const meta = JSON.parse(metaJson) as M;

  let navIndexMap: Map<string, NoteNavMeta> | undefined;
  if (isV2) {
    const navLen = view.getUint32(offset, true);
    offset += 4;
    if (offset + navLen + 4 > bytes.byteLength) {
      throw new Error('Snapshot frame nav index is truncated.');
    }
    if (navLen > 0) {
      navIndexMap = decodeNavIndexBinary(bytes.subarray(offset, offset + navLen));
    }
    offset += navLen;
  }

  const count = view.getUint32(offset, true);
  offset += 4;
  const notes: NoteText[] = new Array<NoteText>(count);
  for (let i = 0; i < count; i += 1) {
    if (offset + 4 > bytes.byteLength) throw new Error('Snapshot frame note path length is truncated.');
    const pathLen = view.getUint32(offset, true);
    offset += 4;
    if (offset + pathLen + 4 > bytes.byteLength) throw new Error('Snapshot frame note path is truncated.');
    const path = decoder.decode(bytes.subarray(offset, offset + pathLen));
    offset += pathLen;
    const textLen = view.getUint32(offset, true);
    offset += 4;
    if (offset + textLen > bytes.byteLength) throw new Error('Snapshot frame note body is truncated.');
    const text = decoder.decode(bytes.subarray(offset, offset + textLen));
    offset += textLen;
    notes[i] = { path, text };
  }
  return navIndexMap ? { meta, notes, navIndexMap } : { meta, notes };
}

/** Encodes metadata + notes into the EZB1 binary frame (used in tests and round-trip checks). */
export function encodeSnapshotFrame(meta: unknown, notes: readonly NoteText[]): ArrayBuffer {
  const metaBytes = encoder.encode(JSON.stringify(meta));
  const encodedNotes = notes.map((note) => ({
    path: encoder.encode(note.path),
    text: encoder.encode(note.text),
  }));
  const notesSize = encodedNotes.reduce((sum, item) => sum + 8 + item.path.byteLength + item.text.byteLength, 0);
  const buffer = new ArrayBuffer(12 + metaBytes.byteLength + notesSize);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  bytes[0] = MAGIC_0;
  bytes[1] = MAGIC_1;
  bytes[2] = MAGIC_2;
  bytes[3] = MAGIC_V1;
  let offset = 4;
  view.setUint32(offset, metaBytes.byteLength, true);
  offset += 4;
  bytes.set(metaBytes, offset);
  offset += metaBytes.byteLength;
  view.setUint32(offset, encodedNotes.length, true);
  offset += 4;
  for (const item of encodedNotes) {
    view.setUint32(offset, item.path.byteLength, true);
    offset += 4;
    bytes.set(item.path, offset);
    offset += item.path.byteLength;
    view.setUint32(offset, item.text.byteLength, true);
    offset += 4;
    bytes.set(item.text, offset);
    offset += item.text.byteLength;
  }
  return buffer;
}

/** Encodes metadata + raw EZN1 nav-index bytes + notes into an EZB2 binary frame. */
export function encodeSnapshotFrameV2(
  meta: unknown,
  navBytes: Uint8Array,
  notes: readonly NoteText[],
): ArrayBuffer {
  const metaBytes = encoder.encode(JSON.stringify(meta));
  const encodedNotes = notes.map((note) => ({
    path: encoder.encode(note.path),
    text: encoder.encode(note.text),
  }));
  const notesSize = encodedNotes.reduce((sum, item) => sum + 8 + item.path.byteLength + item.text.byteLength, 0);
  const buffer = new ArrayBuffer(16 + metaBytes.byteLength + navBytes.byteLength + notesSize);
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  bytes[0] = MAGIC_0;
  bytes[1] = MAGIC_1;
  bytes[2] = MAGIC_2;
  bytes[3] = MAGIC_V2;
  let offset = 4;
  view.setUint32(offset, metaBytes.byteLength, true);
  offset += 4;
  bytes.set(metaBytes, offset);
  offset += metaBytes.byteLength;
  view.setUint32(offset, navBytes.byteLength, true);
  offset += 4;
  bytes.set(navBytes, offset);
  offset += navBytes.byteLength;
  view.setUint32(offset, encodedNotes.length, true);
  offset += 4;
  for (const item of encodedNotes) {
    view.setUint32(offset, item.path.byteLength, true);
    offset += 4;
    bytes.set(item.path, offset);
    offset += item.path.byteLength;
    view.setUint32(offset, item.text.byteLength, true);
    offset += 4;
    bytes.set(item.text, offset);
    offset += item.text.byteLength;
  }
  return buffer;
}
