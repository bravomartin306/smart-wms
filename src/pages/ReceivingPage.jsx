import React, { useEffect, useState, useCallback } from 'react';
import {
  Plus, PackageCheck, CheckCircle2, XCircle, Printer, ScanBarcode, FileText, Trash2, Download,
} from 'lucide-react';
import { api, formatMoney, formatDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportToExcel } from '../utils/exportUtils';
import Modal from '../components/Modal';
import ScannerModal from '../components/ScannerModal';

export default function ReceivingPage() {
  const { selectedWarehouseId, warehouses, hasPerm, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [grns, setGrns] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [products, setProducts] = useState([]);
  const [pos, setPos] = useState([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [printGrn, setPrintGrn] = useState(null);

  const [form, setForm] = useState({
    po_id: '', po_number: '', supplier_id: '', warehouse_id: '', delivery_note_ref: '', notes: '', auto_approve: false,
  });
  const [items, setItems] = useState([]);
  const [docFile, setDocFile] = useState(null);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedWarehouseId ? `?warehouse_id=${selectedWarehouseId}` : '';
      const [g, s, p, po] = await Promise.all([
        api.get(`/api/receiving${qs}`),
        api.get('/api/suppliers'),
        api.get('/api/products'),
        api.get('/api/purchase-orders').catch(() => []),
      ]);
      setGrns(g);
      setSuppliers(s);
      setProducts(p);
      setPos(po);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedWarehouseId, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const openCreate = () => {
    setForm({
      po_id: '', po_number: '',
      supplier_id: suppliers[0]?.id ? String(suppliers[0].id) : '',
      warehouse_id: selectedWarehouseId || (warehouses[0]?.id ? String(warehouses[0].id) : ''),
      delivery_note_ref: '', notes: '',
      auto_approve: hasPerm('receiving:approve'),
    });
    setItems(products[0] ? [{
      product_id: String(products[0].id), ordered_qty: 10, received_qty: 10, damaged_qty: 0, rejected_qty: 0,
      unit_price: products[0].purchase_price, remarks: '',
    }] : []);
    setDocFile(null);
    setCreateOpen(true);
  };

  const applyPO = (poId) => {
    if (!poId) {
      setForm({ ...form, po_id: '', po_number: '' });
      return;
    }
    const found = pos.find((p) => String(p.id) === String(poId));
    if (found) {
      setForm({
        ...form,
        po_id: String(found.id),
        po_number: found.po_number,
        supplier_id: String(found.supplier_id),
        warehouse_id: String(found.warehouse_id),
      });
      setItems(found.items.map((i) => ({
        product_id: String(i.product_id),
        ordered_qty: Math.max(0, i.ordered_qty - i.received_qty),
        received_qty: Math.max(0, i.ordered_qty - i.received_qty),
        damaged_qty: 0, rejected_qty: 0, unit_price: i.unit_price, remarks: '',
      })));
    }
  };

  const addScannedProduct = (prod) => {
    setScanOpen(false);
    setItems((prev) => {
      const idx = prev.findIndex((i) => String(i.product_id) === String(prod.id));
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], received_qty: Number(copy[idx].received_qty) + 1 };
        return copy;
      }
      return [...prev, {
        product_id: String(prod.id), ordered_qty: 1, received_qty: 1, damaged_qty: 0, rejected_qty: 0,
        unit_price: prod.purchase_price, remarks: 'Scanned on receiving',
      }];
    });
    toast.success(`Added ${prod.name} to GRN`);
  };

  const updateLine = (idx, field, val) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, [field]: val } : it)));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (items.length === 0) return toast.error('Add at least one product line.');
    setSaving(true);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, String(v)));
      fd.append('items', JSON.stringify(items.map((it) => ({
        ...it,
        ordered_qty: Number(it.ordered_qty || 0),
        received_qty: Number(it.received_qty || 0),
        damaged_qty: Number(it.damaged_qty || 0),
        rejected_qty: Number(it.rejected_qty || 0),
        missing_qty: Math.max(0, Number(it.ordered_qty || 0) - Number(it.received_qty || 0)),
        accepted_qty: Math.max(0, Number(it.received_qty || 0) - Number(it.damaged_qty || 0) - Number(it.rejected_qty || 0)),
      }))));
      if (docFile) fd.append('document', docFile);

      const res = await api.post('/api/receiving', fd);
      toast.success(`GRN ${res.grn_number} created (${res.status}).`);
      setCreateOpen(false);
      loadData();
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (g) => {
    if (!window.confirm(`Approve ${g.grn_number} and add ${g.totalAccepted} accepted units to inventory?`)) return;
    try {
      await api.post(`/api/receiving/${g.id}/approve`);
      toast.success(`${g.grn_number} approved! Inventory updated automatically.`);
      loadData();
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleReject = async (g) => {
    const reason = window.prompt(`Reason for rejecting ${g.grn_number}:`, 'Quality inspection failed');
    if (!reason) return;
    try {
      await api.post(`/api/receiving/${g.id}/reject`, { reason });
      toast.warning(`${g.grn_number} marked as rejected.`);
      loadData();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const statusBadge = (s) => {
    if (s === 'Approved') return 'badge-success';
    if (s === 'Rejected') return 'badge-danger';
    return 'badge-warning';
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Goods Receiving Management (GRN)</h1>
          <p>Record incoming supplier deliveries, compare against POs, log damaged items, and approve stock receipts.</p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => exportToExcel('smartwms-grn-history', 'GRNs', [
              { key: 'grn_number', label: 'GRN #' },
              { key: 'po_number', label: 'PO #' },
              { key: 'supplier_name', label: 'Supplier' },
              { key: 'warehouse_name', label: 'Warehouse' },
              { key: 'totalOrdered', label: 'Ordered' },
              { key: 'totalReceived', label: 'Received' },
              { key: 'totalAccepted', label: 'Accepted' },
              { key: 'totalDamaged', label: 'Damaged' },
              { key: 'totalValue', label: 'Value ($)' },
              { key: 'status', label: 'Status' },
            ], grns)}
          >
            <Download size={15} /> Export Excel
          </button>
          {hasPerm('receiving:write') && (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> Record Incoming GRN
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <div className="table-wrap">
          {loading ? (
            <div className="empty-state"><div className="spinner" /></div>
          ) : grns.length === 0 ? (
            <div className="empty-state"><PackageCheck size={34} /><p>No goods received notes found.</p></div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>GRN #</th>
                  <th>Date</th>
                  <th>PO #</th>
                  <th>Supplier</th>
                  <th>Warehouse</th>
                  <th>Ord / Rec / Acc</th>
                  <th>Damaged</th>
                  <th>Value</th>
                  <th>Doc</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {grns.map((g) => (
                  <tr key={g.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{g.grn_number}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{formatDateTime(g.received_date)}</td>
                    <td className="mono" style={{ fontSize: 12 }}>{g.po_number || '—'}</td>
                    <td><strong>{g.supplier_name}</strong></td>
                    <td>{g.warehouse_name}</td>
                    <td className="tabular">
                      {g.totalOrdered} / {g.totalReceived} / <strong style={{ color: 'var(--success)' }}>{g.totalAccepted}</strong>
                    </td>
                    <td className="tabular" style={{ color: g.totalDamaged > 0 ? 'var(--danger)' : 'var(--text-muted)', fontWeight: g.totalDamaged > 0 ? 700 : 400 }}>
                      {g.totalDamaged}
                    </td>
                    <td className="tabular"><strong>{formatMoney(g.totalValue)}</strong></td>
                    <td>
                      {g.document_url ? (
                        <a href={g.document_url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" style={{ padding: '0 6px' }}>
                          <FileText size={14} /> View
                        </a>
                      ) : <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>—</span>}
                    </td>
                    <td><span className={`badge ${statusBadge(g.status)}`}>{g.status}</span></td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {g.status === 'Pending Approval' && hasPerm('receiving:approve') && (
                        <>
                          <button type="button" className="btn-icon" title="Approve & Post Stock" onClick={() => handleApprove(g)}>
                            <CheckCircle2 size={16} color="#059669" />
                          </button>
                          <button type="button" className="btn-icon danger" title="Reject GRN" onClick={() => handleReject(g)}>
                            <XCircle size={16} />
                          </button>
                        </>
                      )}
                      <button type="button" className="btn-icon" title="Print GRN" onClick={() => setPrintGrn(g)}>
                        <Printer size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Create GRN Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Record Goods Received Note (GRN)"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" form="grn-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save GRN'}
            </button>
          </>
        }
      >
        <form id="grn-form" onSubmit={handleSave}>
          <div className="form-grid" style={{ marginBottom: 16 }}>
            <div className="form-group">
              <label>Link Purchase Order (optional)</label>
              <select className="form-control" value={form.po_id} onChange={(e) => applyPO(e.target.value)}>
                <option value="">Direct Delivery (No PO)</option>
                {pos.filter((p) => p.status !== 'Received').map((p) => (
                  <option key={p.id} value={p.id}>{p.po_number} — {p.supplier_name}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label>Supplier Delivery Note / Invoice Ref</label>
              <input className="form-control mono" value={form.delivery_note_ref} onChange={(e) => setForm({ ...form, delivery_note_ref: e.target.value })} placeholder="e.g. SUP-DN-4410" />
            </div>
            <div className="form-group">
              <label>Supplier *</label>
              <select className="form-control" required value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Receiving Warehouse *</label>
              <select className="form-control" required value={form.warehouse_id} onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Upload Invoice / Delivery Document</label>
              <input type="file" className="form-control" style={{ paddingTop: 7 }} onChange={(e) => setDocFile(e.target.files?.[0] || null)} />
            </div>
            <div className="form-group">
              <label>PO Reference Number</label>
              <input className="form-control mono" value={form.po_number} onChange={(e) => setForm({ ...form, po_number: e.target.value })} placeholder="Auto-filled or manual PO#" />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>Received Items Comparison</strong>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setScanOpen(true)}>
                <ScanBarcode size={14} /> Scan Item
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setItems([...items, {
                  product_id: String(products[0]?.id || ''), ordered_qty: 1, received_qty: 1,
                  damaged_qty: 0, rejected_qty: 0, unit_price: products[0]?.purchase_price || 0, remarks: '',
                }])}
              >
                <Plus size={14} /> Add Line
              </button>
            </div>
          </div>

          <div className="table-wrap" style={{ border: '1px solid var(--border-light)', borderRadius: 8, marginBottom: 14 }}>
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th style={{ width: 72 }}>Ordered</th>
                  <th style={{ width: 72 }}>Received</th>
                  <th style={{ width: 72 }}>Damaged</th>
                  <th style={{ width: 72 }}>Rejected</th>
                  <th style={{ width: 70 }}>Accepted</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => {
                  const accepted = Math.max(0, Number(it.received_qty || 0) - Number(it.damaged_qty || 0) - Number(it.rejected_qty || 0));
                  return (
                    <tr key={idx}>
                      <td>
                        <select
                          className="form-control"
                          style={{ height: 32, fontSize: 12 }}
                          value={it.product_id}
                          onChange={(e) => {
                            const p = products.find((x) => String(x.id) === e.target.value);
                            updateLine(idx, 'product_id', e.target.value);
                            if (p) updateLine(idx, 'unit_price', p.purchase_price);
                          }}
                        >
                          {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                        </select>
                      </td>
                      <td><input type="number" min="0" className="form-control" style={{ height: 32 }} value={it.ordered_qty} onChange={(e) => updateLine(idx, 'ordered_qty', e.target.value)} /></td>
                      <td><input type="number" min="0" className="form-control" style={{ height: 32 }} value={it.received_qty} onChange={(e) => updateLine(idx, 'received_qty', e.target.value)} /></td>
                      <td><input type="number" min="0" className="form-control" style={{ height: 32 }} value={it.damaged_qty} onChange={(e) => updateLine(idx, 'damaged_qty', e.target.value)} /></td>
                      <td><input type="number" min="0" className="form-control" style={{ height: 32 }} value={it.rejected_qty} onChange={(e) => updateLine(idx, 'rejected_qty', e.target.value)} /></td>
                      <td className="tabular" style={{ fontWeight: 700, color: 'var(--success)' }}>{accepted}</td>
                      <td>
                        <button type="button" className="btn-icon danger" onClick={() => setItems(items.filter((_, i) => i !== idx))}>
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="form-group" style={{ marginBottom: 12 }}>
            <label>Inspection Notes</label>
            <textarea className="form-control" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Seal numbers, driver remarks, or QA issues..." />
          </div>

          {hasPerm('receiving:approve') && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
              <input type="checkbox" checked={form.auto_approve} onChange={(e) => setForm({ ...form, auto_approve: e.target.checked })} />
              Approve immediately & post accepted quantities into live inventory
            </label>
          )}
        </form>
      </Modal>

      {/* Printable GRN Modal */}
      <Modal
        open={!!printGrn}
        onClose={() => setPrintGrn(null)}
        title={printGrn ? `Goods Received Note — ${printGrn.grn_number}` : ''}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPrintGrn(null)}>Close</button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Printer size={15} /> Print GRN
            </button>
          </>
        }
      >
        {printGrn && (
          <div className="print-doc">
            <div className="print-doc-header">
              <div>
                <h2 style={{ color: 'var(--blue-800)', fontSize: 20 }}>GOODS RECEIVED NOTE</h2>
                <div style={{ fontSize: 12, color: 'var(--slate-600)' }}>SmartWMS Enterprise Logistics</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="mono" style={{ fontSize: 16, fontWeight: 800 }}>{printGrn.grn_number}</div>
                <div style={{ fontSize: 12, color: 'var(--slate-600)' }}>Date: {formatDateTime(printGrn.received_date)}</div>
                <span className={`badge ${statusBadge(printGrn.status)}`} style={{ marginTop: 4 }}>{printGrn.status}</span>
              </div>
            </div>

            <div className="form-grid" style={{ marginBottom: 18, fontSize: 12.5 }}>
              <div>
                <strong>Supplier:</strong> {printGrn.supplier_name}<br />
                <strong>Contact:</strong> {printGrn.supplier_contact || '—'} ({printGrn.supplier_phone || '—'})<br />
                <strong>Delivery Ref:</strong> <span className="mono">{printGrn.delivery_note_ref || '—'}</span>
              </div>
              <div>
                <strong>Receiving Site:</strong> {printGrn.warehouse_name} ({printGrn.warehouse_code})<br />
                <strong>PO Number:</strong> <span className="mono">{printGrn.po_number || 'Direct'}</span><br />
                <strong>Received By:</strong> {printGrn.received_by_name || '—'}
              </div>
            </div>

            <table style={{ border: '1px solid var(--border-light)', marginBottom: 18 }}>
              <thead>
                <tr><th>SKU</th><th>Product</th><th>Ord</th><th>Rec</th><th>Dmg</th><th>Rej</th><th>Accepted</th><th>Unit Cost</th><th>Total</th></tr>
              </thead>
              <tbody>
                {(printGrn.items || []).map((i) => (
                  <tr key={i.id}>
                    <td className="mono">{i.sku}</td>
                    <td>{i.product_name}</td>
                    <td className="tabular">{i.ordered_qty}</td>
                    <td className="tabular">{i.received_qty}</td>
                    <td className="tabular">{i.damaged_qty}</td>
                    <td className="tabular">{i.rejected_qty}</td>
                    <td className="tabular"><strong>{i.accepted_qty}</strong></td>
                    <td className="tabular">{formatMoney(i.unit_price)}</td>
                    <td className="tabular">{formatMoney(i.accepted_qty * i.unit_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28, fontSize: 12 }}>
              <div>_________________________<br />Received By ({printGrn.received_by_name})</div>
              <div>_________________________<br />Approved By ({printGrn.approved_by_name || 'Pending'})</div>
              <div style={{ textAlign: 'right' }}><strong>Total Accepted Value:</strong><br /><span style={{ fontSize: 18, fontWeight: 800 }}>{formatMoney(printGrn.totalValue)}</span></div>
            </div>
          </div>
        )}
      </Modal>

      <ScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onSelect={addScannedProduct} title="Scan Incoming Product" />
    </div>
  );
}
