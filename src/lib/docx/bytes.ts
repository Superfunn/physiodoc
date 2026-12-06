export type BinaryBytes = Uint8Array;

const utf8Decoder = new TextDecoder("utf-8");

export function toReturnBuffer(bytes: Uint8Array): Buffer {
  if (typeof Buffer !== "undefined") {
    return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return bytes as unknown as Buffer;
}

export function utf8Decode(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function readU16LE(bytes: Uint8Array, offset: number): number {
  return viewOf(bytes).getUint16(offset, true);
}

export function readU16BE(bytes: Uint8Array, offset: number): number {
  return viewOf(bytes).getUint16(offset, false);
}

export function readU32LE(bytes: Uint8Array, offset: number): number {
  return viewOf(bytes).getUint32(offset, true);
}

export function readU32BE(bytes: Uint8Array, offset: number): number {
  return viewOf(bytes).getUint32(offset, false);
}

export function readI32LE(bytes: Uint8Array, offset: number): number {
  return viewOf(bytes).getInt32(offset, true);
}

export function readU64LEAsNumber(bytes: Uint8Array, offset: number): number {
  const low = readU32LE(bytes, offset);
  const high = readU32LE(bytes, offset + 4);
  return high * 0x100000000 + low;
}
