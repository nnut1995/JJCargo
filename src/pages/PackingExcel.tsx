// "แพคจาก Excel": China-warehouse packing list (.xlsx) -> review dialog -> boxes saved in batches from the browser.
// The server never sees the file: the browser parses it, the review shows every box with its problems, and Save sends
// BATCH boxes per request (POST /packing/import-boxes) with a progress bar. A failed batch can be retried; boxes whose
// warehouse PackingID is already saved are skipped by the server, so nothing is created twice.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, useApp, useLang, useT, pick, money, cbm } from '../lib';
import { Grid, Field, Table, CustomerPick, ShipmentPick, StylePick, Badge, Modal, Stat, useAsk, useToast } from '../ui';
import { FileSpreadsheet, TriangleAlert } from 'lucide-react';
import { readXlsx } from '../xlsxRead';
import { parseCsv, decodeText } from '../csvRead';
import { parseWarehouseSheet, isWarehouseSheet, categoryKeys, fileWords, type SheetBox, type SheetParcel } from '../packingSheet';

const BATCH = 50;
const CAT_MAP_KEY = 'jj.packingImport.categories';

export interface ParsedFile { name: string; sheet: string; boxes: SheetBox[]; errors: string[] }

/** Text in the warehouse template (pasted or a .csv picked in the Text tab) -> parsed file, or null when it is another layout. */
export function warehouseText(name: string, text: string): ParsedFile | null {
  const rows = parseCsv(text);
  if (!isWarehouseSheet(rows)) return null;
  return { name, sheet: 'CSV', ...parseWarehouseSheet(rows) };
}

/** File input + template help; calls onParsed when the file was read. */
export function ExcelFilePick({ onParsed }: { onParsed: (f: ParsedFile) => void }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const read = async (file: File) => {
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const isZip = new Uint8Array(buf.slice(0, 2))[0] === 0x50 && new Uint8Array(buf.slice(0, 2))[1] === 0x4b; // "PK" = .xlsx
      if (!isZip && /\.xls$/i.test(file.name)) throw new Error(t('Old .xls is not supported: save as .xlsx or .csv', 'ไฟล์ .xls แบบเก่ายังไม่รองรับ กรุณาบันทึกเป็น .xlsx หรือ .csv', '不支持旧版 .xls，请另存为 .xlsx 或 .csv'));
      const { sheet, rows } = isZip ? await readXlsx(buf) : { sheet: 'CSV', rows: parseCsv(decodeText(buf)) };
      const r = parseWarehouseSheet(rows);
      if (!r.boxes.length) { toast(r.errors[0] || t('No boxes found in the file', 'ไม่พบข้อมูลกล่องในไฟล์', '文件里没有包裹'), 'err'); return; }
      onParsed({ name: file.name, sheet, ...r });
    } catch (e: any) {
      toast(e.message || String(e), 'err');
    } finally { setBusy(false); }
  };
  return (
    <div>
      <p className="muted" style={{ marginTop: 0 }}>{t('Packing list from the China warehouse (.xlsx or .csv). Columns:', 'ไฟล์ Packing list จากโกดังจีน (.xlsx หรือ .csv) คอลัมน์ตามนี้', '中国仓库装箱单 (.xlsx 或 .csv)，列如下')}</p>
      <pre className="muted" style={{ whiteSpace: 'pre-wrap' }}>{'A No | B PackingID | C 重量 KG. | D 长 | E 宽 | F 高 | G 单号 | H 重量 | I 类别 | J 类别(翻译) | K 数量\n'}
        {t('A row with a PackingID is one box; rows below it with A–F empty are more parcels in the same box.',
          'แถวที่มี PackingID = 1 กล่อง แถวถัดไปที่ A–F ว่าง = พัสดุเพิ่มในกล่องเดียวกัน', '有 PackingID 的行是一个包，下面 A–F 为空的行是同一包里的小件')}</pre>
      <Field label={t('Excel / CSV file', 'ไฟล์ Excel / CSV', 'Excel / CSV 文件')}>
        <input type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" disabled={busy}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read(f); }} />
      </Field>
    </div>
  );
}

type Existing = Record<string, { packing_code: string; customer_code: string }>;
interface Row {
  _i: number; box: SheetBox; contents: { label: string; q: number }[]; unmapped: number; skip: 'exists' | 'dup' | null;
  warn: string[]; existing?: { packing_code: string; customer_code: string };
}

/** Review every box before anything is saved, then save in batches. */
export function ExcelReviewModal({ file, onClose, onBack, onSaved }: { file: ParsedFile; onClose: () => void; onBack: () => void; onSaved: (ref: string | null) => void }) {
  const t = useT();
  const { lang } = useLang();
  const { lookups } = useApp();
  const { ask } = useAsk();
  const toast = useToast();
  const words = useMemo(() => fileWords(file.name).map((w) => w.toLowerCase()), [file.name]);
  // the file name usually holds the round and the customer: "BGD101-MIX-KOOK - 12-11-2026.xlsx"
  const [customer, setCustomer] = useState<number | null>(() => lookups.customers.find((c) => words.includes(c.code.toLowerCase()))?.id ?? null);
  const [shipment, setShipment] = useState<number | null>(() => lookups.shipments.find((s) => words.includes(String(s.code).toLowerCase()))?.id ?? null);
  const [transport, setTransport] = useState<string>(() => lookups.shipments.find((s) => s.id === shipment)?.transport || '');
  const [existing, setExisting] = useState<Existing | null>(null);
  // categories matched by hand are remembered on this computer for the next file
  const [map, setMap] = useState<Record<string, number | null>>(() => {
    try { const m = JSON.parse(localStorage.getItem(CAT_MAP_KEY) || '{}'); return Object.fromEntries(Object.entries(m).filter(([, v]) => lookups.styles.some((s) => s.id === v))) as any; } catch { return {}; }
  });
  const [allCats, setAllCats] = useState(false);
  const [onlyIssues, setOnlyIssues] = useState(false);
  const [save, setSave] = useState<{ phase: 'idle' | 'saving' | 'paused' | 'done'; next: number; created: number; skipped: number; ref: string | null; error?: string }>(
    { phase: 'idle', next: 0, created: 0, skipped: 0, ref: null });
  const stop = useRef(false);

  useEffect(() => {
    api('/packing/import-check', { body: { tracking_nos: file.boxes.map((b) => b.box_id) } })
      .then((r: any) => setExisting(Object.fromEntries(r.existing.map((x: any) => [x.tracking_no, x]))))
      .catch((e) => { toast(e.message, 'err'); setExisting({}); });
  }, [file]);

  // sheet category -> product category: exact th / zh / en name (either column I or the zh / en part of J), or the user's choice
  const styleIndex = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of lookups.styles) for (const n of [s.zh, s.th, s.en]) if (n?.trim()) { const k = n.trim().toLowerCase(); if (!m.has(k)) m.set(k, s.id); }
    return m;
  }, [lookups.styles]);
  const catName = (p: SheetParcel) => p.category || p.category2 || '';
  const cats = useMemo(() => {
    const m = new Map<string, { name: string; hint: string; lines: number; auto: number | null }>();
    for (const b of file.boxes) for (const p of b.parcels) {
      const name = catName(p);
      if (!name) continue;
      const c = m.get(name) || { name, hint: p.category2 && p.category2 !== name ? p.category2 : '', lines: 0, auto: categoryKeys(p).map((k) => styleIndex.get(k)).find((x) => x) ?? null };
      c.lines++;
      m.set(name, c);
    }
    return [...m.values()].sort((a, b) => b.lines - a.lines);
  }, [file, styleIndex]);
  const styleOf = (p: SheetParcel) => { const n = catName(p); return n in map ? map[n] : cats.find((c) => c.name === n)?.auto ?? null; };
  const styleLabel = (id: number) => { const s = lookups.styles.find((x) => x.id === id); return s ? pick(s, lang === 'thzh' ? 'zh' : lang) : `#${id}`; };

  const rows: Row[] = useMemo(() => {
    const seen = new Set<string>();
    return file.boxes.map((box, i) => {
      const contents = new Map<string, number>();
      let unmapped = 0;
      for (const p of box.parcels) {
        const sid = styleOf(p);
        const q = p.qty > 0 ? p.qty : 1;
        const label = sid ? styleLabel(sid) : catName(p) || '—';
        if (!sid) unmapped++;
        contents.set(label, (contents.get(label) || 0) + q);
      }
      const warn: string[] = [];
      if (!box.weight) warn.push(t('no weight', 'ไม่มีน้ำหนัก', '没有重量'));
      if (!(box.cubic1 && box.cubic2 && box.cubic3)) warn.push(t('no size', 'ไม่มีขนาด', '没有尺寸'));
      if (unmapped) warn.push(t('category not matched', 'ประเภทสินค้าไม่ตรง', '分类没对上'));
      const pw = box.parcels.reduce((s, p) => s + (p.weight || 0), 0);
      if (box.parcels.length > 1 && pw > 0 && Math.abs(pw - box.weight) > Math.max(0.5, box.weight * 0.05)) {
        warn.push(t(`parcels ${money(pw)} kg`, `น้ำหนักพัสดุรวม ${money(pw)} kg`, `小件合计 ${money(pw)} kg`));
      }
      const ex = existing?.[box.box_id];
      const skip = ex ? 'exists' : seen.has(box.box_id) ? 'dup' : null;
      seen.add(box.box_id);
      return { _i: i, box, contents: [...contents].map(([label, q]) => ({ label, q })), unmapped, skip, warn, existing: ex } as Row;
    });
  }, [file, existing, map, cats, lang]);

  const toSave = rows.filter((r) => !r.skip);
  const unmatched = cats.filter((c) => !(c.name in map ? map[c.name] : c.auto));
  const totals = { kg: toSave.reduce((s, r) => s + r.box.weight, 0), cbm: toSave.reduce((s, r) => s + cbm(r.box), 0), parcels: toSave.reduce((s, r) => s + r.box.parcels.length, 0) };
  const started = save.phase !== 'idle';
  const locked = started; // customer / round / categories can't change half way through a file

  const payload = (r: Row) => ({
    seq: r.box.seq, tracking_no: r.box.box_id, weight: r.box.weight, cubic1: r.box.cubic1, cubic2: r.box.cubic2, cubic3: r.box.cubic3,
    remark: [...new Set(r.box.parcels.map((p) => p.tracking).filter(Boolean))].join(', ') || null,
    styles: r.box.parcels.map((p) => ({ style_id: styleOf(p), quantity: p.qty > 0 ? p.qty : 1 })).filter((s) => s.style_id),
  });

  const run = async (from: number, s0 = save) => {
    stop.current = false;
    let st = { ...s0, phase: 'saving' as const, error: undefined as string | undefined };
    setSave(st);
    for (let i = from; i < toSave.length; i += BATCH) {
      if (stop.current) { setSave({ ...st, phase: 'paused', next: i }); return; }
      const part = toSave.slice(i, i + BATCH);
      try {
        const r: any = await api('/packing/import-boxes', { body: { customer_id: customer, shipment_id: shipment, transport: transport || null, ref: st.ref, file: file.name, boxes: part.map(payload) } });
        st = { ...st, ref: r.ref, next: i + part.length, created: st.created + r.created.length, skipped: st.skipped + r.skipped.length };
        setSave(st);
      } catch (e: any) {
        setSave({ ...st, phase: 'paused', next: i, error: e.message || String(e) });
        return;
      }
    }
    setSave({ ...st, phase: 'done', next: toSave.length });
    onSaved(st.ref);
  };
  const start = async () => {
    if (!customer) { toast(t('Choose the customer', 'กรุณาเลือกลูกค้า', '请选择客户'), 'err'); return; }
    if (unmatched.length && !(await ask(t(`${unmatched.length} categories are not matched. Those lines are saved without a category. Continue?`,
      `มี ${unmatched.length} ประเภทสินค้าที่ยังไม่ได้จับคู่ รายการนั้นจะไม่มีประเภทสินค้า ต้องการบันทึกต่อ?`, `${unmatched.length} 个分类没对上，这些行将不带分类保存。继续？`)))) return;
    try { localStorage.setItem(CAT_MAP_KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(CAT_MAP_KEY) || '{}'), ...Object.fromEntries(Object.entries(map).filter(([, v]) => v)) })); } catch { /* storage full / blocked */ }
    run(0, { phase: 'idle', next: 0, created: 0, skipped: 0, ref: null });
  };
  const close = async () => {
    if (save.phase === 'saving') {
      if (await ask(t('Stop after the current batch?', 'หยุดบันทึกหลังจากชุดนี้?', '当前批次后停止？'), { danger: true })) stop.current = true;
      return;
    }
    onClose();
  };

  const pct = toSave.length ? Math.round((save.next / toSave.length) * 100) : 100;
  const shown = onlyIssues ? rows.filter((r) => r.skip || r.warn.length) : rows;
  const issueCount = rows.filter((r) => r.skip || r.warn.length).length;
  return (
    <Modal open xl onClose={close} title={<>{t('Review import', 'ตรวจสอบก่อนบันทึก', '导入预览')} · {file.name}</>}
      footer={save.phase === 'done' ? <button className="primary" onClick={onClose}>{t('Close', 'ปิด', '关闭')}</button> : <>
        {!started && <button onClick={onBack}>{t('Other file', 'เลือกไฟล์อื่น', '换文件')}</button>}
        <button onClick={close}>{save.phase === 'saving' ? t('Stop', 'หยุด', '停止') : t('Cancel', 'ยกเลิก', '取消')}</button>
        {save.phase === 'paused'
          ? <button className="primary" onClick={() => run(save.next)}>{t('Continue', 'บันทึกต่อ', '继续')} ({toSave.length - save.next})</button>
          : <button className="primary" disabled={started || !existing || !customer || !toSave.length} onClick={start}>
            <FileSpreadsheet size={16} aria-hidden /> {t(`Save ${toSave.length} boxes`, `บันทึก ${toSave.length} กล่อง`, `保存 ${toSave.length} 包`)}</button>}
      </>}>
      {file.errors.length > 0 && <div className="badge bad" style={{ whiteSpace: 'normal', marginBottom: 12, display: 'block', padding: '6px 10px' }}>
        <TriangleAlert size={14} aria-hidden /> {file.errors.slice(0, 5).join(' · ')}{file.errors.length > 5 ? ` (+${file.errors.length - 5})` : ''}
      </div>}
      <div className="stats">
        <Stat label={t('Boxes to save', 'กล่องที่จะบันทึก', '要保存的包')} value={toSave.length} hint={`${totals.parcels} ${t('parcels', 'พัสดุ', '小件')}`} />
        <Stat label={t('Weight', 'น้ำหนักรวม', '总重量')} value={`${money(totals.kg)} kg`} hint={`${totals.cbm.toFixed(3)} ${t('CBM', 'คิว', '立方')}`} />
        <Stat label={t('Already saved (skip)', 'มีในระบบแล้ว (ข้าม)', '已存在（跳过）')} value={existing ? rows.filter((r) => r.skip).length : '…'} tone={rows.some((r) => r.skip) ? 'bad' : undefined} />
        <Stat label={t('Rows to check', 'แถวที่ควรตรวจ', '需检查')} value={issueCount} tone={issueCount ? 'warn' : 'good'} />
      </div>
      <Grid cols={3}>
        <Field label={t('Customer (whole file)', 'ลูกค้า (ทั้งไฟล์)', '客户（整个文件）')} hint={!customer ? t('Required', 'ต้องเลือก', '必选') : undefined}>
          {locked ? <input disabled value={lookups.customers.find((c) => c.id === customer)?.code || ''} /> : <CustomerPick value={customer} onChange={setCustomer} />}
        </Field>
        <Field label={t('Shipment round (optional)', 'รอบขนส่ง (ไม่บังคับ)', '发货单（可选）')}>
          {locked ? <input disabled value={lookups.shipments.find((s) => s.id === shipment)?.code || '—'} />
            : <ShipmentPick value={shipment} onChange={(v) => { setShipment(v); const tr = lookups.shipments.find((s) => s.id === v)?.transport; if (tr) setTransport(tr); }} placeholder={t('-- none --', '-- ไม่ระบุ --', '-- 不选 --')} />}
        </Field>
        <Field label={t('Transport', 'ส่งทาง รถ / เรือ', '运输方式')}>
          <select value={transport} disabled={locked} onChange={(e) => setTransport(e.target.value)}>
            <option value="">—</option><option value="truck">{t('Truck', 'รถ', '陆运')}</option><option value="ship">{t('Ship', 'เรือ', '海运')}</option>
          </select>
        </Field>
      </Grid>

      {started && (
        <div style={{ margin: '12px 0' }} role="status" aria-live="polite">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{save.phase === 'done' ? t('Done', 'บันทึกเสร็จแล้ว', '完成') : save.phase === 'paused' ? t('Paused', 'หยุดอยู่', '已暂停') : t('Saving…', 'กำลังบันทึก…', '保存中…')}</b>
            <span className="muted">{save.next} / {toSave.length} · {t('created', 'สร้างแล้ว', '已建')} {save.created}{save.skipped ? ` · ${t('skipped', 'ข้าม', '跳过')} ${save.skipped}` : ''}{save.ref ? ` · ref ${save.ref}` : ''}</span>
          </div>
          <div style={{ height: 8, background: 'var(--sunken)', borderRadius: 999, overflow: 'hidden', marginTop: 6 }}>
            <div style={{ width: `${pct}%`, height: '100%', background: save.error ? 'var(--bad)' : 'var(--good)', transition: 'width .2s' }} />
          </div>
          {save.error && <p className="badge bad" style={{ whiteSpace: 'normal', display: 'block', padding: '6px 10px', marginTop: 8 }}>
            {t(`Batch ${Math.floor(save.next / BATCH) + 1} failed: `, `ชุดที่ ${Math.floor(save.next / BATCH) + 1} บันทึกไม่สำเร็จ: `, `第 ${Math.floor(save.next / BATCH) + 1} 批失败：`)}{save.error}</p>}
        </div>
      )}

      {(unmatched.length > 0 || allCats) && !locked && (
        <div style={{ margin: '12px 0' }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{t('Match categories', 'จับคู่ประเภทสินค้า', '分类对应')}{unmatched.length ? <> <Badge tone="warn">{unmatched.length} {t('not matched', 'ยังไม่ตรง', '未对应')}</Badge></> : null}</b>
            <button className="link" onClick={() => setAllCats(!allCats)}>{allCats ? t('Only unmatched', 'แสดงเฉพาะที่ไม่ตรง', '只看未对应') : t(`All ${cats.length} categories`, `ทั้งหมด ${cats.length} ประเภท`, `全部 ${cats.length} 个分类`)}</button>
          </div>
          <Table rowKey="name" maxHeight={260} rows={allCats ? cats : unmatched} columns={[
            { key: 'name', label: t('In the file', 'ในไฟล์', '文件里'), render: (c) => <><b>{c.name}</b>{c.hint && <div className="muted" style={{ fontSize: 12 }}>{c.hint}</div>}</> },
            { key: 'lines', label: t('Lines', 'รายการ', '行'), align: 'right' },
            { key: 'style', label: t('Product category', 'ประเภทสินค้า', '产品分类'), width: '45%', render: (c) =>
              <StylePick key={`${c.name}:${c.name in map ? map[c.name] : c.auto}`} value={c.name in map ? map[c.name] : c.auto} onChange={(v) => setMap((m) => ({ ...m, [c.name]: v || null }))} /> },
          ]} />
        </div>
      )}
      {!unmatched.length && !allCats && !locked && <p className="muted"><button className="link" onClick={() => setAllCats(true)}>{t(`All ${cats.length} categories matched — check`, `จับคู่ประเภทสินค้าครบ ${cats.length} ประเภท — ดู`, `${cats.length} 个分类全部对应 — 查看`)}</button></p>}

      <div className="row" style={{ margin: '12px 0 8px', justifyContent: 'space-between' }}>
        <b>{t('Boxes', 'รายการกล่อง', '包裹')} ({rows.length})</b>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> {t('Only rows to check', 'เฉพาะแถวที่ควรตรวจ', '只看需检查')} ({issueCount})</label>
      </div>
      <Table rowKey="_i" maxHeight={420} rows={shown} rowClass={(r) => (r.skip ? 'muted' : '')} columns={[
        { key: 'no', label: '#', render: (r) => r.box.no || r.box.seq },
        { key: 'box_id', label: 'PackingID', render: (r) => <b>{r.box.box_id}</b> },
        { key: 'tracking', label: t('Parcel tracking', 'แทรคพัสดุ', '快递单号'), render: (r) => <span className="clip" title={r.box.parcels.map((p) => p.tracking).join('\n')}>
          {r.box.parcels.length > 1 ? <Badge tone="info">{r.box.parcels.length} {t('parcels', 'พัสดุ', '小件')}</Badge> : null} {r.box.parcels[0]?.tracking}</span> },
        { key: 'contents', label: t('Contents', 'สินค้า', '产品'), render: (r) => <span className="clip">{r.contents.map((c) => `${c.label} ×${c.q}`).join(' · ')}</span> },
        { key: 'weight', label: 'kg', align: 'right', render: (r) => money(r.box.weight) },
        { key: 'dims', label: 'cm', render: (r) => `${r.box.cubic1}×${r.box.cubic2}×${r.box.cubic3}` },
        { key: 'cbm', label: t('CBM', 'คิว', '立方'), align: 'right', render: (r) => cbm(r.box).toFixed(4) },
        { key: 'st', label: t('Check', 'ตรวจ', '检查'), render: (r) => <span className="row" style={{ gap: 4 }}>
          {r.skip === 'exists' && <Badge tone="bad">{t('already saved', 'มีแล้ว', '已存在')} {r.existing?.packing_code} · {r.existing?.customer_code}</Badge>}
          {r.skip === 'dup' && <Badge tone="bad">{t('duplicate in file', 'ซ้ำในไฟล์', '文件内重复')}</Badge>}
          {!r.skip && r.warn.map((w) => <Badge key={w} tone="warn">{w}</Badge>)}
          {!r.skip && !r.warn.length && <Badge tone="good">OK</Badge>}
        </span> },
      ]} empty={t('No rows', 'ไม่มีรายการ', '没有')} />
    </Modal>
  );
}
