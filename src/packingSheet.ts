// China-warehouse packing list (e.g. "BGD101-MIX-KOOK - 12-11-2026.xlsx") -> boxes to create.
// Template columns (row 1 = headers):
//   A No | B PackingID (CH……) | C 重量 KG. | D 长 | E 宽 | F 高 | G tracking no. | H parcel kg | I 类别 | J 类别 (translation) | K 数量
// A row with a PackingID starts a box; following rows with an empty A–F are more parcels in that same box.
import type { XCell } from './xlsxRead';

export interface SheetParcel { tracking: string; weight: number; category: string; category2: string; qty: number; row: number }
export interface SheetBox {
  seq: number; // 1-based position in the file (ref suffix)
  no: string; box_id: string; row: number;
  weight: number; cubic1: number; cubic2: number; cubic3: number;
  parcels: SheetParcel[];
}
export interface SheetResult { boxes: SheetBox[]; errors: string[] }

const str = (v: XCell) => (v == null ? '' : String(v)).trim();
const num = (v: XCell) => { if (v == null || v === '') return 0; const n = Number(String(v).replace(/,/g, '').trim()); return Number.isFinite(n) ? n : NaN; };

/** Does the header row look like the warehouse template? */
export function isWarehouseSheet(rows: XCell[][]) {
  const h = (rows[0] || []).map((c) => str(c).toLowerCase());
  return /packing/.test(h[1] || '') && (h[3] || '').includes('长') && (h[4] || '').includes('宽') && (h[5] || '').includes('高');
}

export function parseWarehouseSheet(rows: XCell[][]): SheetResult {
  const errors: string[] = [];
  if (!isWarehouseSheet(rows)) {
    return { boxes: [], errors: ['Header row does not match the template (B = PackingID, D/E/F = 长/宽/高) / หัวตารางไม่ตรงกับแบบฟอร์ม / 表头不符合模板'] };
  }
  const boxes: SheetBox[] = [];
  let cur: SheetBox | null = null;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const excelRow = i + 1;
    const boxId = str(r[1]);
    const parcel: SheetParcel = { tracking: str(r[6]), weight: num(r[7]), category: str(r[8]), category2: str(r[9]), qty: num(r[10]), row: excelRow };
    const hasParcel = !!(parcel.tracking || parcel.category || parcel.qty);
    if (!boxId && !hasParcel && !str(r[2])) continue; // blank row
    if (boxId) {
      const box: SheetBox = { seq: boxes.length + 1, no: str(r[0]), box_id: boxId, row: excelRow,
        weight: num(r[2]), cubic1: num(r[3]), cubic2: num(r[4]), cubic3: num(r[5]), parcels: [] };
      for (const k of ['weight', 'cubic1', 'cubic2', 'cubic3'] as const) {
        if (!(box[k] >= 0)) { errors.push(`Row ${excelRow}: ${boxId} ${k} "${str(r[k === 'weight' ? 2 : k === 'cubic1' ? 3 : k === 'cubic2' ? 4 : 5])}" is not a number`); box[k] = 0; }
      }
      boxes.push(box);
      cur = box;
    } else if (!cur) {
      errors.push(`Row ${excelRow}: parcel without a PackingID above it / แถวที่ ${excelRow} ไม่มีเลขกล่อง`);
      continue;
    }
    // a CSV saved from Excel can show long numbers as 4.35473E+14: the real digits are gone
    for (const v of [boxId, parcel.tracking]) if (/^\d(\.\d+)?e\+\d+$/i.test(v)) {
      errors.push(`Row ${excelRow}: ${v} — number cut by Excel, use the .xlsx file / เลขถูกตัดเป็น E+ ใช้ไฟล์ .xlsx แทน / 数字被截断，请用 .xlsx`);
    }
    if (hasParcel) {
      if (!(parcel.weight >= 0)) parcel.weight = 0;
      if (!(parcel.qty >= 0)) { errors.push(`Row ${excelRow}: 数量 is not a number`); parcel.qty = 0; }
      cur!.parcels.push(parcel);
    }
  }
  return { boxes, errors };
}

/** Category name in the sheet -> the part to match on: "汽车配件 : CAR ATTACHMENT" -> ["汽车配件", "CAR ATTACHMENT"]. */
export const categoryKeys = (p: { category: string; category2: string }) =>
  [p.category, ...p.category2.split(':').map((s) => s.trim())].map((s) => s.trim().toLowerCase()).filter(Boolean);

/** Words of a file name: "BGD101-MIX-KOOK - 12-11-2026.xlsx" -> ["BGD101", "MIX", "KOOK", "12", "11", "2026"] */
export const fileWords = (name: string) => name.replace(/\.[a-z0-9]+$/i, '').split(/[\s\-_.,()]+/).filter(Boolean);
