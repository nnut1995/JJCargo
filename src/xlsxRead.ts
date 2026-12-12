// Minimal .xlsx reader (no dependency): first visible sheet -> rows of cell values.
// Reads the zip directory itself and inflates with the browser's DecompressionStream ('deflate-raw').
// Formula cells give their cached value (what Excel last showed). Dates stay as Excel serial numbers.

export type XCell = string | number | boolean | null;

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

/** name -> file bytes getter for every entry of a zip archive */
export function unzip(buf: Uint8Array): Map<string, () => Promise<Uint8Array>> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (u32(buf, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not an .xlsx file (zip directory not found)');
  const count = u16(buf, eocd + 10);
  let p = u32(buf, eocd + 16);
  const files = new Map<string, () => Promise<Uint8Array>>();
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (u32(buf, p) !== 0x02014b50) throw new Error('Broken .xlsx file');
    const method = u16(buf, p + 10), size = u32(buf, p + 20);
    const nameLen = u16(buf, p + 28), extraLen = u16(buf, p + 30), commentLen = u16(buf, p + 32);
    const local = u32(buf, p + 42);
    const name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + u16(buf, local + 26) + u16(buf, local + 28);
    const raw = buf.subarray(start, start + size);
    files.set(name, async () => {
      if (method === 0) return raw;
      if (method === 8) return inflateRaw(raw);
      throw new Error(`Unsupported zip compression (${method})`);
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const unesc = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#x[0-9a-f]+|#\d+);/gi, (_, e: string) => {
  const k = e.toLowerCase();
  if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'amp') return '&'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
  return String.fromCodePoint(k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
});
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
/** all <t> text inside a fragment (rich text runs are joined; phonetic <rPh> hints are dropped) */
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join('');
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** Parse a worksheet's XML into rows (row index = Excel row - 1, so blank rows stay blank). */
export function sheetRows(xml: string, shared: string[]): XCell[][] {
  const rows: XCell[][] = [];
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[1], 'r')) - 1;
    const row: XCell[] = [];
    let auto = 0;
    for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(cm[1], 'r');
      const ci = ref ? colIndex(ref) : auto;
      auto = ci + 1;
      const type = attr(cm[1], 't') || 'n';
      const body = cm[2] || '';
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val: XCell = null;
      if (type === 'inlineStr') val = textOf(body);
      else if (v === undefined) val = null;
      else if (type === 's') val = shared[Number(v)] ?? '';
      else if (type === 'str' || type === 'e') val = unesc(v);
      else if (type === 'b') val = v === '1';
      else val = Number(v);
      row[ci] = val;
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
    rows[Number.isFinite(r) && r >= 0 ? r : rows.length] = row;
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}

/** First visible sheet of an .xlsx file. */
export async function readXlsx(data: ArrayBuffer | Uint8Array): Promise<{ sheet: string; rows: XCell[][] }> {
  const files = unzip(data instanceof Uint8Array ? data : new Uint8Array(data));
  const dec = new TextDecoder();
  const text = async (name: string) => { const f = files.get(name); return f ? dec.decode(await f()) : null; };
  const wb = await text('xl/workbook.xml');
  if (!wb) throw new Error('Not an .xlsx file (no workbook)');
  const rels = (await text('xl/_rels/workbook.xml.rels')) || '';
  const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: unesc(attr(m[0], 'name') || ''), rid: attr(m[0], 'r:id'), hidden: /state="(hidden|veryHidden)"/.test(m[0]) }));
  const first = sheets.find((s) => !s.hidden) || sheets[0];
  if (!first) throw new Error('The file has no sheets');
  const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((m) => attr(m, 'Id') === first.rid);
  let target = (rel && attr(rel, 'Target')) || 'worksheets/sheet1.xml';
  target = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
  const sst = (await text('xl/sharedStrings.xml')) || '';
  const shared = [...sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const xml = await text(target);
  if (!xml) throw new Error(`Sheet ${first.name} not found in the file`);
  return { sheet: first.name, rows: sheetRows(xml, shared) };
}
