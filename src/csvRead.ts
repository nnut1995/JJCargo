// Minimal CSV reader for the import screens: comma, semicolon or tab separated, "quoted" cells with "" escapes,
// UTF-8 (with or without BOM) or GB18030 / GBK (what Excel / WPS write on Chinese Windows).
import type { XCell } from './xlsxRead';

/** Bytes -> text: UTF-8 when valid, otherwise GB18030. */
export function decodeText(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, '');
  } catch {
    try { return new TextDecoder('gb18030').decode(b); } catch { return new TextDecoder().decode(b); }
  }
}

export function parseCsv(text: string): XCell[][] {
  const first = text.split(/\r?\n/, 1)[0] || '';
  const count = (ch: string) => first.split(ch).length - 1;
  const sep = [',', '\t', ';'].sort((a, b) => count(b) - count(a))[0];
  const rows: XCell[][] = [];
  let row: XCell[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => { row.push(cell.replace(/^="(.*)"$/, '$1')); cell = ''; }; // ="00123" keeps leading zeros in Excel
  const endRow = () => { endCell(); rows.push(row.every((c) => c === '') ? [] : row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) endCell();
    else if (ch === '\n') endRow();
    else if (ch === '\r') { if (text[i + 1] !== '\n') endRow(); }
    else cell += ch;
  }
  if (cell !== '' || row.length) endRow();
  return rows;
}
