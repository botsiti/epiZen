import type { NoteText } from './api';

const MAGIC_0 = 0x45; // 'E'
const MAGIC_1 = 0x5a; // 'Z'
const MAGIC_2 = 0x42; // 'B'
const MAGIC_3 = 0x31; // '1'

const decoder = new TextDecoder('utf-8');
const encoder = new TextEncoder();

/**
 * Decodes a length-prefixed binary snapshot frame produced by Rust `encode_snapshot_frame`:
 * `[4B "EZB1"][u32 meta_len][meta_json][u32 note_count]([u32 path_len][path][u32 text_len][text])*`
 */
export function decodeSnapshotFrame<M>(buffer: ArrayBuffer): { meta: M; notes: NoteText[] } {
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 12) {
    throw new Error('Snapshot frame is truncated.');
  }
  if (
    bytes[0] !== MAGIC_0 ||
    bytes[1] !== MAGIC_1 ||
    bytes[2] !== MAGIC_2 ||
    bytes[3] !== MAGIC_3
  ) {
    throw new Error('Invalid snapshot frame header.');
  }
  const view = new DataView(buffer);
  let offset = 4;
  const metaLen = view.getUint32(offset, true);
  offset += 4;
  if (offset + metaLen + 4 > bytes.byteLength) {
    throw new Error('Snapshot frame metadata is truncated.');
  }
  const metaJson = decoder.decode(bytes.subarray(offset, offset + metaLen));
  offset += metaLen;
  const meta = JSON.parse(metaJson) as M;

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
  return { meta, notes };
}

/** Encodes metadata + notes into the same EZB1 binary frame (used in tests and round-trip checks). */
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
  bytes[3] = MAGIC_3;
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
