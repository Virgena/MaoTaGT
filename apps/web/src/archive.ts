/// Minimal archive readers for plugin bundles: ZIP and gzip-compressed tar.
/// They reject entries that would escape the destination directory.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { gunzipSync, inflateRawSync } from "node:zlib";

function safeTarget(root: string, name: string): string | null {
  const cleaned = name.replace(/\\/g, "/").replace(/^\/+/, "");
  if (cleaned === "" || cleaned.endsWith("/")) return null;
  const target = resolve(root, cleaned);
  const base = resolve(root);
  if (target !== base && !target.startsWith(`${base}${sep}`)) return null;
  return target;
}

function writeEntry(root: string, name: string, data: Buffer): void {
  const target = safeTarget(root, name);
  if (target === null) return;
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
}

export function unzipTo(buffer: Buffer, destination: string): void {
  let end = -1;
  const stop = Math.max(0, buffer.length - 0xffff - 22);
  for (let index = buffer.length - 22; index >= stop; index -= 1) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      end = index;
      break;
    }
  }
  if (end < 0) throw new Error("the zip archive has no central directory");
  const count = buffer.readUInt16LE(end + 10);
  const centralOffset = buffer.readUInt32LE(end + 16);
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("the zip archive's central directory is damaged");
    }
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    cursor += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith("/")) continue;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`the zip entry ${name} has no local header`);
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = inflateRawSync(compressed);
    else throw new Error(`the zip entry ${name} uses unsupported compression method ${String(method)}`);
    writeEntry(destination, name, data);
  }
}

function tarString(block: Buffer, offset: number, length: number): string {
  const slice = block.subarray(offset, offset + length);
  const zero = slice.indexOf(0);
  return slice.subarray(0, zero < 0 ? slice.length : zero).toString("utf8");
}

function tarSize(block: Buffer): number {
  const raw = tarString(block, 124, 12).trim();
  if (raw === "") return 0;
  return Number.parseInt(raw, 8) || 0;
}

export function untarTo(buffer: Buffer, destination: string): void {
  let cursor = 0;
  while (cursor + 512 <= buffer.length) {
    const header = buffer.subarray(cursor, cursor + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = tarString(header, 0, 100);
    const prefix = tarString(header, 345, 155);
    const fullName = prefix === "" ? name : `${prefix}/${name}`;
    const size = tarSize(header);
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156] ?? 48);
    const dataStart = cursor + 512;
    const data = buffer.subarray(dataStart, dataStart + size);
    if (type === "0") writeEntry(destination, fullName, Buffer.from(data));
    cursor = dataStart + Math.ceil(size / 512) * 512;
  }
}

export function extractArchive(buffer: Buffer, destination: string): void {
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    unzipTo(buffer, destination);
    return;
  }
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    untarTo(gunzipSync(buffer), destination);
    return;
  }
  if (buffer.length >= 262 && buffer.subarray(257, 262).toString("utf8") === "ustar") {
    untarTo(buffer, destination);
    return;
  }
  throw new Error("the file is not a zip or tar.gz archive");
}
