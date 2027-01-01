import React, { useEffect, useState, useCallback } from 'react';
import {
  ArrowLeftRight, Plus, CheckCircle2, Download, SlidersHorizontal, ClipboardCheck, Search,
} from 'lucide-react';
import { api, formatDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportToExcel, exportToPDF } from '../utils/exportUtils';
import Modal from '../components/Modal';

export default function MovementsPage() {
  const { selectedWarehouseId, warehouses, hasPerm, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('ledger');
  const [movements, setMovements] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [recs, setRecs] = useState([]);
  const [products, setProducts] = useState([]);
  const [typeFilter, setTypeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [adjOpen, setAdjOpen] = useState(false);
  const [trfOpen, setTrfOpen] = useState(false);
  const [recOpen, setRecOpen] = useState(false);

  const [adjForm, setAdjForm] = useState({ product_id: '', warehouse_id: '', adjustment_type: 'DAMAGED', quantity: 1, reason: '' });
  const [trfForm, setTrfForm] = useState({ from_warehouse_id: '', to_warehouse_id: '', product_id: '', quantity: 5, notes: '', execute_now: true });
  const [recForm, setRecForm] = useState({ warehouse_id: '', product_id: '', physical_qty: 0, reason: '', post_now: true });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (selectedWarehouseId) qs.set('warehouse_id', selectedWarehouseId);
      if (typeFilter) qs.set('movement_type', typeFilter);
      if (search) qs.set('search', search);

      const [m, t, r, p] = await Promise.all([
        api.get(`/api/movements?${qs.toString()}`),
        api.get('/api/transfers'),
        api.get('/api/reconciliations'),
        api.get('/api/products'),
      ]);
      setMovements(m);
      setTransfers(t);
      setRecs(r);
      setProducts(p);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedWarehouseId, typeFilter, search, toast]);

  useEffect(() => {
    const t = setTimeout(loadData, 150);
    return () => clearTimeout(t);
  }, [loadData]);

  const submitAdjustment = async (e) => {
    e.preventDefault();
    try {
      await api.post('/api/adjustments', {
        ...adjForm, product_id: Number(adjForm.product_id), warehouse_id: Number(adjForm.warehouse_id), quantity: Number(adjForm.quantity),
      });
      toast.success('Stock adjustment recorded in audit ledger.');
      setAdjOpen(false);
      loadData();
      refreshGlobalMeta();
    } catch (err) { toast.error(err.message); }
  };

  const submitTransfer = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/api/transfers', {
        from_warehouse_id: Number(trfForm.from_warehouse_id),
        to_warehouse_id: Number(trfForm.to_warehouse_id),
        notes: trfForm.notes,
        execute_now: trfForm.execute_now,
        items: [{ product_id: Number(trfForm.product_id), quantity: Number(trfForm.quantity) }],
      });
      toast.success(`Transfer ${res.transfer_number} (${res.status}) created.`);
      setTrfOpen(false);
      loadData();
      refreshGlobalMeta();
    } catch (err) { toast.error(err.message); }
  };

  const completeTransfer = async (t) => {
    try {
      await api.post(`/api/transfers/${t.id}/complete`);
      toast.success(`${t.transfer_number} completed! Warehouse balances updated.`);
      loadData();
      refreshGlobalMeta();
    } catch (err) { toast.error(err.message); }
  };

  const submitReconciliation = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post('/api/reconciliations', {
        warehouse_id: Number(recForm.warehouse_id),
        product_id: Number(recForm.product_id),
        physical_qty: Number(recForm.physical_qty),
        reason: recForm.reason,
        post_now: recForm.post_now,
      });
      toast.success(`Reconciliation ${res.rec_number} logged (Variance: ${res.variance}).`);
      setRecOpen(false);
      loadData();
      refreshGlobalMeta();
    } catch (err) { toast.error(err.message); }
  };

  const postReconciliation = async (r) => {
    try {
      await api.post(`/api/reconciliations/${r.id}/post`);
      toast.success(`${r.rec_number} posted to live inventory.`);
      loadData();
      refreshGlobalMeta();
    } catch (err) { toast.error(err.message); }
  };

  const moveBadge = (type) => {
    if (type === 'IN' || type === 'TRANSFER_IN') return 'badge-success';
    if (type === 'OUT' || type === 'TRANSFER_OUT') return 'badge-info';
    if (['DAMAGED', 'EXPIRED', 'MISSING'].includes(type)) return 'badge-danger';
    return 'badge-warning';
  };

  const exportCols = [
    { key: 'created_at', label: 'Date' },
    { key: 'reference_no', label: 'Ref #' },
    { key: 'movement_type', label: 'Type' },
    { key: 'sku', label: 'SKU' },
    { key: 'product_name', label: 'Product' },
    { key: 'warehouse_name', label: 'Warehouse' },
    { key: 'previous_balance', label: 'Prev Bal' },
    { key: 'quantity_change', label: 'Change' },
    { key: 'new_balance', label: 'New Bal' },
    { key: 'user_name', label: 'Employee' },
    { key: 'reason', label: 'Reason' },
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Stock Movements, Transfers & Reconciliation</h1>
          <p>Complete inventory audit trail, inter-warehouse stock transfers, loss adjustments, and physical counts.</p>
        </div>
        <div className="header-actions">
          <button type="button" className="btn btn-secondary" onClick={() => exportToExcel('smartwms-stock-movements', 'Movements', exportCols, movements)}>
            <Download size={15} /> Excel
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => exportToPDF('smartwms-stock-movements', 'Stock Movement Ledger', exportCols, movements)}>
            <Download size={15} /> PDF
          </button>
          {hasPerm('movements:write') && (
            <>
              <button
                type="button" className="btn btn-secondary"
                onClick={() => {
                  setRecForm({ warehouse_id: selectedWarehouseId || String(warehouses[0]?.id || ''), product_id: String(products[0]?.id || ''), physical_qty: 0, reason: '', post_now: hasPerm('reconciliation:approve') });
                  setRecOpen(true);
                }}
              >
                <ClipboardCheck size={15} /> Cycle Count
              </button>
              <button
                type="button" className="btn btn-secondary"
                onClick={() => {
                  setTrfForm({ from_warehouse_id: String(warehouses[0]?.id || ''), to_warehouse_id: String(warehouses[1]?.id || warehouses[0]?.id || ''), product_id: String(products[0]?.id || ''), quantity: 5, notes: '', execute_now: hasPerm('transfers:approve') });
                  setTrfOpen(true);
                }}
              >
                <ArrowLeftRight size={15} /> Transfer
              </button>
              <button
                type="button" className="btn btn-primary"
                onClick={() => {
                  setAdjForm({ product_id: String(products[0]?.id || ''), warehouse_id: selectedWarehouseId || String(warehouses[0]?.id || ''), adjustment_type: 'DAMAGED', quantity: 1, reason: '' });
                  setAdjOpen(true);
                }}
              >
                <SlidersHorizontal size={15} /> Adjust Stock
              </button>
            </>
          )}
        </div>
      </div>

      <div className="tabs">
        <button type="button" className={`tab-btn ${tab === 'ledger' ? 'active' : ''}`} onClick={() => setTab('ledger')}>
          <ArrowLeftRight size={15} /> Movement Ledger ({movements.length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'transfers' ? 'active' : ''}`} onClick={() => setTab('transfers')}>
          <Plus size={15} /> Warehouse Transfers ({transfers.length})
        </button>
        <button type="button" className={`tab-btn ${tab === 'reconciliation' ? 'active' : ''}`} onClick={() => setTab('reconciliation')}>
          <ClipboardCheck size={15} /> Reconciliation ({recs.length})
        </button>
      </div>

      {tab === 'ledger' && (
        <div className="card">
          <div className="card-body" style={{ paddingBottom: 0 }}>
            <div className="toolbar">
              <div className="search-box">
                <Search size={16} />
                <input placeholder="Search reference, SKU, product, or reason..." value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
              <select className="form-control" style={{ width: 'auto', minWidth: 170 }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                <option value="">All Movement Types</option>
                {['IN', 'OUT', 'TRANSFER_IN', 'TRANSFER_OUT', 'DAMAGED', 'EXPIRED', 'MISSING', 'ADJUSTMENT'].map((t) => (
                  <option key={t} value={t}>{t.replace('_', ' ')}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="table-wrap">
            {loading ? <div className="empty-state"><div className="spinner" /></div> : (
              <table>
                <thead>
                  <tr><th>Date & Time</th><th>Reference</th><th>Type</th><th>Product</th><th>Warehouse</th><th>Prev → New</th><th>Change</th><th>Employee</th><th>Reason</th></tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td style={{ fontSize: 12, whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>{formatDateTime(m.created_at)}</td>
                      <td className="mono">{m.reference_no}</td>
                      <td><span className={`badge ${moveBadge(m.movement_type)}`}>{m.movement_type.replace('_', ' ')}</span></td>
                      <td><strong>{m.product_name}</strong><div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{m.sku}</div></td>
                      <td>{m.warehouse_name}</td>
                      <td className="tabular">{m.previous_balance} → <strong>{m.new_balance}</strong></td>
                      <td className="tabular" style={{ fontWeight: 700, color: m.quantity_change > 0 ? 'var(--success)' : 'var(--danger)' }}>
                        {m.quantity_change > 0 ? `+${m.quantity_change}` : m.quantity_change}
                      </td>
                      <td>{m.user_name || 'System'}</td>
                      <td style={{ fontSize: 12, maxWidth: 220 }}>{m.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'transfers' && (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Transfer #</th><th>From</th><th>To</th><th>Items</th><th>Requested By</th><th>Status</th><th style={{ textAlign: 'right' }}>Action</th></tr>
              </thead>
              <tbody>
                {transfers.map((t) => (
                  <tr key={t.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{t.transfer_number}</td>
                    <td>{t.from_warehouse_name}</td>
                    <td>{t.to_warehouse_name}</td>
                    <td style={{ fontSize: 12 }}>
                      {(t.items || []).map((i) => `${i.sku} (×${i.quantity})`).join(', ')}
                    </td>
                    <td>{t.requested_by_name}</td>
                    <td><span className={`badge ${t.status === 'Completed' ? 'badge-success' : 'badge-warning'}`}>{t.status}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      {t.status !== 'Completed' && hasPerm('transfers:approve') && (
                        <button type="button" className="btn btn-success btn-sm" onClick={() => completeTransfer(t)}>
                          <CheckCircle2 size={14} /> Complete Transfer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'reconciliation' && (
        <div className="card">
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Rec #</th><th>Warehouse</th><th>Product</th><th>System Qty</th><th>Physical Qty</th><th>Variance</th><th>Counted By</th><th>Status</th><th style={{ textAlign: 'right' }}>Action</th></tr>
              </thead>
              <tbody>
                {recs.map((r) => (
                  <tr key={r.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{r.rec_number}</td>
                    <td>{r.warehouse_name}</td>
                    <td><strong>{r.product_name}</strong><div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{r.sku}</div></td>
                    <td className="tabular">{r.system_qty}</td>
                    <td className="tabular"><strong>{r.physical_qty}</strong></td>
                    <td className="tabular" style={{ fontWeight: 700, color: r.variance === 0 ? 'var(--success)' : r.variance < 0 ? 'var(--danger)' : 'var(--info)' }}>
                      {r.variance > 0 ? `+${r.variance}` : r.variance}
                    </td>
                    <td>{r.counted_by_name}</td>
                    <td><span className={`badge ${r.status === 'Posted' ? 'badge-success' : 'badge-warning'}`}>{r.status}</span></td>
                    <td style={{ textAlign: 'right' }}>
                      {r.status !== 'Posted' && hasPerm('reconciliation:approve') && (
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => postReconciliation(r)}>
                          Post Variance
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Adjustment Modal */}
      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title="Record Stock Adjustment" footer={<><button type="button" className="btn btn-secondary" onClick={() => setAdjOpen(false)}>Cancel</button><button type="submit" form="adj-form" className="btn btn-primary">Record Adjustment</button></>}>
        <form id="adj-form" onSubmit={submitAdjustment} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="form-group">
            <label>Adjustment Type</label>
            <select className="form-control" value={adjForm.adjustment_type} onChange={(e) => setAdjForm({ ...adjForm, adjustment_type: e.target.value })}>
              <option value="DAMAGED">Damaged Goods (Deduct)</option>
              <option value="EXPIRED">Expired Goods (Deduct)</option>
              <option value="MISSING">Missing / Shrinkage (Deduct)</option>
              <option value="ADJUSTMENT">Positive Correction (Add)</option>
            </select>
          </div>
          <div className="form-group">
            <label>Warehouse</label>
            <select className="form-control" value={adjForm.warehouse_id} onChange={(e) => setAdjForm({ ...adjForm, warehouse_id: e.target.value })}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Product</label>
            <select className="form-control" value={adjForm.product_id} onChange={(e) => setAdjForm({ ...adjForm, product_id: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Quantity</label>
            <input type="number" min="1" className="form-control" required value={adjForm.quantity} onChange={(e) => setAdjForm({ ...adjForm, quantity: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Reason / Audit Note *</label>
            <textarea className="form-control" required value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} placeholder="Explain cause of adjustment..." />
          </div>
        </form>
      </Modal>

      {/* Transfer Modal */}
      <Modal open={trfOpen} onClose={() => setTrfOpen(false)} title="Inter-Warehouse Stock Transfer" footer={<><button type="button" className="btn btn-secondary" onClick={() => setTrfOpen(false)}>Cancel</button><button type="submit" form="trf-form" className="btn btn-primary">Submit Transfer</button></>}>
        <form id="trf-form" onSubmit={submitTransfer} className="form-grid">
          <div className="form-group">
            <label>Source Warehouse</label>
            <select className="form-control" value={trfForm.from_warehouse_id} onChange={(e) => setTrfForm({ ...trfForm, from_warehouse_id: e.target.value })}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Destination Warehouse</label>
            <select className="form-control" value={trfForm.to_warehouse_id} onChange={(e) => setTrfForm({ ...trfForm, to_warehouse_id: e.target.value })}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="form-group full">
            <label>Product</label>
            <select className="form-control" value={trfForm.product_id} onChange={(e) => setTrfForm({ ...trfForm, product_id: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Transfer Quantity</label>
            <input type="number" min="1" className="form-control" required value={trfForm.quantity} onChange={(e) => setTrfForm({ ...trfForm, quantity: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Notes</label>
            <input className="form-control" value={trfForm.notes} onChange={(e) => setTrfForm({ ...trfForm, notes: e.target.value })} placeholder="Regional rebalancing..." />
          </div>
          {hasPerm('transfers:approve') && (
            <label className="form-group full" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <input type="checkbox" checked={trfForm.execute_now} onChange={(e) => setTrfForm({ ...trfForm, execute_now: e.target.checked })} />
              Execute immediately & move stock between warehouses
            </label>
          )}
        </form>
      </Modal>

      {/* Reconciliation Modal */}
      <Modal open={recOpen} onClose={() => setRecOpen(false)} title="Inventory Reconciliation / Cycle Count" footer={<><button type="button" className="btn btn-secondary" onClick={() => setRecOpen(false)}>Cancel</button><button type="submit" form="rec-form" className="btn btn-primary">Save Count</button></>}>
        <form id="rec-form" onSubmit={submitReconciliation} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="form-group">
            <label>Warehouse</label>
            <select className="form-control" value={recForm.warehouse_id} onChange={(e) => setRecForm({ ...recForm, warehouse_id: e.target.value })}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Product</label>
            <select className="form-control" value={recForm.product_id} onChange={(e) => setRecForm({ ...recForm, product_id: e.target.value })}>
              {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Physical Counted Quantity</label>
            <input type="number" min="0" className="form-control" required value={recForm.physical_qty} onChange={(e) => setRecForm({ ...recForm, physical_qty: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Audit Reason / Notes</label>
            <input className="form-control" value={recForm.reason} onChange={(e) => setRecForm({ ...recForm, reason: e.target.value })} placeholder="Scheduled cycle count" />
          </div>
          {hasPerm('reconciliation:approve') && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
              <input type="checkbox" checked={recForm.post_now} onChange={(e) => setRecForm({ ...recForm, post_now: e.target.checked })} />
              Post variance immediately to adjust system balance
            </label>
          )}
        </form>
      </Modal>
    </div>
  );
}
