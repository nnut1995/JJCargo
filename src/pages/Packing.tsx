import { useEffect, useRef, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { api, useApi, useApp, useCan, useLang, useT, pick, cbm, money } from '../lib';
import { Page, Card, Grid, Field, Table, CustomerPick, ShipmentPick, StylePick, Badge, Modal, PrintModal, Barcode, Tabs, useAction, useAsk, useToast, Bi } from '../ui';
import { Printer, ReceiptText, Plus, X, PackagePlus, PackageOpen, FileSpreadsheet, ArrowLeft, Combine, Ungroup } from 'lucide-react';

// One reference per box for lists: order no. first, then tracking, then the reference id (yyyymmnnnn).
/** Box code + sack info: a sack shows how many parcels it holds, a parcel shows which sack it is in. */
function BoxCode({ r }: { r: any }) {
  const t = useT();
  return <><b>{r.packing_code}</b>
    {r.child_count > 0 && <> <Badge tone="info">{t(`Sack · ${r.child_count}`, `กระสอบ · ${r.child_count} ชิ้น`, `合并包 · ${r.child_count}`)}</Badge></>}
    {r.parent_code && <div className="muted">{t('in sack', 'อยู่ในกระสอบ', '在合并包')} {r.parent_code}</div>}</>;
}
/** "เสื้อผ้า ×50 · รองเท้า ×4" from the contents_json column of the box lists. */
const contentsOf = (r: any): { th?: string; zh?: string; en?: string; q: number }[] => { try { return JSON.parse(r.contents_json || '[]'); } catch { return []; } };
const contentsText = (r: any, lang: any) => contentsOf(r).map((c) => `${pick(c, lang)} ×${c.q}`).join(' · ');
/** Same split as the server (splitStyles): 10 over 3 boxes -> "4, 3, 3". */
const perBox = (q: number, n: number) => {
  if (!(n > 1)) return String(q);
  if (Number.isInteger(q)) { const b = Math.floor(q / n), r = q % n; return r ? `${b + 1} ×${r}, ${b} ×${n - r}` : String(b); }
  const each = Math.floor((q / n) * 100) / 100; return `${Math.round((q - each * (n - 1)) * 100) / 100}, ${each} ×${n - 1}`;
};
const boxRef = (r: { order_nos?: string | null; tracking_no?: string | null; reference_id?: string | null }) => r.order_nos || r.tracking_no || r.reference_id || '';
// How the box travels to Thailand (packings.transport)
function TransportPick({ value, onChange, all }: { value: string | null | undefined; onChange: (v: string) => void; all?: boolean }) {
  const t = useT();
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{all ? t('All', 'ทั้งหมด', '全部') : '—'}</option>
      <option value="truck">{t('Truck', 'รถ', '陆运')}</option>
      <option value="ship">{t('Ship', 'เรือ', '海运')}</option>
      {all && <option value="none">{t('Not set', 'ยังไม่ระบุ', '未选')}</option>}
    </select>
  );
}
// Extra customers on a box, for tracking only (shipping stays with the main customer)
function OtherCustomersPick({ value, main, onChange }: { value: number[] | undefined; main: any; onChange: (ids: number[]) => void }) {
  const t = useT();
  const { lookups } = useApp();
  const ids = (value || []).filter((x) => x !== main);
  const code = (id: number) => lookups.customers.find((c) => c.id === id)?.code || `#${id}`;
  return (
    <div>
      <CustomerPick value={null} onChange={(v) => { if (v && v !== main && !ids.includes(v)) onChange([...ids, v]); }} placeholder={t('Add customer', '+ เพิ่มลูกค้ารอง', '+ 添加客户')} />
      {ids.length > 0 && <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
        {ids.map((id) => <Badge key={id}>{code(id)} <button className="link" onClick={() => onChange(ids.filter((x) => x !== id))} aria-label={`remove ${code(id)}`}><X size={12} aria-hidden /></button></Badge>)}
      </div>}
    </div>
  );
}
/** kg per CBM (density) of a customer line or of the whole list; '—' when there is no size */
const kgPerCbm = (kg: any, cbm: any) => Number(cbm) > 0 ? money(Number(kg || 0) / Number(cbm), 2) : '—';
const useTransportText = () => { const t = useT(); return (v?: string | null) => v === 'truck' ? t('Truck', 'รถ', '陆运') : v === 'ship' ? t('Ship', 'เรือ', '海运') : ''; };
const orderLabel = (r: { order_no?: string | null; order_id?: number }) => r.order_no || `#${r.order_id}`;
/** One goods receipt = one running ref number; the -n suffix (boxes saved together) is ignored. */
const refBase = (p: any) => String(p.reference_id || '').replace(/-\d+$/, '');
export const mixedRefs = (packings: any[]) => new Set(packings.map(refBase)).size > 1;
const cbmText = (p: any) => cbm({ cubic1: Number(p.cubic1), cubic2: Number(p.cubic2), cubic3: Number(p.cubic3) }).toFixed(4);

export function LabelDoc({ packings }: { packings: any[] }) {
  const { lookups } = useApp();
  const { lang } = useLang();
  const text = lookups.settings.print_text;
  return (
    <div>
      {packings.map((p) => (
        <div className="label-card" key={p.id}>
          <div className="row" style={{ justifyContent: 'space-between' }}><b>{text}</b><span>{p.shipment_code || ''}</span></div>
          <div className="code">{p.customer_code}</div>
          <Barcode value={p.packing_code} />
          <div className="meta">
            <span>{p.weight ? `${p.weight} kg` : '— kg'}</span>
            <span>{p.cubic1}×{p.cubic2}×{p.cubic3} cm</span>
            <span><b>{cbmText(p)} cbm</b></span>
            <span>{p.ctn ? `CTN ${p.ctn}/${p.no ?? ''}` : ''}</span>
            {p.transport && <span><b>{p.transport === 'truck' ? 'รถ 陆运' : 'เรือ 海运'}</b></span>}
          </div>
          <div style={{ fontSize: 12, marginTop: 4 }}>
            {[...(p.items || []).map((i: any) => `${orderLabel(i)} ${i.product_id || ''} ×${i.quantity}`),
              ...(p.styles || []).map((s: any) => `${pick({ th: s.style_th, zh: s.style_zh, en: s.style_en }, lang)} ×${s.quantity}`)].join(' · ')}
          </div>
          {p.children?.length > 0 && <div style={{ fontSize: 12 }}>{p.children.length} ชิ้น 件: {p.children.map((c: any) => c.packing_code).join(' · ')}</div>}
          {p.reference_id && <div style={{ fontSize: 12 }}>Ref: {p.reference_id}</div>}
          {p.tracking_no && <div style={{ fontSize: 12 }}>Track: {p.tracking_no}</div>}
          {p.remark && <div style={{ fontSize: 12 }}>{p.remark}</div>}
        </div>
      ))}
    </div>
  );
}

// Fixed terms + contacts printed at the bottom of every goods receipt (text from JJ Cargo, 2026-11-12)
const RECEIPT_TERMS: [string, string][] = [
  ['บริษัทไม่รับขนส่งสินค้าที่ผิดกฎหมาย หากพบสินค้าดังกล่าว ลูกค้าจะต้องได้รับโทษทางกฎหมาย', '如发现有违禁品，采购者和供货商需自己承担法律责任。'],
  ['ทางบริษัทเพียงช่วยรับสินค้าให้ลูกค้าเท่านั้น ไม่สามารถรับผิดชอบค่าสินค้าให้ลูกค้าได้', '本公司只代客户收货，概不负责货款。'],
];
const RECEIPT_CONTACTS: [string, string][] = [['จีน 中国', '13533358790'], ['ไทย 泰国', '0624245141']];

/** ใบรับของ — handed to the person who dropped the goods off. */
export function ReceiptDoc({ packings }: { packings: any[] }) {
  const t = useT();
  const { lookups } = useApp();
  const first = packings[0] || {};
  const now = new Date();
  // one note for the whole receipt: box remarks without the automatic "(i/n)" counter, each once
  const notes = [...new Set(packings.map((p) => String(p.remark || '').replace(/\s*\(\d+\/\d+\)$/, '').trim()).filter(Boolean))];
  // contents of all the boxes added up per category (receive-without-bill shares one entry out between the boxes)
  const contents = new Map<number, { th?: string; zh?: string; q: number }>();
  for (const p of packings) for (const st of p.styles || []) {
    const c = contents.get(st.style_id) || { th: st.style_th, zh: st.style_zh || st.style_en, q: 0 };
    c.q = Math.round((c.q + Number(st.quantity)) * 100) / 100; contents.set(st.style_id, c);
  }
  const transports = [...new Set(packings.map((p) => p.transport).filter((x) => x === 'truck' || x === 'ship'))] as string[];
  if (mixedRefs(packings)) return <div className="doc receipt"><p><b>{t('These boxes have different ref numbers: one goods receipt per ref.', 'กล่องที่เลือกมีเลข ref ต่างกัน ออกใบรับของรวมกันไม่ได้ (1 ใบต่อ 1 เลข ref)', '所选包裹的 ref 号不同，不能开同一张收货单')}</b></p>
    <p>{[...new Set(packings.map(refBase))].map((r) => r || '—').join(', ')}</p></div>;
  return (
    <div className="doc rcpt">
      <header className="rcpt-head">
        <div>
          <div className="rcpt-brand">{lookups.settings.print_text}</div>
          <div className="rcpt-title">ใบรับสินค้า <span>收货单</span></div>
        </div>
        <div className="rcpt-date">
          <div>{t('Date', 'วันที่', '日期')}</div>
          <b>{now.toLocaleDateString('en-CA')}</b>
          <span>{now.toTimeString().slice(0, 5)}</span>
        </div>
      </header>
      <div className="rcpt-facts">
        <div><span>รหัสลูกค้า 客户</span><b>{first.customer_code || '—'}</b></div>
        <div><span>เลข ref 单号</span><b>{refBase(first) || '—'}</b></div>
        <div><span>จำนวน 件数</span><b>{packings.length} <small>กล่อง 件</small></b></div>
        <div><span>ขนส่งทาง 运输方式</span><b>{transports.length ? transports.map((x) => x === 'truck' ? 'รถ 陆运' : 'เรือ 海运').join(' / ') : '—'}</b></div>
      </div>
      {contents.size > 0 && <div className="rcpt-note"><span>สินค้า 产品</span>{[...contents.values()].map((c) => `${[c.th, c.zh].filter(Boolean).join(' ')} ×${c.q}`).join(' · ')}</div>}
      {notes.length > 0 && <div className="rcpt-note"><span>{t('Remark', 'หมายเหตุ', '备注')}</span>{notes.join(' · ')}</div>}
      <section className="rcpt-terms">
        <h3>หมายเหตุ 备注</h3>
        <ol>{RECEIPT_TERMS.map(([th, zh]) => <li key={th}>{th}<span>{zh}</span></li>)}</ol>
        <div className="rcpt-contacts">
          <span>เบอร์ติดต่อ 联系方式</span>
          {RECEIPT_CONTACTS.map(([where, tel]) => <span key={tel}>{where}: <b>{tel}</b></span>)}
        </div>
      </section>
      <footer className="rcpt-sign">
        <div><i />ผู้ส่ง 送货人</div>
        <div><i />ผู้รับ 收货人</div>
      </footer>
    </div>
  );
}

/** Print labels and/or a goods receipt for a set of boxes. */
export function PackPrint({ packings, onClose, start = 'labels' }: { packings: any[] | null; onClose: () => void; start?: 'labels' | 'receipt' }) {
  const t = useT();
  const [tab, setTab] = useState<string>(start);
  useEffect(() => setTab(start), [packings, start]);
  return (
    <PrintModal open={!!packings} onClose={onClose} title={t('Print', 'ปริ้น', '打印')}>
      <div className="no-print"><Tabs value={tab} onChange={setTab} tabs={[
        { key: 'labels', label: `${t('Box labels', 'ป้ายติดกล่อง', '标签')} (${packings?.length || 0})` },
        { key: 'receipt', label: t('Goods receipt', 'ใบรับของ', '收货单') },
      ]} /></div>
      {packings && (tab === 'labels' ? <LabelDoc packings={packings} /> : <ReceiptDoc packings={packings} />)}
    </PrintModal>
  );
}

function Measure({ v, set }: { v: any; set: (x: any) => void }) {
  const t = useT();
  return (
    <>
      <Field label={t('Weight kg (optional)', 'น้ำหนัก (กก.) ไม่บังคับ', '重量')}><input type="number" step="any" value={v.weight ?? ''} onChange={(e) => set({ ...v, weight: e.target.value })} /></Field>
      <Field label={t('Width cm', 'กว้าง', '宽')}><input type="number" step="any" value={v.cubic1 ?? ''} onChange={(e) => set({ ...v, cubic1: e.target.value })} /></Field>
      <Field label={t('Length cm', 'ยาว', '长')}><input type="number" step="any" value={v.cubic2 ?? ''} onChange={(e) => set({ ...v, cubic2: e.target.value })} /></Field>
      <Field label={t('Height cm', 'สูง', '高')}><input type="number" step="any" value={v.cubic3 ?? ''} onChange={(e) => set({ ...v, cubic3: e.target.value })} /></Field>
    </>
  );
}

/** NewPackingListForm (pack with order) and ReceiveNoBillForm (pack without order), shown as a dialog on the packing list. */
function PackNewModal({ mode, order, onClose, onSaved }: { mode: 'order' | 'nobill'; order?: string; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const { lookups } = useApp();
  const { run, busy } = useAction();
  const blank = { customer_id: null as any, shipment_id: null as any, weight: '', cubic1: '', cubic2: '', cubic3: '', remark: '', tracking_no: '', boxes: 1, ctn: '', no: '' };
  const [h, setH] = useState<any>(blank);
  const [items, setItems] = useState<any[]>([]);
  const [styles, setStyles] = useState<any[]>([]);
  const [orderId, setOrderId] = useState(order || '');
  const [newStyle, setNewStyle] = useState<any>({ style_id: null, quantity: 1 });
  const [print, setPrint] = useState<{ packings: any[]; start: 'labels' | 'receipt' } | null>(null);
  const [last, setLast] = useState<any[]>([]);
  const waiting = useApi<any[]>(mode === 'order' && (h.customer_id || orderId) ? '/packing/waiting' : null, { customer_id: h.customer_id, order_id: orderId });
  const chosen = new Set(items.map((i) => i.order_item_id));
  useEffect(() => { setItems([]); }, [h.customer_id]);
  const leftOf = (r: any) => Math.max(r.received_qty, r.quantity) - r.packed_qty;
  const addItem = (r: any) => {
    if (h.customer_id && r.customer_id !== h.customer_id) return;
    if (!h.customer_id) setH((x: any) => ({ ...x, customer_id: r.customer_id }));
    setItems((xs) => [...xs, { order_item_id: r.id, order_id: r.order_id, order_no: r.order_no, product_id: r.product_id, left: leftOf(r), quantity: leftOf(r),
      style: pick({ th: r.style_th, zh: r.style_zh, en: r.style_en }, lang) }]);
  };
  const addStyle = () => {
    if (!newStyle.style_id || !(Number(newStyle.quantity) > 0)) return;
    setStyles([...styles, { ...newStyle, key: Math.random() }]);
    setNewStyle({ style_id: null, quantity: 1 });
  };
  // a category picked but not yet added with the Add button still goes in (it used to be dropped silently)
  const allStyles = newStyle.style_id && Number(newStyle.quantity) > 0 ? [...styles, newStyle] : styles;
  const save = async () => {
    const r: any = await run(() => api('/packing', { body: { ...h, tracking_no: mode === 'nobill' ? h.tracking_no : '', items: mode === 'order' ? items : [], styles: allStyles.map((s) => ({ style_id: s.style_id, quantity: s.quantity })) } }),
      t('Saved', 'บันทึกแล้ว', '已保存'));
    if (!r) return;
    setLast(r.packings);
    if (lookups.settings.print_after_pack === '1') setPrint({ packings: r.packings, start: mode === 'nobill' ? 'receipt' : 'labels' });
    setItems([]); setStyles([]); setNewStyle({ style_id: null, quantity: 1 }); setH({ ...blank, customer_id: h.customer_id, transport: h.transport });
    waiting.reload(); onSaved();
  };
  const styleName = (id: number) => { const s = lookups.styles.find((x) => x.id === id); return s ? pick(s, lang) : id; };
  const saveRef = useRef(save);
  saveRef.current = save;
  const canSave = !busy && !!h.customer_id;
  useEffect(() => {
    if (print) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'F1') { e.preventDefault(); if (canSave) void saveRef.current(); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [canSave, print]);
  const noMeasure = !Number(h.weight) || !(Number(h.cubic1) * Number(h.cubic2) * Number(h.cubic3));
  return (
    <>
      {/* hidden (state kept) while the print dialog is up, so the two dialogs never stack */}
      <Modal open={!print} xl onClose={onClose}
        title={mode === 'order' ? t('Pack & weigh', 'แพคของ + ชั่งน้ำหนัก', '打包+称重') : t('Receive without bill', 'รับของไม่มีบิล', '没有订单收货')}
        footer={<>
          {last.length > 0 && <span className="muted" style={{ marginRight: 'auto', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {t('Last saved', 'บันทึกล่าสุด', '刚保存')}: <b>{last.map((p) => p.packing_code).join(', ')}</b>
            <button className="link" onClick={() => setPrint({ packings: last, start: 'labels' })}><Printer size={16} aria-hidden /> {t('Labels', 'ปริ้นป้าย', '打印标签')}</button>
            <button className="link" onClick={() => setPrint({ packings: last, start: 'receipt' })}><ReceiptText size={16} aria-hidden /> {t('Receipt', 'ใบรับของ', '收货单')}</button>
          </span>}
          <button onClick={onClose}>{t('Close', 'ปิด', '关闭')}</button>
          <button className="primary" disabled={!canSave} onClick={save} title={t('Shortcut: F1', 'กด F1 เพื่อบันทึกได้', '快捷键 F1')}>{t('Save', 'บันทึก', '保存')} <kbd className="on-primary">F1</kbd></button>
        </>}>
        <Grid cols={4}>
          <Field label={t('Customer code', 'รหัสลูกค้า', '客户代码') + ' *'}><CustomerPick value={h.customer_id} onChange={(v) => setH({ ...h, customer_id: v })} placeholder={t('Customer code', 'รหัสลูกค้า', '客户代码')} autoFocus /></Field>
          {mode === 'order' && <Field label={t('…or find by order no.', 'หรือค้นจากเลขออเดอร์', '或订单号')}><input value={orderId} onChange={(e) => setOrderId(e.target.value)} /></Field>}
          {mode === 'nobill' && <Field label={t('Number of boxes', 'จำนวนกล่อง / กระสอบ', '包数')} hint={t('One label each', 'สร้างหลายกล่องพร้อมกัน ป้ายละ 1 ใบ', '每包一张标签')}><input type="number" min={1} value={h.boxes} onChange={(e) => setH({ ...h, boxes: e.target.value })} /></Field>}
          {mode === 'nobill' && <Field label={t('Tracking no. (optional)', 'เลขแทรค (ไม่บังคับ)', '别的单号')}
            hint={Number(h.boxes) > 1 && h.tracking_no.trim() ? `${t('Saved as', 'จะบันทึกเป็น', '保存为')} ${h.tracking_no.trim()}-1 … ${h.tracking_no.trim()}-${h.boxes}` : undefined}><input value={h.tracking_no} onChange={(e) => setH({ ...h, tracking_no: e.target.value })} /></Field>}
          <Field label={t('Transport', 'ส่งทาง รถ / เรือ', '运输方式')}><TransportPick value={h.transport} onChange={(v) => setH({ ...h, transport: v })} /></Field>
          <Field label={t('Other customers (tracking only)', 'ลูกค้ารอง (ไว้ติดตาม ไม่คิดเงิน)', '其他客户（仅跟踪）')}><OtherCustomersPick value={h.other_customer_ids} main={h.customer_id} onChange={(v) => setH({ ...h, other_customer_ids: v })} /></Field>
          <Measure v={h} set={setH} />
          {lookups.settings.input_ctn_and_no === '1' && <>
            <Field label="CTN"><input type="number" value={h.ctn} onChange={(e) => setH({ ...h, ctn: e.target.value })} /></Field>
            <Field label="No."><input type="number" value={h.no} onChange={(e) => setH({ ...h, no: e.target.value })} /></Field>
          </>}
          <Field label={t('Remark', 'หมายเหตุ', '备注')} wide><input value={h.remark} onChange={(e) => setH({ ...h, remark: e.target.value })} /></Field>
        </Grid>
        <div className="muted" style={{ marginTop: 8 }}>
          {t('CBM', 'คิว', '立方')}: {cbmText(h)} m³
          {noMeasure && <> · {t('Weight and size can be filled in later under “Weigh boxes later”.', 'ยังไม่ชั่ง/วัดก็บันทึกได้ แล้วค่อยไปใส่ทีหลังที่เมนู “ชั่งน้ำหนัก / วัดขนาดทีหลัง”', '可以稍后补录重量尺寸')}</>}
        </div>
        {mode === 'order' && (
          <div className="split" style={{ marginTop: 16 }}>
            <div>
              <h3><Bi>{t('Order lines waiting to pack', 'รายการรอแพค (คลิกเพื่อใส่กล่อง)', '等待打包')}</Bi></h3>
              <Table maxHeight={300} rows={(waiting.data || []).filter((r) => !chosen.has(r.id))} onRow={addItem} columns={[
                { key: 'order_no', label: t('Order no.', 'เลขออเดอร์', '订单号'), render: (r) => <b>{orderLabel(r)}</b> },
                { key: 'customer_code', label: t('Customer', 'ลูกค้า', '客户') },
                { key: 'product_id', label: t('Product', 'รหัสสินค้า', '款号') },
                { key: 'quantity', label: t('Ordered', 'สั่ง', '订'), align: 'right' },
                { key: 'packed_qty', label: t('Packed', 'แพคแล้ว', '已打包'), align: 'right' },
                { key: 'left', label: t('To pack', 'เหลือแพค', '待打包'), align: 'right', render: (r) => <b>{leftOf(r)}</b> },
              ]} empty={h.customer_id || orderId ? t('Nothing waiting to pack', 'ไม่มีรายการรอแพค', '没有') : t('Choose a customer or type an order no.', 'เลือกลูกค้า หรือพิมพ์เลขออเดอร์', '先选择客户')} />
            </div>
            <div>
              <h3><Bi>{t('In this box', 'ในกล่อง / กระสอบนี้', '本包')}</Bi></h3>
              <Table rowKey="order_item_id" rows={items} columns={[
                { key: 'order_no', label: t('Order no.', 'เลขออเดอร์', '订单号'), render: (r) => <b>{orderLabel(r)}</b> },
                { key: 'product_id', label: t('Product', 'รหัสสินค้า', '款号') },
                { key: 'quantity', label: t('Qty', 'จำนวน', '数量'), width: 110, render: (r) => <input type="number" step="any" min={0} max={r.left} value={r.quantity} onChange={(e) => setItems(items.map((x) => x.order_item_id === r.order_item_id ? { ...x, quantity: e.target.value } : x))} /> },
                { key: 'left', label: t('of', 'จาก', '共'), align: 'right' },
                { key: 'x', label: '', render: (r) => <button className="link danger" onClick={() => setItems(items.filter((x) => x.order_item_id !== r.order_item_id))}><X size={16} aria-hidden /><span className="sr-only">Remove</span></button> },
              ]} empty={t('Click a line on the left', 'คลิกรายการด้านซ้าย', '点击左边')} />
            </div>
          </div>
        )}
        {/* pack & weigh: contents come from the order lines only; receive-without-bill picks categories */}
        {mode === 'nobill' && <>
        <h3 style={{ marginTop: 16 }}><Bi>{t('Contents (optional)', 'สินค้าในกล่อง (ไม่บังคับ ใส่ทีหลังได้)', '产品')}</Bi></h3>
        <div className="row" style={{ marginBottom: 10 }}>
          <div style={{ minWidth: 260, flex: 1 }}><StylePick value={newStyle.style_id} onChange={(v) => setNewStyle({ ...newStyle, style_id: v })} /></div>
          <input type="number" style={{ width: 100 }} value={newStyle.quantity} onChange={(e) => setNewStyle({ ...newStyle, quantity: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addStyle(); } }} aria-label={t('Qty', 'จำนวน', '数量')} />
          <button onClick={addStyle}><Plus size={16} aria-hidden /> {t('Add', 'เพิ่ม', '加')}</button>
        </div>
        {Number(h.boxes) > 1 && allStyles.length > 0 && <p className="muted" style={{ marginTop: 0 }}>{t(`Quantities are shared out between the ${h.boxes} boxes.`, `จำนวนจะถูกเฉลี่ยไปทั้ง ${h.boxes} กล่อง`, `数量平均分到 ${h.boxes} 包`)}</p>}
        {styles.length > 0 && <Table rowKey="key" rows={styles} columns={[
          { key: 'style_id', label: t('Category', 'ประเภทสินค้า', '产品分类'), render: (r) => styleName(r.style_id) },
          { key: 'quantity', label: t('Qty', 'จำนวน', '数量'), align: 'right' },
          ...(Number(h.boxes) > 1 ? [{ key: 'each', label: t('Per box', 'ต่อกล่อง', '每包'), align: 'right' as const, render: (r: any) => perBox(Number(r.quantity), Number(h.boxes)) }] : []),
          { key: 'x', label: '', render: (r) => <button className="link danger" onClick={() => setStyles(styles.filter((s) => s.key !== r.key))}><X size={16} aria-hidden /><span className="sr-only">Remove</span></button> },
        ]} />}
        </>}
      </Modal>
      <PackPrint packings={print?.packings || null} start={print?.start} onClose={() => setPrint(null)} />
    </>
  );
}

/** ชั่งน้ำหนัก / วัดขนาดทีหลัง — fill weight and size for many boxes in one grid. */
export function PackWeigh() {
  const t = useT();
  const [q, setQ] = useState<any>({ unmeasured: '1', sent: '0', sort: 'old' }); // oldest first: weigh what has waited longest
  const { data, reload } = useApi<any[]>('/packing', q);
  const [edits, setEdits] = useState<Record<number, any>>({});
  const [sel, setSel] = useState<Set<any>>(new Set());
  const [print, setPrint] = useState<any[] | null>(null);
  const [bulk, setBulk] = useState<any>({ weight: '', cubic1: '', cubic2: '', cubic3: '' });
  const { run, busy } = useAction();
  const rows = (data || []).map((r) => ({ ...r, ...edits[r.id] }));
  // bulk: copy the filled-in fields to every ticked box (saved together with the normal Save)
  const bulkFields = Object.entries(bulk).filter(([, v]) => v !== '' && v !== null);
  const applyBulk = () => {
    if (!sel.size || !bulkFields.length) return;
    setEdits((e) => { const n = { ...e }; sel.forEach((id) => { n[id] = { ...n[id], ...Object.fromEntries(bulkFields) }; }); return n; });
  };
  const dirty = Object.keys(edits).length;
  const set = (id: number, k: string, v: string) => setEdits((e) => ({ ...e, [id]: { ...e[id], [k]: v } }));
  const save = async () => {
    const body = { rows: Object.entries(edits).map(([id, v]) => ({ id: Number(id), ...v })) };
    if (!await run(() => api('/packing/measure', { body }))) return;
    setEdits({}); reload();
    // labels for the boxes just weighed, so the new kg / size can go on the box straight away
    setPrint(await Promise.all(body.rows.map((r) => api(`/packing/${r.id}`))));
  };
  // Enter jumps to the same field on the next box, like a spreadsheet
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const all = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-m]'));
    const i = all.indexOf(e.currentTarget);
    (all[i + 1])?.focus();
    (all[i + 1])?.select();
  };
  const cell = (k: string) => (r: any) => <input data-m type="number" step="any" min={0} style={{ width: 90 }} value={r[k] || ''} onKeyDown={onKey} onChange={(e) => set(r.id, k, e.target.value)} />;
  const printSel = async () => setPrint(await Promise.all([...sel].map((id) => api(`/packing/${id}`))));
  const { ask } = useAsk();
  // กระสอบรวม: small parcels (any customers) go into one sack with its own label; tick a sack too to add to it
  const picked = rows.filter((r) => sel.has(r.id));
  const sacks = picked.filter((r) => r.child_count > 0);
  const canSack = picked.length > 1 && sacks.length <= 1;
  const merge = async () => {
    const parcels = picked.filter((r) => !(r.child_count > 0)).map((r) => r.packing_code).join(', ');
    const msg = sacks[0]
      ? t(`Put ${parcels} into sack ${sacks[0].packing_code}?`, `ใส่ ${parcels} เข้ากระสอบ ${sacks[0].packing_code}?`, `把 ${parcels} 放进 ${sacks[0].packing_code}？`)
      : t(`Put ${parcels} into a new combined sack? The sack has no customer of its own; each parcel keeps its code and customer and is weighed / charged after the split.`,
        `รวม ${parcels} ใส่ "กระสอบรวม" ใบใหม่? กระสอบไม่ต้องระบุลูกค้า แต่ละชิ้นยังเก็บเลขกล่องและลูกค้าเดิมไว้ ชั่ง/คิดค่าส่งแต่ละชิ้นตอนแยกกระสอบ`,
        `把 ${parcels} 放进新的合并包？合并包不需要客户，每个包保留原包号和客户，拆包后再称重计费`);
    if (!await ask(msg)) return;
    const p: any = await run(() => api('/packing/merge', { body: { ids: picked.map((r) => r.id) } }), t('Done', 'รวมใส่กระสอบแล้ว', '已合并'));
    if (!p) return;
    setEdits((e) => { const n = { ...e }; picked.forEach((r) => { if (!(r.child_count > 0)) delete n[r.id]; }); return n; });
    setSel(new Set()); reload();
    setPrint([p]); // label for the sack
  };
  return (
    <Page title={t('Weigh boxes later', 'ชั่งน้ำหนัก / วัดขนาดทีหลัง', '补录重量尺寸')}
      actions={<>
        <button disabled={!sel.size} onClick={printSel}><Printer size={16} aria-hidden /> {t('Print labels', 'ปริ้นป้าย', '打印')} ({sel.size})</button>
        <button disabled={!canSack || busy} onClick={merge}
          title={sacks.length > 1 ? t('Tick only one sack', 'ติ๊กกระสอบได้ใบเดียว', '只能选一个合并包') : undefined}>
          <Combine size={16} aria-hidden /> {t('Put into one sack', 'รวมใส่กระสอบ', '合并成一个包')} ({sel.size})</button>
        <button className="primary" disabled={!dirty || busy} onClick={save}>{t('Save', 'บันทึก', '保存')} ({dirty})</button></>}>
      <Card>
        <Grid cols={4}>
          <Field label={t('Customer code', 'รหัสลูกค้า', '客户')}><CustomerPick value={q.customer_id} onChange={(v) => setQ({ ...q, customer_id: v })} /></Field>
          <Field label={t('Shipment round', 'รอบขนส่ง', '发货单')}><ShipmentPick value={q.shipment_id} onChange={(v) => setQ({ ...q, shipment_id: v })} placeholder={t('All rounds', '--ทุกรอบขนส่ง--', '所有的发货单')} /></Field>
          <Field label={t('Order / tracking / box no. / ref', 'เลขออเดอร์ / แทรค / เลขกล่อง / ref', '订单号 / 单号 / 包号 / 参考号')}><input value={q.ref || ''} onChange={(e) => setQ({ ...q, ref: e.target.value })} /></Field>
          <Field label={t('Show', 'แสดง', '显示')}>
            <select value={q.unmeasured} onChange={(e) => setQ({ ...q, unmeasured: e.target.value })}>
              <option value="1">{t('Missing weight or size', 'เฉพาะที่ยังไม่ชั่ง/วัด', '未称重')}</option><option value="">{t('All boxes', 'ทั้งหมด', '全部')}</option>
            </select>
          </Field>
        </Grid>
        <div className="row" style={{ marginTop: 12, alignItems: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
          <b style={{ alignSelf: 'center' }}>{t('Same for ticked boxes', 'ใส่ค่าเดียวกันให้ที่ติ๊ก', '批量填写')}:</b>
          {(['weight', 'cubic1', 'cubic2', 'cubic3'] as const).map((k) => (
            <input key={k} type="number" step="any" min={0} style={{ width: 110 }} value={bulk[k]} onChange={(e) => setBulk({ ...bulk, [k]: e.target.value })}
              placeholder={k === 'weight' ? 'kg' : k === 'cubic1' ? t('W cm', 'กว้าง', '宽') : k === 'cubic2' ? t('L cm', 'ยาว', '长') : t('H cm', 'สูง', '高')} aria-label={k} />
          ))}
          <button disabled={!sel.size || !bulkFields.length} onClick={applyBulk}>{t('Apply to ticked', 'ใส่ให้ที่ติ๊ก', '应用到已选')} ({sel.size})</button>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>{t('Type the numbers and press Enter to move down, or tick boxes and fill them all at once above. Press Save once at the end. Small parcels: tick them and press "Put into one sack" (customers may differ), then weigh the sack. Parcels in a sack are weighed after the split.', 'พิมพ์ตัวเลขแล้วกด Enter เพื่อไปช่องถัดไป หรือติ๊กหลายกล่องแล้วใส่ค่าเดียวกันด้านบน เสร็จแล้วกดบันทึกครั้งเดียว พัสดุชิ้นเล็ก ติ๊กแล้วกด "รวมใส่กระสอบ" (คนละลูกค้าได้) แล้วชั่งกระสอบ ส่วนแต่ละชิ้นค่อยชั่งตอนแยกกระสอบ', '输入后按 Enter 跳到下一格，或勾选后批量填写，最后保存。小包可勾选后点“合并成一个包”（可不同客户），称合并包；拆包后再称每个小包')}</p>
      </Card>
      <Table rows={rows} selectable={() => true} selected={sel} onSelect={setSel} rowClass={(r) => (edits[r.id] ? 'on' : '')} columns={[
        { key: 'packing_code', label: t('Box no.', 'เลขกล่อง', '包号'), render: (r) => <BoxCode r={r} /> },
        { key: 'ref', label: t('Order / tracking / ref', 'เลขออเดอร์ / แทรค / ref', '订单号 / 单号 / 参考号'), render: (r) => <b className="clip">{boxRef(r)}</b> },
        { key: 'customer_code', label: t('Customer', 'ลูกค้า', '客户'), render: (r) => <b>{r.customer_code}</b> },
        { key: 'weight', label: 'kg', render: cell('weight') },
        { key: 'cubic1', label: t('W cm', 'กว้าง', '宽'), render: cell('cubic1') },
        { key: 'cubic2', label: t('L cm', 'ยาว', '长'), render: cell('cubic2') },
        { key: 'cubic3', label: t('H cm', 'สูง', '高'), render: cell('cubic3') },
        { key: 'cbm', label: t('CBM', 'คิว', '立方'), align: 'right', render: (r) => cbmText(r) },
        { key: 'created_at', label: t('Received', 'รับเมื่อ', '收货'), render: (r) => r.created_at?.slice(0, 16) },
      ]} empty={t('All boxes have weight and size', 'ทุกกล่องชั่ง/วัดครบแล้ว', '全部已称重')} />
      <PackPrint packings={print} onClose={() => setPrint(null)} />
    </Page>
  );
}

function PackingEditModal({ id, onClose, onSaved }: { id: number; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const { data: p, reload, setData } = useApi<any>(`/packing/${id}`);
  const { run, busy } = useAction();
  const { ask } = useAsk();
  const [ns, setNs] = useState<any>({ style_id: null, quantity: 1 });
  if (!p) return null;
  const save = async () => { if (await run(() => api(`/packing/${id}`, { method: 'PUT', body: p }))) { onSaved(); onClose(); } };
  return (
    <Modal open wide title={<>{t('Edit packing', 'แก้ไข Packing', '修改')} {p.packing_code} · {p.customer_code}</>} onClose={onClose}
      footer={<><button onClick={onClose}>{t('Cancel', 'ยกเลิก', '取消')}</button><button className="primary" disabled={busy} onClick={save}>{t('Save', 'บันทึก', '保存')}</button></>}>
      <Grid cols={4}>
        <Field label="CTN"><input type="number" value={p.ctn ?? ''} onChange={(e) => setData({ ...p, ctn: e.target.value })} /></Field>
        <Field label="No."><input type="number" value={p.no ?? ''} onChange={(e) => setData({ ...p, no: e.target.value })} /></Field>
        <Field label={t('Tracking', 'เลขแทรค', '单号')}><input value={p.tracking_no ?? ''} onChange={(e) => setData({ ...p, tracking_no: e.target.value })} /></Field>
        <Field label={t('Transport', 'ส่งทาง รถ / เรือ', '运输方式')}><TransportPick value={p.transport} onChange={(v) => setData({ ...p, transport: v })} /></Field>
        {!(p.children?.length > 0) && <Field label={t('Other customers (tracking only)', 'ลูกค้ารอง (ไว้ติดตาม ไม่คิดเงิน)', '其他客户（仅跟踪）')}><OtherCustomersPick value={p.other_customer_ids} main={p.customer_id} onChange={(v) => setData({ ...p, other_customer_ids: v })} /></Field>}
        <Measure v={p} set={setData} />
        <Field label={t('Remark', 'หมายเหตุ', '备注')} wide><input value={p.remark ?? ''} onChange={(e) => setData({ ...p, remark: e.target.value })} /></Field>
      </Grid>
      {p.parent_code && <p className="muted">{t('This parcel is in sack', 'ชิ้นนี้อยู่ในกระสอบ', '这个包在合并包')} <b>{p.parent_code}</b> — {t('round and loading follow the sack', 'รอบขนส่งและการขึ้นตู้ตามกระสอบ', '发货单和装柜跟随合并包')}</p>}
      {p.children?.length > 0 && <>
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <h3>{t('Parcels in this sack', 'พัสดุในกระสอบนี้', '合并包里的包')} ({p.children.length})</h3>
          <button disabled={busy} onClick={async () => {
            if (!await ask(t('Split the sack? Every parcel comes out (keeps the round) and the empty sack is deleted.', 'แยกกระสอบ? ทุกชิ้นจะออกจากกระสอบ (ยังอยู่รอบขนส่งเดิม) และลบกระสอบเปล่า', '拆包？所有小包取出（保留发货单），删除空的合并包'), { danger: true })) return;
            if (await run(() => api(`/packing/${p.id}/split`, { body: {} }), t('Split', 'แยกกระสอบแล้ว', '已拆包'))) { onSaved(); onClose(); }
          }}><Ungroup size={16} aria-hidden /> {t('Split sack', 'แยกกระสอบ', '拆包')}</button>
        </div>
        <Table rows={p.children} columns={[
          { key: 'packing_code', label: t('Box no.', 'เลขกล่อง', '包号'), render: (r) => <b>{r.packing_code}</b> },
          { key: 'customer_code', label: t('Customer', 'ลูกค้า', '客户') },
          { key: 'ref', label: t('Order / tracking / ref', 'เลขออเดอร์ / แทรค / ref', '订单号 / 单号 / 参考号'), render: (r) => <span className="clip">{boxRef(r)}</span> },
          { key: 'weight', label: 'kg', align: 'right' },
          { key: 'x', label: '', render: (r) => <button className="link" disabled={busy} onClick={async () => {
            const res: any = await run(() => api(`/packing/${p.id}/split`, { body: { ids: [r.id] } }), t('Taken out', 'เอาออกจากกระสอบแล้ว', '已取出'));
            if (!res) return;
            onSaved();
            if (res.deleted) onClose(); else reload();
          }}>{t('Take out', 'เอาออก', '取出')}</button> },
        ]} />
      </>}
      <h3>{t('Items from orders', 'สินค้าจากออเดอร์', '订单产品')}</h3>
      <Table rows={p.items} columns={[
        { key: 'order_no', label: t('Order no.', 'เลขออเดอร์', '订单号'), render: (r) => orderLabel(r) },
        { key: 'product_id', label: t('Product', 'รหัสสินค้า', '款号') },
        { key: 'quantity', label: t('Qty', 'จำนวน', '数量'), width: 100, render: (r) => <input type="number" defaultValue={r.quantity} onBlur={async (e) => { if (Number(e.target.value) !== r.quantity && await run(() => api(`/packing-items/${r.id}`, { method: 'PUT', body: { quantity: e.target.value } }))) reload(); }} /> },
        { key: 'x', label: '', render: (r) => <button className="link danger" onClick={async () => { if (await ask(t('Delete this item?', 'ต้องการลบรายการนี้?', '你确定要删除吗?'), { danger: true }) && await run(() => api(`/packing-items/${r.id}`, { method: 'DELETE' }))) reload(); }}><X size={16} aria-hidden /><span className="sr-only">Remove</span></button> },
      ]} />
      <h3>{t('Categories (no bill)', 'ประเภทสินค้า', '产品分类')}</h3>
      <div className="row" style={{ marginBottom: 8 }}>
        <div style={{ minWidth: 240, flex: 1 }}><StylePick value={ns.style_id} onChange={(v) => setNs({ ...ns, style_id: v })} /></div>
        <input type="number" style={{ width: 90 }} value={ns.quantity} onChange={(e) => setNs({ ...ns, quantity: e.target.value })} />
        <button onClick={async () => { if (await run(() => api(`/packing/${id}/styles`, { body: ns }))) { setNs({ style_id: null, quantity: 1 }); reload(); } }}>+</button>
      </div>
      <Table rows={p.styles} columns={[
        { key: 's', label: t('Category', 'ประเภท', '分类'), render: (r) => pick({ th: r.style_th, zh: r.style_zh, en: r.style_en }, lang) },
        { key: 'quantity', label: t('Qty', 'จำนวน', '数量'), width: 100, render: (r) => <input type="number" defaultValue={r.quantity} onBlur={async (e) => { if (Number(e.target.value) !== r.quantity && await run(() => api(`/packing-styles/${r.id}`, { method: 'PUT', body: { style_id: r.style_id, quantity: e.target.value } }))) reload(); }} /> },
        { key: 'x', label: '', render: (r) => <button className="link danger" onClick={async () => { if (await run(() => api(`/packing-styles/${r.id}`, { method: 'DELETE' }))) reload(); }}><X size={16} aria-hidden /><span className="sr-only">Remove</span></button> },
      ]} />
    </Modal>
  );
}

type PackDialog = 'new' | 'nobill' | 'file';

/** Packing list (main packing screen): every box with filters, plus dialogs to pack, receive without bill and pack from file. */
export function PackingList() {
  const t = useT();
  const { lang } = useLang();
  const transportText = useTransportText();
  const can = useCan();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState<any>({ sent: '0', unmeasured: '', customer_id: sp.get('customer') ? Number(sp.get('customer')) : null });
  // no customer and no search text: one line per customer; click a customer to see their boxes
  const grouped = !q.customer_id && !String(q.ref || '').trim();
  const [cust, setCust] = useState<{ id: number; code: string } | null>(null); // customer opened in the dialog
  // cust.id 0 = the "combined sacks" line of the overview
  const { data, reload: reloadBoxes } = useApi<any[]>(grouped && !cust ? null : '/packing', cust ? (cust.id ? { ...q, customer_id: cust.id } : { ...q, sacks: '1' }) : q);
  const groups = useApi<any[]>(grouped ? '/packing/by-customer' : null, q);
  const reload = () => { if (grouped) groups.reload(); if (!grouped || cust) reloadBoxes(); };
  const [edit, setEdit] = useState<number | null>(null);
  const [sel, setSel] = useState<Set<any>>(new Set());
  const [print, setPrint] = useState<{ packings: any[]; start: 'labels' | 'receipt' } | null>(null);
  const [printSum, setPrintSum] = useState(false); // print the per-customer summary with the current filters
  const { lookups } = useApp();
  const { run } = useAction();
  const { ask } = useAsk();
  const dialog = sp.get('open') as PackDialog | null;
  const openDialog = (d: PackDialog | null) => setSp((p) => { const n = new URLSearchParams(p); if (d) n.set('open', d); else { n.delete('open'); n.delete('order'); } return n; }, { replace: !d });
  const closeDialog = () => openDialog(null);
  const canNew = can.menu('packing.new'), canNobill = can.menu('packing.nobill'), canFile = can.menu('packing.bulk'), canEdit = can.menu('packing.search');
  const toast = useToast();
  const printSel = async (start: 'labels' | 'receipt') => {
    const packings = await Promise.all([...sel].map((id) => api(`/packing/${id}`)));
    if (start === 'receipt' && mixedRefs(packings)) {
      toast(t('Selected boxes have different ref numbers: one goods receipt per ref.', 'กล่องที่เลือกมีเลข ref ต่างกัน ออกใบรับของรวมกันไม่ได้', '所选包裹的 ref 号不同，不能开同一张收货单'), 'err');
      return;
    }
    setPrint({ packings, start });
  };
  const set = (k: string, v: any) => { setQ({ ...q, [k]: v }); setSel(new Set()); };
  const boxesView = <>
      <div className="row" style={{ margin: '0 0 10px', alignItems: 'center' }}>
        {!grouped && q.customer_id && <button onClick={() => set('customer_id', null)}><ArrowLeft size={16} aria-hidden /> {t('All customers', 'ทุกลูกค้า', '所有客户')}</button>}
        <span className="muted">{data ? `${data.length} ${t('boxes', 'กล่อง', '包')}` : ''}{sel.size ? ` · ${t('selected', 'เลือก', '已选')} ${sel.size}` : ''}</span>
        <span style={{ flex: 1 }} />
        <button disabled={!sel.size} onClick={() => printSel('labels')}><Printer size={16} aria-hidden /> {t('Print labels', 'ปริ้นป้าย', '打印标签')} ({sel.size})</button>
        <button disabled={!sel.size} onClick={() => printSel('receipt')}><ReceiptText size={16} aria-hidden /> {t('Goods receipt', 'ใบรับของ', '收货单')} ({sel.size})</button>
      </div>
      <Table rows={data} onRow={canEdit ? (r) => setEdit(r.id) : undefined} selectable={() => true} selected={sel} onSelect={setSel} columns={[
        { key: 'packing_code', label: t('Box no.', 'เลขกล่อง', '包号'), render: (r) => <BoxCode r={r} /> },
        { key: 'ref', label: t('Order / tracking / ref', 'เลขออเดอร์ / แทรค / ref', '订单号 / 单号 / 参考号'), render: (r) => <span className="clip">{boxRef(r)}</span> },
        { key: 'customer_code', label: t('Customer', 'ลูกค้า', '客户'), render: (r) => <>
          {r.child_count > 0 ? <b>{r.customer_code}</b> : cust?.id && r.customer_id !== cust.id ? <Badge>{t('secondary', 'ลูกค้ารอง', '次要')} · {t('main', 'หลัก', '主')} {r.customer_code}</Badge> : <b>{r.customer_code}</b>}
          {r.other_customers && !(r.child_count > 0) && <div className="muted" style={{ fontSize: 12 }}>+ {r.other_customers}</div>}
        </> },
        { key: 'contents', label: t('Contents', 'สินค้า', '产品'), render: (r) => <span className="clip">{contentsText(r, lang)}</span> },
        { key: 'transport', label: t('Transport', 'รถ/เรือ', '运输'), render: (r) => transportText(r.transport) },
        { key: 'ctn', label: 'CTN', render: (r) => r.ctn ? `${r.ctn}/${r.no ?? ''}` : '' },
        { key: 'weight', label: 'kg', align: 'right', sum: true, render: (r) => Number(r.weight) ? money(r.weight) : <Badge tone="warn">{t('not weighed', 'ยังไม่ชั่ง', '未称')}</Badge> },
        { key: 'dims', label: 'cm', render: (r) => `${r.cubic1}×${r.cubic2}×${r.cubic3}` },
        { key: 'cbm', label: t('CBM', 'คิว', '立方'), align: 'right', sum: true, digits: 4, render: (r) => cbmText(r) },
        { key: 'created_at', label: t('Packed', 'แพคเมื่อ', '打包'), render: (r) => r.created_at?.slice(0, 16) },
        { key: 'st', label: t('Status', 'สถานะ', '状态'), render: (r) => r.off_china_date ? <Badge tone="good">{t('On container', 'ขึ้นตู้แล้ว', '已发')} {r.off_china_date}</Badge> : <Badge>{t('Not shipped', 'ยังไม่ส่ง', '未发货')}</Badge> },
        { key: 'x', label: '', render: (r) => <span onClick={(e) => e.stopPropagation()} className="row">
          <button className="link" onClick={async () => setPrint({ packings: [await api(`/packing/${r.id}`)], start: 'labels' })}><Printer size={16} aria-hidden /><span className="sr-only">Print</span></button>
          {canEdit && !r.off_china_date && <button className="link danger" onClick={async () => { if (await ask(t('Delete this box?', 'ต้องการลบกล่องนี้?', '你确定要删除吗?'), { danger: true }) && await run(() => api(`/packing/${r.id}`, { method: 'DELETE' }))) reload(); }}>{t('Delete', 'ลบ', '删除')}</button>}
        </span> },
      ]} empty={t('No boxes', 'ไม่มีรายการ', '没有')} />
  </>;
  return (
    <Page title={t('Packing list', 'แพคของ / PackingList', '打包 / PackingList')}
      actions={<>
        {canFile && <button onClick={() => openDialog('file')}><FileSpreadsheet size={16} aria-hidden /> {t('Pack from file', 'แพคจากไฟล์', '从文件打包')}</button>}
        {canNobill && <button onClick={() => openDialog('nobill')}><PackageOpen size={16} aria-hidden /> {t('Receive without bill', 'รับของไม่มีบิล', '没有订单收货')}</button>}
        {canNew && <button className="primary" onClick={() => openDialog('new')}><PackagePlus size={16} aria-hidden /> {t('Pack & weigh', 'แพคของ + ชั่งน้ำหนัก', '打包+称重')}</button>}
      </>}>
      <Card>
        <Grid cols={4}>
          <Field label={t('Customer code', 'รหัสลูกค้า', '客户')}><CustomerPick value={q.customer_id} onChange={(v) => set('customer_id', v)} /></Field>
          <Field label={t('Shipment round', 'รอบขนส่ง', '发货单')}><ShipmentPick value={q.shipment_id} onChange={(v) => set('shipment_id', v)} placeholder={t('All rounds', '--ทุกรอบขนส่ง--', '所有的发货单')} /></Field>
          <Field label={t('Order / tracking / box no. / ref', 'เลขออเดอร์ / แทรค / เลขกล่อง / ref', '订单号 / 单号 / 包号 / 参考号')}><input value={q.ref || ''} onChange={(e) => set('ref', e.target.value)} /></Field>
          <Field label={t('Transport', 'ส่งทาง รถ / เรือ', '运输方式')}><TransportPick all value={q.transport} onChange={(v) => set('transport', v)} /></Field>
          <Field label={t('Status', 'สถานะ', '状态')}>
            <select value={q.sent} onChange={(e) => set('sent', e.target.value)}>
              <option value="0">{t('Not loaded yet', 'ยังไม่ขึ้นตู้', '未发货')}</option><option value="1">{t('On container', 'ขึ้นตู้แล้ว', '已发')}</option>
              <option value="">{t('All', 'ทั้งหมด', '全部')}</option>
            </select>
          </Field>
          <Field label={t('Weight / size', 'น้ำหนัก / ขนาด', '重量尺寸')}>
            <select value={q.unmeasured} onChange={(e) => set('unmeasured', e.target.value)}>
              <option value="">{t('All', 'ทั้งหมด', '全部')}</option><option value="1">{t('Not weighed yet', 'ยังไม่ชั่ง/วัด', '未称重')}</option>
            </select>
          </Field>
        </Grid>
      </Card>
      {grouped ? <>
        <div className="row" style={{ margin: '0 0 10px', alignItems: 'center' }}>
          <span className="muted">{groups.data ? `${groups.data.length} ${t('customers', 'ลูกค้า', '客户')} · ${groups.data.reduce((n, g) => n + g.boxes, 0)} ${t('boxes', 'กล่อง', '包')}` : ''}</span>
          <span style={{ flex: 1 }} />
          <button disabled={!groups.data?.length} onClick={() => setPrintSum(true)}><Printer size={16} aria-hidden /> {t('Print summary', 'ปริ้นสรุป', '打印汇总')}</button>
        </div>
        <Table rows={groups.data} onRow={(g) => { setSel(new Set()); setCust({ id: g.customer_id, code: g.customer_code }); }} columns={[
          { key: 'customer_code', label: t('Customer', 'ลูกค้า', '客户'), render: (g) => g.sacks ? <Badge tone="info">{g.customer_code}</Badge> : <b>{g.customer_code}</b> },
          { key: 'boxes', label: t('Boxes', 'จำนวนกล่อง', '包数'), align: 'right', sum: true, digits: 0 },
          { key: 'not_sent', label: t('Not loaded', 'ยังไม่ขึ้นตู้', '未发货'), align: 'right', sum: true, digits: 0 },
          { key: 'unweighed', label: t('Not weighed', 'ยังไม่ชั่ง', '未称'), align: 'right', sum: true, digits: 0, render: (g) => g.unweighed ? <Badge tone="warn">{g.unweighed}</Badge> : 0 },
          { key: 'weight', label: 'kg', align: 'right', sum: true, render: (g) => money(g.weight || 0) },
          { key: 'cbm', label: t('CBM', 'คิว', '立方'), align: 'right', sum: true, digits: 4, render: (g) => Number(g.cbm || 0).toFixed(4) },
          { key: 'kg_cbm', label: t('kg/CBM', 'กก./คิว', '公斤/立方'), align: 'right', render: (g) => kgPerCbm(g.weight, g.cbm),
            total: (rows) => kgPerCbm(rows.reduce((n, g) => n + Number(g.weight || 0), 0), rows.reduce((n, g) => n + Number(g.cbm || 0), 0)) },
          { key: 'order_nos', label: t('Order no.', 'เลขออเดอร์', '订单号'), render: (g) => <span className="clip">{g.order_nos || ''}</span> },
          { key: 'last_packed', label: t('Last packed', 'แพคล่าสุด', '最近打包'), render: (g) => g.last_packed?.slice(0, 16) },
        ]} empty={t('No boxes', 'ไม่มีรายการ', '没有')} />
        <Modal open={!!cust && !edit && !print} xl title={<>{cust?.code} · {t('Boxes', 'รายการกล่อง', '包裹')}</>} onClose={() => { setCust(null); setSel(new Set()); }}
          footer={<button onClick={() => { setCust(null); setSel(new Set()); }}>{t('Close', 'ปิด', '关闭')}</button>}>
          {boxesView}
        </Modal>
      </> : boxesView}
      {edit && <PackingEditModal id={edit} onClose={() => setEdit(null)} onSaved={reload} />}
      <PrintModal open={printSum && !!groups.data} onClose={() => setPrintSum(false)} title={t('Packing summary', 'สรุปแพคของ', '打包汇总')}>
        {groups.data && <PackingSummaryDoc rows={groups.data} filters={[
          q.shipment_id && `${t('Round', 'รอบขนส่ง', '发货单')}: ${(() => { const s = lookups.shipments.find((x: any) => x.id === q.shipment_id); return s ? `${s.code} · ${s.date}` : q.shipment_id; })()}`,
          q.transport && `${t('Transport', 'รถ/เรือ', '运输')}: ${transportText(q.transport)}`,
          `${t('Status', 'สถานะ', '状态')}: ${q.sent === '0' ? t('Not loaded yet', 'ยังไม่ขึ้นตู้', '未发货') : q.sent === '1' ? t('On container', 'ขึ้นตู้แล้ว', '已发') : t('All', 'ทั้งหมด', '全部')}`,
          q.unmeasured === '1' && `${t('Weight / size', 'น้ำหนัก / ขนาด', '重量尺寸')}: ${t('Not weighed yet', 'ยังไม่ชั่ง/วัด', '未称重')}`,
        ].filter(Boolean) as string[]} />}
      </PrintModal>
      <PackPrint packings={print?.packings || null} start={print?.start} onClose={() => setPrint(null)} />
      {(dialog === 'new' && canNew) && <PackNewModal mode="order" order={sp.get('order') || ''} onClose={closeDialog} onSaved={reload} />}
      {(dialog === 'nobill' && canNobill) && <PackNewModal mode="nobill" onClose={closeDialog} onSaved={reload} />}
      {(dialog === 'file' && canFile) && <PackingImportModal onClose={closeDialog} onSaved={reload} />}
    </Page>
  );
}

/** Printable per-customer packing summary (what the overview table shows), headed by the filters it was made with. */
function PackingSummaryDoc({ rows, filters }: { rows: any[]; filters: string[] }) {
  const t = useT();
  const sum = (k: string) => rows.reduce((n, g) => n + Number(g[k] || 0), 0);
  const now = new Date();
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  return (
    <div className="doc">
      <h2>{t('Packing summary', 'สรุปแพคของ', '打包汇总')}</h2>
      <p>{filters.join(' · ')}</p>
      <p className="muted">{t('Printed', 'พิมพ์เมื่อ', '打印时间')}: {stamp} · {rows.length} {t('customers', 'ลูกค้า', '客户')} · {sum('boxes')} {t('boxes', 'กล่อง', '包')}</p>
      <table>
        <thead><tr>
          <th>#</th><th>{t('Customer', 'ลูกค้า', '客户')}</th><th style={{ textAlign: 'right' }}>{t('Boxes', 'จำนวนกล่อง', '包数')}</th>
          <th style={{ textAlign: 'right' }}>{t('Not loaded', 'ยังไม่ขึ้นตู้', '未发货')}</th><th style={{ textAlign: 'right' }}>{t('Not weighed', 'ยังไม่ชั่ง', '未称')}</th>
          <th style={{ textAlign: 'right' }}>kg</th><th style={{ textAlign: 'right' }}>{t('CBM', 'คิว', '立方')}</th><th style={{ textAlign: 'right' }}>{t('kg/CBM', 'กก./คิว', '公斤/立方')}</th>
          <th>{t('Order no.', 'เลขออเดอร์', '订单号')}</th>
        </tr></thead>
        <tbody>{rows.map((g, i) => (
          <tr key={g.customer_id}>
            <td>{i + 1}</td><td><b>{g.customer_code}</b></td><td style={{ textAlign: 'right' }}>{g.boxes}</td>
            <td style={{ textAlign: 'right' }}>{g.not_sent}</td><td style={{ textAlign: 'right' }}>{g.unweighed}</td>
            <td style={{ textAlign: 'right' }}>{money(g.weight || 0)}</td><td style={{ textAlign: 'right' }}>{Number(g.cbm || 0).toFixed(4)}</td>
            <td style={{ textAlign: 'right' }}>{kgPerCbm(g.weight, g.cbm)}</td><td>{g.order_nos || ''}</td>
          </tr>
        ))}</tbody>
        <tfoot><tr>
          <td /><td><b>{t('Total', 'รวม', '合计')}</b></td><td style={{ textAlign: 'right' }}><b>{sum('boxes')}</b></td>
          <td style={{ textAlign: 'right' }}><b>{sum('not_sent')}</b></td><td style={{ textAlign: 'right' }}><b>{sum('unweighed')}</b></td>
          <td style={{ textAlign: 'right' }}><b>{money(sum('weight'))}</b></td><td style={{ textAlign: 'right' }}><b>{sum('cbm').toFixed(4)}</b></td>
          <td style={{ textAlign: 'right' }}><b>{kgPerCbm(sum('weight'), sum('cbm'))}</b></td><td />
        </tr></tfoot>
      </table>
    </div>
  );
}

/** Old addresses (/packing/new, /packing/nobill, /packing/import) open the matching dialog on the packing list. */
export function PackingRedirect({ open }: { open: PackDialog }) {
  const [sp] = useSearchParams();
  const n = new URLSearchParams(sp);
  n.set('open', open);
  return <Navigate to={`/packing?${n}`} replace />;
}

/** BuckPackingcs — paste rows from a forwarder's file and create / update boxes in bulk. */
function PackingImportModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const toast = useToast();
  const [text, setText] = useState('');
  const [style, setStyle] = useState<any>(null);
  const [transport, setTransport] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const { run, busy } = useAction();
  const preview = async () => { const r: any = await run(() => api('/packing/import', { body: { text } }), false); if (r) setRows(r.rows); };
  const commit = async () => {
    const r: any = await run(() => api('/packing/import', { body: { text, commit: true, style_id: style, transport } }));
    if (r) { setRows(null); setText(''); toast(`${r.created.length} ${t('boxes saved', 'กระสอบบันทึกแล้ว', '包已保存')}`); onSaved(); onClose(); }
  };
  return (
    <Modal open wide onClose={onClose} title={t('Pack from file', 'แพคจากไฟล์', '从文件打包')}
      footer={<>
        <button onClick={onClose}>{t('Cancel', 'ยกเลิก', '取消')}</button>
        <button onClick={preview} disabled={!text.trim() || busy}>{t('Preview', 'ตรวจข้อมูลก่อนบันทึก', '预览')}</button>
        <button className="primary" onClick={commit} disabled={!rows || busy}>{t('Save boxes', 'บันทึก', '保存')}</button>
      </>}>
      <p className="muted" style={{ marginTop: 0 }}>{t('Paste rows or load a .txt/.csv file. Two formats are understood:', 'วางข้อมูลหรือเลือกไฟล์ รองรับ 2 แบบ', '粘贴或选择文件，支持两种格式')}</p>
      <pre className="muted" style={{ whiteSpace: 'pre-wrap' }}>{'1) rowid|ctn|no|PK0001|custId|CODE|weight|width|length|height|CHtracking   (old JJCargo ShipmentN.txt)\n2) CODE,weight,width,length,height,tracking,remark   (CSV or tab separated)'}</pre>
      <Grid cols={3}>
        <Field label={t('Category for new boxes', 'ประเภทสินค้าสำหรับกระสอบใหม่', '新包的产品分类')}><StylePick value={style} onChange={setStyle} /></Field>
        <Field label={t('Transport', 'ส่งทาง รถ / เรือ', '运输方式')}><TransportPick value={transport} onChange={setTransport} /></Field>
        <Field label={t('File', 'ไฟล์', '文件')}><input type="file" accept=".txt,.csv,.tsv" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { setText(await f.text()); setRows(null); } }} /></Field>
        <Field label={t('Rows', 'ข้อมูล', '数据')} wide><textarea rows={8} value={text} onChange={(e) => { setText(e.target.value); setRows(null); }} /></Field>
      </Grid>
      {rows && (
        <div style={{ marginTop: 16 }}>
          <Table rowKey="_i" maxHeight={320} rows={rows.map((r, i) => ({ ...r, _i: i }))} columns={[
            { key: 'packing_code', label: t('Box', 'เลขกระสอบ', '包号'), render: (r) => r.packing_code || <i className="muted">{t('new', 'ใหม่', '新')}</i> },
            { key: 'customer_code', label: t('Customer', 'ลูกค้า', '客户') },
            { key: 'weight', label: 'kg', money: true, sum: true },
            { key: 'dims', label: 'cm', render: (r) => `${r.cubic1}×${r.cubic2}×${r.cubic3}` },
            { key: 'tracking_no', label: t('Tracking', 'เลขแทรค', '单号') },
            { key: 'status', label: t('Result', 'ผล', '结果'), render: (r) => <Badge tone={r.status === 'new' ? 'good' : r.status === 'update' ? 'info' : 'bad'}>{r.status}</Badge> },
          ]} />
        </div>
      )}
    </Modal>
  );
}
