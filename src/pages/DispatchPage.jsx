import React, { useEffect, useState, useCallback } from 'react';
import {
  Plus, Truck, Printer, ScanBarcode, Trash2, Download, AlertTriangle,
} from 'lucide-react';
import { api, formatMoney, formatDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportToExcel } from '../utils/exportUtils';
import Modal from '../components/Modal';
import ScannerModal from '../components/ScannerModal';

const DISPATCH_STATUSES = ['Pending', 'Picking', 'Packed', 'Dispatched', 'Delivered', 'Cancelled'];

export default function DispatchPage() {
  const { selectedWarehouseId, warehouses, hasPerm, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [dispatches, setDispatches] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [printDn, setPrintDn] = useState(null);

  const [form, setForm] = useState({
    customer_id: '', warehouse_id: '', destination_address: '', carrier_name: 'SmartFleet Express',
    vehicle_number: '', status: 'Dispatched', notes: '',
  });
  const [items, setItems] = useState([]);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = selectedWarehouseId ? `?warehouse_id=${selectedWarehouseId}` : '';
      const [d, c, p] = await Promise.all([
        api.get(`/api/dispatch${qs}`),
        api.get('/api/customers'),
        api.get('/api/products'),
      ]);
      setDispatches(d);
      setCustomers(c);
      setProducts(p);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedWarehouseId, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const getWhStock = (prodId, whId) => {
    const prod = products.find((p) => String(p.id) === String(prodId));
    if (!prod) return 0;
    const row = (prod.warehouses || []).find((w) => String(w.warehouse_id) === String(whId));
    return row ? row.quantity : 0;
  };

  const openCreate = () => {
    const cust = customers[0];
    setForm({
      customer_id: cust ? String(cust.id) : '',
      warehouse_id: selectedWarehouseId || (warehouses[0]?.id ? String(warehouses[0].id) : ''),
      destination_address: cust ? `${cust.address || ''}, ${cust.city || ''}`.trim() : '',
      carrier_name: 'SmartFleet Express', vehicle_number: '', status: 'Dispatched', notes: '',
    });
    setItems(products[0] ? [{ product_id: String(products[0].id), quantity: 1, unit_price: products[0].selling_price }] : []);
    setCreateOpen(true);
  };

  const addScannedProduct = (prod) => {
    setScanOpen(false);
    setItems((prev) => {
      const idx = prev.findIndex((i) => String(i.product_id) === String(prod.id));
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: Number(copy[idx].quantity) + 1 };
        return copy;
      }
      return [...prev, { product_id: String(prod.id), quantity: 1, unit_price: prod.selling_price }];
    });
    toast.success(`Scanned ${prod.name} for dispatch.`);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (items.length === 0) return toast.error('Add at least one item to dispatch.');
    setSaving(true);
    try {
      const res = await api.post('/api/dispatch', {
        ...form,
        items: items.map((i) => ({ product_id: Number(i.product_id), quantity: Number(i.quantity), unit_price: Number(i.unit_price) })),
      });
      toast.success(`Delivery Note ${res.delivery_note_number} created! Stock deducted.`);
      setCreateOpen(false);
      loadData();
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (d, newStatus) => {
    if (newStatus === 'Cancelled' && !window.confirm(`Cancel ${d.delivery_note_number}? Stock will be returned to inventory.`)) return;
    try {
      await api.patch(`/api/dispatch/${d.id}/status`, { status: newStatus });
      toast.success(`${d.delivery_note_number} updated to ${newStatus}`);
      loadData();
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const statusBadge = (s) => {
    if (s === 'Delivered') return 'badge-success';
    if (s === 'Dispatched') return 'badge-info';
    if (s === 'Cancelled') return 'badge-danger';
    return 'badge-warning';
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Goods Dispatch Management</h1>
          <p>Create outgoing Delivery Notes, scan items before dispatch, enforce stock availability, and track order fulfillment.</p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => exportToExcel('smartwms-dispatch-history', 'Dispatches', [
              { key: 'delivery_note_number', label: 'DN #' },
              { key: 'customer_name', label: 'Customer' },
              { key: 'destination_address', label: 'Destination' },
              { key: 'warehouse_name', label: 'Warehouse' },
              { key: 'totalQty', label: 'Qty' },
              { key: 'total_value', label: 'Value ($)' },
              { key: 'carrier_name', label: 'Carrier' },
              { key: 'status', label: 'Status' },
            ], dispatches)}
          >
            <Download size={15} /> Export Excel
          </button>
          {hasPerm('dispatch:write') && (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> New Dispatch Order
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <div className="table-wrap">
          {loading ? (
            <div className="empty-state"><div className="spinner" /></div>
          ) : dispatches.length === 0 ? (
            <div className="empty-state"><Truck size={34} /><p>No dispatch orders recorded yet.</p></div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Delivery Note</th>
                  <th>Date</th>
                  <th>Customer</th>
                  <th>Destination</th>
                  <th>Warehouse</th>
                  <th>Qty</th>
                  <th>Order Value</th>
                  <th>Officer</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {dispatches.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <div className="mono" style={{ fontWeight: 700 }}>{d.delivery_note_number}</div>
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{d.tracking_ref}</div>
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{formatDateTime(d.dispatch_date)}</td>
                    <td><strong>{d.customer_name}</strong></td>
                    <td style={{ maxWidth: 200, fontSize: 12 }}>{d.destination_address}</td>
                    <td>{d.warehouse_name}</td>
                    <td className="tabular"><strong>{d.totalQty}</strong></td>
                    <td className="tabular"><strong>{formatMoney(d.total_value)}</strong></td>
                    <td>{d.dispatched_by_name || '—'}</td>
                    <td>
                      {hasPerm('dispatch:write') && d.status !== 'Cancelled' ? (
                        <select
                          className="form-control"
                          style={{ height: 28, fontSize: 11.5, padding: '0 6px', width: 'auto' }}
                          value={d.status}
                          onChange={(e) => handleStatusChange(d, e.target.value)}
                        >
                          {DISPATCH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                        </select>
                      ) : (
                        <span className={`badge ${statusBadge(d.status)}`}>{d.status}</span>
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button type="button" className="btn-icon" title="Print Delivery Note" onClick={() => setPrintDn(d)}>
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

      {/* Create Dispatch Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Outgoing Dispatch / Delivery Note"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" form="dispatch-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Processing...' : 'Confirm Dispatch & Deduct Stock'}
            </button>
          </>
        }
      >
        <form id="dispatch-form" onSubmit={handleSave}>
          <div className="form-grid" style={{ marginBottom: 16 }}>
            <div className="form-group">
              <label>Customer *</label>
              <select
                className="form-control"
                required
                value={form.customer_id}
                onChange={(e) => {
                  const cust = customers.find((c) => String(c.id) === e.target.value);
                  setForm({
                    ...form,
                    customer_id: e.target.value,
                    destination_address: cust ? `${cust.address || ''}, ${cust.city || ''}`.trim() : form.destination_address,
                  });
                }}
              >
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.city})</option>)}
              </select>
            </div>
            <div className="form-group">
              <label>Dispatch Warehouse *</label>
              <select className="form-control" required value={form.warehouse_id} onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div className="form-group full">
              <label>Delivery Address / Destination *</label>
              <input className="form-control" required value={form.destination_address} onChange={(e) => setForm({ ...form, destination_address: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Carrier / Fleet</label>
              <input className="form-control" value={form.carrier_name} onChange={(e) => setForm({ ...form, carrier_name: e.target.value })} />
            </div>
            <div className="form-group">
              <label>Vehicle Plate / Registration</label>
              <input className="form-control mono" value={form.vehicle_number} onChange={(e) => setForm({ ...form, vehicle_number: e.target.value })} placeholder="e.g. KDA 421B" />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: 13 }}>Items to Dispatch (Stock Validated)</strong>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setScanOpen(true)}>
                <ScanBarcode size={14} /> Scan Pick
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setItems([...items, { product_id: String(products[0]?.id || ''), quantity: 1, unit_price: products[0]?.selling_price || 0 }])}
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
                  <th style={{ width: 90 }}>Available</th>
                  <th style={{ width: 90 }}>Qty</th>
                  <th style={{ width: 100 }}>Unit Price</th>
                  <th style={{ width: 100 }}>Line Total</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {items.map((it, idx) => {
                  const avail = getWhStock(it.product_id, form.warehouse_id);
                  const insufficient = Number(it.quantity) > avail;
                  return (
                    <tr key={idx}>
                      <td>
                        <select
                          className="form-control"
                          style={{ height: 32, fontSize: 12 }}
                          value={it.product_id}
                          onChange={(e) => {
                            const p = products.find((x) => String(x.id) === e.target.value);
                            setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, product_id: e.target.value, unit_price: p?.selling_price || 0 } : row)));
                          }}
                        >
                          {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                        </select>
                      </td>
                      <td className="tabular" style={{ fontWeight: 700, color: insufficient ? 'var(--danger)' : 'var(--success)' }}>
                        {avail} {insufficient && <AlertTriangle size={12} style={{ display: 'inline' }} />}
                      </td>
                      <td>
                        <input
                          type="number" min="1" className="form-control" style={{ height: 32, borderColor: insufficient ? 'var(--danger)' : undefined }}
                          value={it.quantity}
                          onChange={(e) => setItems((prev) => prev.map((row, i) => (i === idx ? { ...row, quantity: e.target.value } : row)))}
                        />
                      </td>
                      <td className="tabular">{formatMoney(it.unit_price)}</td>
                      <td className="tabular"><strong>{formatMoney(Number(it.quantity || 0) * Number(it.unit_price || 0))}</strong></td>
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

          <div className="form-group">
            <label>Dispatch Notes</label>
            <textarea className="form-control" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Handling instructions or recipient phone..." />
          </div>
        </form>
      </Modal>

      {/* Printable Delivery Note */}
      <Modal
        open={!!printDn}
        onClose={() => setPrintDn(null)}
        title={printDn ? `Delivery Note — ${printDn.delivery_note_number}` : ''}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPrintDn(null)}>Close</button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Printer size={15} /> Print Delivery Note
            </button>
          </>
        }
      >
        {printDn && (
          <div className="print-doc">
            <div className="print-doc-header">
              <div>
                <h2 style={{ color: 'var(--blue-800)', fontSize: 20 }}>DELIVERY NOTE</h2>
                <div style={{ fontSize: 12, color: 'var(--slate-600)' }}>SmartWMS Enterprise Logistics</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div className="mono" style={{ fontSize: 16, fontWeight: 800 }}>{printDn.delivery_note_number}</div>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--slate-600)' }}>Tracking: {printDn.tracking_ref}</div>
                <div style={{ fontSize: 12, color: 'var(--slate-600)' }}>{formatDateTime(printDn.dispatch_date)}</div>
              </div>
            </div>

            <div className="form-grid" style={{ marginBottom: 18, fontSize: 12.5 }}>
              <div>
                <strong>Deliver To:</strong> {printDn.customer_name}<br />
                <strong>Address:</strong> {printDn.destination_address}<br />
                <strong>Phone:</strong> {printDn.customer_phone || '—'}
              </div>
              <div>
                <strong>Origin Site:</strong> {printDn.warehouse_name} ({printDn.warehouse_code})<br />
                <strong>Carrier / Vehicle:</strong> {printDn.carrier_name} ({printDn.vehicle_number || '—'})<br />
                <strong>Dispatch Officer:</strong> {printDn.dispatched_by_name || '—'}
              </div>
            </div>

            <table style={{ border: '1px solid var(--border-light)', marginBottom: 18 }}>
              <thead>
                <tr><th>SKU</th><th>Product</th><th>Bin</th><th>Qty</th><th>Unit Price</th><th>Total</th></tr>
              </thead>
              <tbody>
                {(printDn.items || []).map((i) => (
                  <tr key={i.id}>
                    <td className="mono">{i.sku}</td>
                    <td>{i.product_name}</td>
                    <td className="mono">{i.shelf_location}</td>
                    <td className="tabular"><strong>{i.quantity}</strong> {i.unit_of_measure}</td>
                    <td className="tabular">{formatMoney(i.unit_price)}</td>
                    <td className="tabular">{formatMoney(i.quantity * i.unit_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 28, fontSize: 12 }}>
              <div>_________________________<br />Dispatched By ({printDn.dispatched_by_name})</div>
              <div>_________________________<br />Received By (Customer Signature)</div>
              <div style={{ textAlign: 'right' }}><strong>Total Order Value:</strong><br /><span style={{ fontSize: 18, fontWeight: 800 }}>{formatMoney(printDn.total_value)}</span></div>
            </div>
          </div>
        )}
      </Modal>

      <ScannerModal open={scanOpen} onClose={() => setScanOpen(false)} onSelect={addScannedProduct} title="Scan Product to Pick & Dispatch" />
    </div>
  );
}
