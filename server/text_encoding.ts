/** Decode only the explicitly supported DBF code page, not Latin-1 lookalikes. */
export function decodeWindows1252(bytes: Uint8Array): string {
  return new TextDecoder('windows-1252', { fatal: true }).decode(bytes);
}
