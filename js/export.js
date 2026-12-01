// Excel (.xlsx via SheetJS) and PDF (via jsPDF + AutoTable) exports.
// Libraries load from cdnjs only when the first export is asked for.

import { num, money, today, niceDate, daysAgo } from './util.js';
import { S, caps, saleTotal, salePaid, saleDebt, itemsText, soldOf, stockLeft, clientSales } from './store.js';
import { placeName, regionName, townName } from './geo.js';
import { toast } from './ui.js';

// Bundled in vendor/ at pinned versions and checked with Subresource Integrity, so nothing loads
// from other sites. (The cdnjs copy is a fallback only for hosts that don't ship vendor/; the
// GitHub Pages security policy blocks it anyway.)
const CDN = 'https://cdnjs.cloudflare.com/ajax/libs/';
const LIBS = {
  xlsx: [['vendor/xlsx.full.min.js', 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw', CDN + 'xlsx/0.18.5/xlsx.full.min.js']],
  pdf: [['vendor/jspdf.umd.min.js', 'sha384-JcnsjUPPylna1s1fvi1u12X5qjY5OL56iySh75FdtrwhO/SWXgMjoVqcKyIIWOLk', CDN + 'jspdf/2.5.1/jspdf.umd.min.js'],
    ['vendor/jspdf.plugin.autotable.min.js', 'sha384-fCAW/rDWORTbQXSiB7mOg0QtQ5c+r0f544y6XoKjuVva0nMBlCpNUjiFeG5iMdS3', CDN + 'jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js']],
};
const loaded = {};
const tag = (src, sri) => new Promise((res, rej) => {
  const s = document.createElement('script'); s.src = src; if (sri) { s.integrity = sri; s.crossOrigin = 'anonymous'; }
  s.onload = res; s.onerror = () => { s.remove(); rej(new Error('library')); };
  document.head.append(s);
});
const script = ([src, sri, cdn]) => loaded[src] || (loaded[src] = tag(src, sri).catch(() => tag(cdn)).catch(e => { delete loaded[src]; throw e; }));
async function need(k) { for (const s of LIBS[k]) await script(s); }

async function deliver(filename, data) {
  if (caps.downloads) {
    try { await caps.downloads.save({ filename, data }); toast('Saved ' + filename, 'good'); }
    catch (e) { if (e && e.code !== 'declined') toast(e && e.code === 'rate_limited' ? 'Wait a moment, then try again' : 'Could not save the file', 'bad'); }
    return;
  }
  const u = URL.createObjectURL(new Blob([data])), a = document.createElement('a');
  a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
  toast('Saved ' + filename, 'good');
}
const fname = (t, ext) => 'Cravattino ' + t.replace(/[^\w\- ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) + ' ' + today() + '.' + ext;

async function workbook(sheets) {
  await need('xlsx');
  const X = window.XLSX, wb = X.utils.book_new();
  for (const [name, rows] of sheets) {
    const data = rows.length ? rows : [{ Info: 'No data for this selection' }];
    const ws = X.utils.json_to_sheet(data), keys = Object.keys(data[0]);
    ws['!cols'] = keys.map(k => ({ wch: Math.min(50, Math.max(k.length, ...data.map(r => String(r[k] ?? '').length)) + 2) }));
    ws['!autofilter'] = { ref: ws['!ref'] };
    X.utils.book_append_sheet(wb, ws, name);
  }
  return new Uint8Array(X.write(wb, { bookType: 'xlsx', type: 'array' }));
}

let logo = null;
async function pdf(title, sub, head, body, foot) {
  await need('pdf');
  const doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFillColor(10, 11, 16); doc.rect(0, 0, 297, 26, 'F');
  try {
    if (!logo) { const b = await (await fetch('assets/logo.png')).blob(); logo = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }); }
    doc.addImage(logo, 'PNG', 12, 6, 58, 13.8);
  } catch (_) { doc.setTextColor(255); doc.setFontSize(20); doc.text('Cravattino', 12, 17); }
  doc.setTextColor(200); doc.setFontSize(9); doc.text('Generated ' + niceDate(today()), 285, 16, { align: 'right' });
  doc.setTextColor(20); doc.setFontSize(15); doc.text(title, 12, 36);
  doc.setFontSize(10); doc.setTextColor(100); doc.text(sub, 12, 42); doc.setTextColor(0);
  doc.autoTable({ startY: 47, head: [head], body, foot: foot ? [foot] : undefined, styles: { fontSize: 9, cellPadding: 2.2 }, headStyles: { fillColor: [18, 20, 28] }, footStyles: { fillColor: [232, 234, 240], textColor: 20, fontStyle: 'bold' }, alternateRowStyles: { fillColor: [246, 247, 250] }, margin: { left: 12, right: 12 } });
  return doc.output('arraybuffer');
}
async function run(kind, job) {
  toast(`Preparing ${kind === 'xlsx' ? 'Excel' : 'PDF'}…`);
  try { await job(); } catch (e) { console.error(e); toast('Export failed — please try again', 'bad'); }
}

export function exportSales(list, title, kind) {
  return run(kind, async () => {
    const tot = list.reduce((a, s) => a + saleTotal(s), 0), paid = list.reduce((a, s) => a + salePaid(s), 0);
    if (kind === 'xlsx') {
      const sales = list.map(s => ({ Date: s.date, Client: s.clientName || '', District: regionName(s.region), Town: townName(s.town), Channel: s.channel === 'online' ? 'Online' : 'Door to door', Products: itemsText(s), 'Total ($)': +saleTotal(s).toFixed(2), 'Paid ($)': +salePaid(s).toFixed(2), 'Debt ($)': +saleDebt(s).toFixed(2), Delivery: s.delivery ? (s.delivery.needed && s.delivery.status !== 'delivered' ? 'To deliver' : 'Done') : '', Note: s.note || '' }));
      const items = []; for (const s of list) for (const i of s.items || []) items.push({ Date: s.date, Client: s.clientName || '', District: regionName(s.region), Town: townName(s.town), Product: i.name, Qty: num(i.qty), Unit: i.unit || 'pcs', 'Price each ($)': num(i.price), 'Line total ($)': +(num(i.qty) * num(i.price)).toFixed(2) });
      const summary = [{ Report: title, 'Generated on': today(), Sales: list.length, 'Total ($)': +tot.toFixed(2), 'Collected ($)': +paid.toFixed(2), 'Debt ($)': +(tot - paid).toFixed(2) }];
      await deliver(fname(title, 'xlsx'), await workbook([['Summary', summary], ['Sales', sales], ['Items', items]]));
    } else {
      await deliver(fname(title, 'pdf'), await pdf(title, `${list.length} sales · Total ${money(tot)} · Collected ${money(paid)} · Debt ${money(tot - paid)}`,
        ['Date', 'Client', 'Place', 'Products', 'Total', 'Paid', 'Debt'],
        list.map(s => [niceDate(s.date), s.clientName || '', placeName(s.region, s.town), itemsText(s), money(saleTotal(s)), money(salePaid(s)), money(saleDebt(s))]),
        ['', '', '', 'Total', money(tot), money(paid), money(tot - paid)]));
    }
  });
}

export function exportStock(rows, title, kind) {
  return run(kind, async () => {
    if (kind === 'xlsx') {
      await deliver(fname(title, 'xlsx'), await workbook([['Stock', rows.map(st => ({ Product: st.name, Detail: st.variant || '', 'Bought on': st.bought || '', 'Days in stock': daysAgo(st.bought), Unit: st.unit || 'pcs', Bought: num(st.qty), Sold: soldOf(st.id), Left: stockLeft(st), 'Cost each ($)': num(st.cost), 'Price each ($)': num(st.price), 'Value left at cost ($)': +(Math.max(0, stockLeft(st)) * num(st.cost)).toFixed(2), 'Value left at price ($)': +(Math.max(0, stockLeft(st)) * num(st.price)).toFixed(2), Supplier: st.supplier || '', Note: st.note || '' }))]]));
    } else {
      const cv = rows.reduce((a, st) => a + Math.max(0, stockLeft(st)) * num(st.cost), 0);
      await deliver(fname(title, 'pdf'), await pdf(title, `${rows.length} products · value left at cost ${money(cv)}`,
        ['Product', 'Bought on', 'Bought', 'Sold', 'Left', 'Cost', 'Price', 'Supplier'],
        rows.map(st => [st.name + (st.variant ? ' — ' + st.variant : ''), niceDate(st.bought), `${num(st.qty)} ${st.unit || 'pcs'}`, soldOf(st.id), stockLeft(st), money(st.cost), money(st.price), st.supplier || ''])));
    }
  });
}

export function exportClients(kind = 'xlsx') {
  return run(kind, async () => {
    const rows = S.clients.slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => { const ss = clientSales(c.id); return { Name: c.name, Contact: c.contact || '', Phone: c.phone || '', District: regionName(c.region), Town: townName(c.town), Address: c.address || '', Sales: ss.length, 'Bought ($)': +ss.reduce((a, s) => a + saleTotal(s), 0).toFixed(2), 'Owes ($)': +ss.reduce((a, s) => a + saleDebt(s), 0).toFixed(2), Latitude: c.lat ?? '', Longitude: c.lng ?? '', Notes: c.notes || '' }; });
    if (kind === 'xlsx') await deliver(fname('clients', 'xlsx'), await workbook([['Clients', rows]]));
    else await deliver(fname('clients', 'pdf'), await pdf('Clients', `${rows.length} clients`, ['Name', 'Phone', 'Place', 'Sales', 'Bought', 'Owes'], rows.map(r => [r.Name, r.Phone, r.Town ? r.Town + ', ' + r.District : r.District, r.Sales, money(r['Bought ($)']), money(r['Owes ($)'])])));
  });
}
