import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Package, Layers, PackageCheck, Truck, CheckCircle2, AlertTriangle, XCircle,
  ArrowLeftRight, ScanBarcode, RefreshCw, ArrowUpRight, Warehouse,
} from 'lucide-react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  BarChart, Bar, Legend,
} from 'recharts';
import { api, formatMoney, formatNumber, formatDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function DashboardPage() {
  const { selectedWarehouseId, hasPerm, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const qs = selectedWarehouseId ? `?warehouse_id=${selectedWarehouseId}` : '';
      const res = await api.get(`/api/dashboard${qs}`);
      setData(res);
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWarehouseId]);

  if (loading && !data) {
    return (
      <div className="empty-state" style={{ paddingTop: 90 }}>
        <div className="spinner" />
        <p style={{ marginTop: 12 }}>Loading real-time warehouse analytics...</p>
      </div>
    );
  }

  const k = data?.kpis || {};

  const kpiCards = [
    { label: 'Total Products', value: formatNumber(k.totalProducts), sub: `Inventory Value: ${formatMoney(k.totalCostValue)}`, icon: Package, tone: 'blue' },
    { label: 'Total Stock Qty', value: formatNumber(k.totalStockQty), sub: `Retail Value: ${formatMoney(k.totalRetailValue)}`, icon: Layers, tone: 'slate' },
    { label: 'Goods Received', value: formatNumber(k.totalGoodsReceived), sub: `${k.pendingGrns} GRN(s) pending approval`, icon: PackageCheck, tone: 'green' },
    { label: 'Goods Dispatched', value: formatNumber(k.totalGoodsDispatched), sub: `${k.openPOs} open purchase order(s)`, icon: Truck, tone: 'blue' },
    { label: 'Available Stock', value: formatNumber(k.availableStock), sub: 'Ready to pick & dispatch', icon: CheckCircle2, tone: 'green' },
    { label: 'Low-Stock Items', value: formatNumber(k.lowStockCount), sub: 'Below minimum threshold', icon: AlertTriangle, tone: 'amber' },
    { label: 'Out-of-Stock Items', value: formatNumber(k.outOfStockCount), sub: 'Requires urgent restock', icon: XCircle, tone: 'red' },
    { label: 'Total Transactions', value: formatNumber(k.totalTransactions), sub: 'Audited stock ledger entries', icon: ArrowLeftRight, tone: 'slate' },
  ];

  const moveBadge = (type) => {
    if (type === 'IN' || type === 'TRANSFER_IN') return 'badge-success';
    if (type === 'OUT' || type === 'TRANSFER_OUT') return 'badge-info';
    if (type === 'DAMAGED' || type === 'EXPIRED' || type === 'MISSING') return 'badge-danger';
    return 'badge-warning';
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Warehouse Operations Dashboard</h1>
          <p>Real-time overview of inventory health, receiving, dispatches, and multi-site performance.</p>
        </div>
        <div className="header-actions">
          <button type="button" className="btn btn-secondary" onClick={load}>
            <RefreshCw size={15} /> Refresh
          </button>
          {hasPerm('scan:use') && (
            <Link to="/scanner" className="btn btn-secondary">
              <ScanBarcode size={15} /> Scan Product
            </Link>
          )}
          {hasPerm('receiving:write') && (
            <Link to="/receiving" className="btn btn-primary">
              <PackageCheck size={15} /> Receive Goods
            </Link>
          )}
        </div>
      </div>

      {/* 8 KPI Cards */}
      <div className="kpi-grid">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <div className="kpi-card" key={card.label}>
              <div>
                <div className="kpi-label">{card.label}</div>
                <div className="kpi-value">{card.value}</div>
                <div className="kpi-sub">{card.sub}</div>
              </div>
              <div className={`kpi-icon ${card.tone}`}>
                <Icon size={20} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Charts Row */}
      <div className="grid-2-1">
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Stock Movement Activity (14 Days)</h3>
              <p>Inbound receipts vs. outbound dispatches and adjustments</p>
            </div>
          </div>
          <div className="card-body" style={{ height: 300 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data?.movementSeries || []} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="inGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="outGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0f172a" stopOpacity={0.14} />
                    <stop offset="95%" stopColor="#0f172a" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11.5, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11.5, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{ borderRadius: 10, border: '1px solid #e2e8f0', boxShadow: '0 8px 20px rgba(15,23,42,0.08)' }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area type="monotone" dataKey="inbound" name="Goods In" stroke="#2563eb" strokeWidth={2.2} fill="url(#inGrad)" />
                <Area type="monotone" dataKey="outbound" name="Goods Out" stroke="#334155" strokeWidth={2.2} fill="url(#outGrad)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3>Inventory Value by Category</h3>
              <p>Cost valuation across product groups (USD)</p>
            </div>
          </div>
          <div className="card-body" style={{ height: 300 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={(data?.categoryBreakdown || []).slice(0, 6)}
                layout="vertical"
                margin={{ top: 5, right: 18, left: 10, bottom: 5 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  dataKey="name"
                  type="category"
                  width={118}
                  tick={{ fontSize: 11, fill: '#334155' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip formatter={(v) => formatMoney(v)} />
                <Bar dataKey="value" name="Valuation" fill="#1d4ed8" radius={[0, 5, 5, 0]} barSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Warehouse Performance & Active Alerts */}
      <div className="grid-2-1">
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Warehouse Performance Statistics</h3>
              <p>Capacity utilization, stock value, and throughput per location</p>
            </div>
            <Link to="/partners" className="btn btn-ghost btn-sm">
              Manage Sites <ArrowUpRight size={14} />
            </Link>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Warehouse</th>
                  <th>Manager</th>
                  <th>Units On Hand</th>
                  <th>Utilization</th>
                  <th>GRNs</th>
                  <th>Dispatches</th>
                  <th>Stock Value</th>
                </tr>
              </thead>
              <tbody>
                {(data?.warehouseStats || []).map((w) => (
                  <tr key={w.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                        <div className="kpi-icon blue" style={{ width: 32, height: 32, borderRadius: 7 }}>
                          <Warehouse size={15} />
                        </div>
                        <div>
                          <strong style={{ display: 'block', fontSize: 13 }}>{w.name}</strong>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{w.code}</span>
                        </div>
                      </div>
                    </td>
                    <td>{w.manager_name || '—'}</td>
                    <td className="tabular"><strong>{formatNumber(w.stock_qty)}</strong></td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div className="progress" style={{ flex: 1 }}>
                          <div
                            className={`progress-fill ${w.utilization_pct > 85 ? 'full' : w.utilization_pct > 65 ? 'high' : ''}`}
                            style={{ width: `${w.utilization_pct}%` }}
                          />
                        </div>
                        <span className="tabular" style={{ fontSize: 11.5, fontWeight: 600 }}>{w.utilization_pct}%</span>
                      </div>
                    </td>
                    <td className="tabular">{w.grn_count}</td>
                    <td className="tabular">{w.dispatch_count}</td>
                    <td className="tabular"><strong>{formatMoney(w.stock_value)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3>Priority Stock Alerts</h3>
              <p>{k.activeAlerts} active unacknowledged alert(s)</p>
            </div>
            <Link to="/alerts" className="btn btn-ghost btn-sm">
              View All <ArrowUpRight size={14} />
            </Link>
          </div>
          <div className="card-body" style={{ padding: '8px 18px' }}>
            {(data?.topAlerts || []).length === 0 ? (
              <div className="empty-state" style={{ padding: 28 }}>
                <CheckCircle2 size={28} color="#059669" />
                <p>All stock levels are healthy.</p>
              </div>
            ) : (
              (data?.topAlerts || []).map((a) => (
                <div
                  key={a.id}
                  style={{
                    display: 'flex', alignItems: 'flex-start', gap: 10, padding: '11px 0',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  {a.severity === 'critical'
                    ? <XCircle size={17} color="#dc2626" style={{ flexShrink: 0, marginTop: 2 }} />
                    : <AlertTriangle size={17} color="#d97706" style={{ flexShrink: 0, marginTop: 2 }} />}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--slate-900)' }}>{a.message}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                      <span className={`badge ${a.severity === 'critical' ? 'badge-danger' : 'badge-warning'}`} style={{ padding: '1px 7px', fontSize: 10 }}>
                        {a.alert_type.replace('_', ' ').toUpperCase()}
                      </span>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recent Activities */}
      <div className="card">
        <div className="card-header">
          <div>
            <h3>Recent Warehouse Activities</h3>
            <p>Latest audited receipts, dispatches, transfers, and stock adjustments</p>
          </div>
          <Link to="/movements" className="btn btn-ghost btn-sm">
            Full Ledger <ArrowUpRight size={14} />
          </Link>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Timestamp</th>
                <th>Reference</th>
                <th>Type</th>
                <th>Product</th>
                <th>Warehouse</th>
                <th>Qty Change</th>
                <th>Balance</th>
                <th>Employee</th>
              </tr>
            </thead>
            <tbody>
              {(data?.recentActivities || []).map((m) => (
                <tr key={m.id}>
                  <td style={{ whiteSpace: 'nowrap', fontSize: 12, color: 'var(--text-muted)' }}>{formatDateTime(m.created_at)}</td>
                  <td className="mono">{m.reference_no}</td>
                  <td><span className={`badge ${moveBadge(m.movement_type)}`}>{m.movement_type.replace('_', ' ')}</span></td>
                  <td>
                    <strong>{m.product_name}</strong>
                    <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{m.sku}</div>
                  </td>
                  <td>{m.warehouse_name}</td>
                  <td className="tabular" style={{ fontWeight: 700, color: m.quantity_change > 0 ? 'var(--success)' : 'var(--danger)' }}>
                    {m.quantity_change > 0 ? `+${m.quantity_change}` : m.quantity_change}
                  </td>
                  <td className="tabular">{m.previous_balance} → <strong>{m.new_balance}</strong></td>
                  <td>{m.user_name || 'System'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
