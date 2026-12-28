/**
 * Bytes → text. Most files are UTF-8, but older spreadsheets save accented
 * letters as Windows text, and Excel's "Unicode text" is UTF-16. Reading those
 * as UTF-8 turns "Café" into "Caf�", so the encoding is worked out from the
 * bytes. Works a chunk at a time for files too large to hold.
 */
export type TextEncoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

/** Bytes at the end that start a letter whose remaining bytes are in the next chunk. */
function unfinished(b: Uint8Array): number {
  for (let back = 1; back <= Math.min(3, b.length); back++) {
    const c = b[b.length - back];
    if (c < 0x80) return 0;
    if (c >= 0xc0) return (c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2) > back ? back : 0;
  }
  return 0;
}

export class TextReader {
  encoding: TextEncoding = "utf-8";
  private carry = new Uint8Array(0);
  private wide: TextDecoder | null = null;
  private started = false;
  read(chunk: Uint8Array, last = false): string {
    let bytes = chunk;
    if (this.carry.length) { bytes = new Uint8Array(this.carry.length + chunk.length); bytes.set(this.carry); bytes.set(chunk, this.carry.length); this.carry = new Uint8Array(0); }
    if (!this.started) {
      if (bytes.length < 2 && !last) { this.carry = bytes.slice(); return ""; }
      this.started = true;
      if (bytes[0] === 0xff && bytes[1] === 0xfe) this.encoding = "utf-16le";
      else if (bytes[0] === 0xfe && bytes[1] === 0xff) this.encoding = "utf-16be";
      if (this.encoding !== "utf-8") this.wide = new TextDecoder(this.encoding);
    }
    if (this.wide) return this.wide.decode(bytes, { stream: !last });
    if (this.encoding === "utf-8") {
      const cut = last ? 0 : unfinished(bytes);
      const whole = cut ? bytes.subarray(0, bytes.length - cut) : bytes;
      const text = new TextDecoder("utf-8").decode(whole);
      const bad = text.match(/\uFFFD/g)?.length ?? 0;
      // A stray damaged letter in a file that is otherwise good UTF-8 does not make it Windows text.
      if (!bad || (text.match(/[\u0080-\uFFFC]/g)?.length ?? 0) > bad) { if (cut) this.carry = bytes.slice(bytes.length - cut); return text; }
      this.encoding = "windows-1252";
    }
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export function readText(bytes: Uint8Array): { text: string; encoding: TextEncoding } {
  const reader = new TextReader();
  const text = reader.read(bytes, true);
  return { text, encoding: reader.encoding };
}
