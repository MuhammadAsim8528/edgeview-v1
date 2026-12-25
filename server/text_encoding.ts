/** Decode only the explicitly supported DBF code page, not Latin-1 lookalikes. */
export function decodeWindows1252(bytes: Uint8Array): string {
  return new TextDecoder('windows-1252', { fatal: true }).decode(bytes);
}

export function isValidDbfDate(value: string): boolean {
  if (!/^\d{8}$/.test(value) || value === '00000000') return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(4, 6));
  const day = Number(value.slice(6, 8));
  if (year < 1000 || month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

export function isValidDbfNumber(value: string): boolean {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) && Number.isFinite(Number(value));
}
