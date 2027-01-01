import React, { useEffect, useState, useCallback } from 'react';
import { BellRing, AlertTriangle, XCircle, CheckCheck, Download, ShoppingCart, Clock } from 'lucide-react';
import { api, formatMoney, formatDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportToExcel, exportToPDF } from '../utils/exportUtils';

export default function AlertsPage() {
  const { warehouses, hasPerm, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [data, setData] = useState({ alerts: [], replenishment: [] });
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/api/alerts');
      setData(res);
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [toast, refreshGlobalMeta]);

  useEffect(() => { loadData(); }, [loadData]);

  const acknowledge = async (id) => {
    try {
      await api.post(`/api/alerts/${id}/acknowledge`);
      toast.success('Alert acknowledged.');
      loadData();
    } catch (err) { toast.error(err.message); }
  };

  const acknowledgeAll = async () => {
    try {
      await api.post('/api/alerts/acknowledge-all');
      toast.success('All active alerts acknowledged.');
      loadData();
    } catch (err) { toast.error(err.message); }
  };

  const quickCreatePO = async (item) => {
    if (!item.supplier_id) return toast.error('Assign a supplier to this product first.');
    try {
      const res = await api.post('/api/purchase-orders', {
        supplier_id: item.supplier_id,
        warehouse_id: warehouses[0]?.id || 1,
        expected_date: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        notes: `Automated replenishment PO from Low-Stock Alert for ${item.sku}`,
        items: [{ product_id: item.id, ordered_qty: item.suggested_order_qty, unit_price: item.purchase_price }],
      });
      toast.success(`Purchase Order ${res.po_number} created for ${item.suggested_order_qty} units!`);
    } catch (err) { toast.error(err.message); }
  };

  const repCols = [
    { key: 'sku', label: 'SKU' },
    { key: 'name', label: 'Product' },
    { key: 'supplier_name', label: 'Supplier' },
    { key: 'current_stock', label: 'On Hand' },
    { key: 'min_stock_level', label: 'Min Level' },
    { key: 'suggested_order_qty', label: 'Suggested Order' },
    { key: 'estimated_cost', label: 'Est. Cost ($)' },
    { key: 'urgency', label: 'Urgency' },
  ];

  const activeCount = data.alerts.filter((a) => !a.is_acknowledged).length;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Low-Stock Alert & Replenishment System</h1>
          <p>Automated detection of low-stock, out-of-stock, and expiring inventory with one-click restocking POs.</p>
        </div>
        <div className="header-actions">
          <button type="button" className="btn btn-secondary" onClick={() => exportToExcel('smartwms-replenishment', 'Replenishment', repCols, data.replenishment)}>
            <Download size={15} /> Excel Report
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => exportToPDF('smartwms-replenishment', 'Stock Replenishment Report', repCols, data.replenishment)}>
            <Download size={15} /> PDF Report
          </button>
          {activeCount > 0 && hasPerm('alerts:write') && (
            <button type="button" className="btn btn-primary" onClick={acknowledgeAll}>
              <CheckCheck size={15} /> Acknowledge All ({activeCount})
            </button>
          )}
        </div>
      </div>

      {/* Active Alerts */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header">
          <div>
            <h3>Live System Notifications ({activeCount} unread)</h3>
            <p>Automatically triggered whenever stock crosses minimum thresholds or approaches expiry</p>
          </div>
        </div>
        <div className="table-wrap">
          {loading ? <div className="empty-state"><div className="spinner" /></div> : data.alerts.length === 0 ? (
            <div className="empty-state"><BellRing size={30} /><p>No alerts triggered.</p></div>
          ) : (
            <table>
              <thead>
                <tr><th>Severity</th><th>Type</th><th>Message</th><th>Supplier</th><th>Created</th><th style={{ textAlign: 'right' }}>Status</th></tr>
              </thead>
              <tbody>
                {data.alerts.map((a) => (
                  <tr key={a.id} style={{ opacity: a.is_acknowledged ? 0.6 : 1 }}>
                    <td>
                      {a.severity === 'critical'
                        ? <span className="badge badge-danger"><XCircle size={12} /> Critical</span>
                        : <span className="badge badge-warning"><AlertTriangle size={12} /> Warning</span>}
                    </td>
                    <td>
                      <span className="badge badge-slate">
                        {a.alert_type === 'expiring' && <Clock size={11} />}
                        {a.alert_type.replace('_', ' ').toUpperCase()}
                      </span>
                    </td>
                    <td style={{ fontWeight: a.is_acknowledged ? 400 : 600 }}>{a.message}</td>
                    <td>{a.supplier_name || '—'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>{formatDateTime(a.created_at)}</td>
                    <td style={{ textAlign: 'right' }}>
                      {a.is_acknowledged ? (
                        <span style={{ fontSize: 12, color: 'var(--success)', fontWeight: 600 }}>Reviewed by {a.acknowledged_by_name}</span>
                      ) : hasPerm('alerts:write') ? (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => acknowledge(a.id)}>Acknowledge</button>
                      ) : <span className="badge badge-warning">Pending</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Replenishment Report */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3>Stock Replenishment Action Plan</h3>
            <p>Products currently at or below minimum stock levels requiring manager restock approval</p>
          </div>
          <div style={{ fontWeight: 700, color: 'var(--blue-800)' }}>
            Est. Total Budget: {formatMoney(data.replenishment.reduce((s, i) => s + i.estimated_cost, 0))}
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Product</th><th>Supplier</th><th>On Hand / Min</th><th>Suggested Order</th><th>Est. Cost</th><th>Urgency</th><th style={{ textAlign: 'right' }}>Action</th></tr>
            </thead>
            <tbody>
              {data.replenishment.map((item) => (
                <tr key={item.id}>
                  <td><strong>{item.name}</strong><div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{item.sku}</div></td>
                  <td>{item.supplier_name || '—'}</td>
                  <td className="tabular">
                    <strong style={{ color: item.current_stock === 0 ? 'var(--danger)' : 'var(--warning)' }}>{item.current_stock}</strong> / {item.min_stock_level} {item.unit_of_measure}
                  </td>
                  <td className="tabular"><strong>{item.suggested_order_qty}</strong> {item.unit_of_measure}</td>
                  <td className="tabular">{formatMoney(item.estimated_cost)}</td>
                  <td><span className={`badge ${item.urgency === 'OUT OF STOCK' ? 'badge-danger' : 'badge-warning'}`}>{item.urgency}</span></td>
                  <td style={{ textAlign: 'right' }}>
                    {hasPerm('po:write') && (
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => quickCreatePO(item)}>
                        <ShoppingCart size={13} /> Create PO
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
