import React, { useEffect, useState, useCallback } from 'react';
import { BarChart3, Download, FileSpreadsheet, Filter, RefreshCw } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportToExcel, exportToPDF } from '../utils/exportUtils';

const REPORT_TYPES = [
  { id: 'daily_activity', label: 'Daily Warehouse Activity' },
  { id: 'inventory_periodic', label: 'Weekly & Monthly Inventory' },
  { id: 'receiving', label: 'Goods Receiving (GRN)' },
  { id: 'dispatch', label: 'Goods Dispatch' },
  { id: 'stock_movement', label: 'Stock Movement Ledger' },
  { id: 'low_stock', label: 'Low-Stock Report' },
  { id: 'out_of_stock', label: 'Out-of-Stock Report' },
  { id: 'damaged_expired', label: 'Damaged, Expired & Missing' },
  { id: 'inventory_valuation', label: 'Inventory Valuation' },
  { id: 'turnover', label: 'Movement & Turnover' },
  { id: 'employee_performance', label: 'Employee Performance' },
  { id: 'warehouse_productivity', label: 'Warehouse Productivity' },
];

export default function ReportsPage() {
  const { warehouses } = useAuth();
  const toast = useToast();
  const [reportType, setReportType] = useState('inventory_valuation');
  const [filters, setFilters] = useState({ date_from: '', date_to: '', warehouse_id: '', category_id: '', supplier_id: '', user_id: '', product_id: '' });
  const [meta, setMeta] = useState({ categories: [], suppliers: [], products: [], employees: [] });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get('/api/categories'),
      api.get('/api/suppliers'),
      api.get('/api/products'),
      api.get('/api/employees').catch(() => []),
    ]).then(([categories, suppliers, products, employees]) => {
      setMeta({ categories, suppliers, products, employees });
    }).catch(() => {});
  }, []);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => { if (v) qs.set(k, v); });
      const res = await api.get(`/api/reports/${reportType}?${qs.toString()}`);
      setReport(res);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [reportType, filters, toast]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const handleExcel = () => {
    if (!report) return;
    exportToExcel(`smartwms-${reportType}-${new Date().toISOString().slice(0, 10)}`, report.title, report.columns, report.rows);
    toast.success(`${report.title} downloaded as Excel.`);
  };

  const handlePDF = () => {
    if (!report) return;
    const summaryEntries = Object.entries(report.summary || {}).map(([k, v]) => [k.replace(/([A-Z])/g, ' $1'), v]);
    exportToPDF(`smartwms-${reportType}`, report.title, report.columns, report.rows, summaryEntries);
    toast.success(`${report.title} downloaded as PDF.`);
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Warehouse Performance Reports & Analytics</h1>
          <p>Filterable operational, financial, turnover, and productivity reports with PDF & Excel exports.</p>
        </div>
        <div className="header-actions">
          <button type="button" className="btn btn-secondary" onClick={fetchReport}><RefreshCw size={15} /> Refresh</button>
          <button type="button" className="btn btn-secondary" onClick={handleExcel}><FileSpreadsheet size={15} /> Export Excel</button>
          <button type="button" className="btn btn-primary" onClick={handlePDF}><Download size={15} /> Export PDF</button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '250px minmax(0, 1fr)', gap: 18, alignItems: 'start' }} className="reports-grid">
        {/* Report Selector Sidebar */}
        <div className="card">
          <div className="card-header"><h3>Report Library (12)</h3></div>
          <div style={{ padding: 8, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {REPORT_TYPES.map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => setReportType(rt.id)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left',
                  padding: '8.5px 11px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12.5,
                  fontWeight: reportType === rt.id ? 700 : 500,
                  background: reportType === rt.id ? 'var(--blue-50)' : 'transparent',
                  color: reportType === rt.id ? 'var(--blue-700)' : 'var(--slate-700)',
                }}
              >
                <BarChart3 size={14} /> {rt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Report Viewer */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          {/* Filters Bar */}
          <div className="card">
            <div className="card-body" style={{ padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700, color: 'var(--slate-600)', marginBottom: 10, textTransform: 'uppercase' }}>
                <Filter size={13} /> Filter Parameters
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10 }}>
                <input type="date" className="form-control" style={{ height: 34, fontSize: 12 }} value={filters.date_from} onChange={(e) => setFilters({ ...filters, date_from: e.target.value })} title="From Date" />
                <input type="date" className="form-control" style={{ height: 34, fontSize: 12 }} value={filters.date_to} onChange={(e) => setFilters({ ...filters, date_to: e.target.value })} title="To Date" />
                <select className="form-control" style={{ height: 34, fontSize: 12 }} value={filters.warehouse_id} onChange={(e) => setFilters({ ...filters, warehouse_id: e.target.value })}>
                  <option value="">All Warehouses</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
                <select className="form-control" style={{ height: 34, fontSize: 12 }} value={filters.category_id} onChange={(e) => setFilters({ ...filters, category_id: e.target.value })}>
                  <option value="">All Categories</option>
                  {meta.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <select className="form-control" style={{ height: 34, fontSize: 12 }} value={filters.supplier_id} onChange={(e) => setFilters({ ...filters, supplier_id: e.target.value })}>
                  <option value="">All Suppliers</option>
                  {meta.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <select className="form-control" style={{ height: 34, fontSize: 12 }} value={filters.user_id} onChange={(e) => setFilters({ ...filters, user_id: e.target.value })}>
                  <option value="">All Employees</option>
                  {meta.employees.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
                </select>
              </div>
            </div>
          </div>

          {/* Summary Strip */}
          {report?.summary && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
              {Object.entries(report.summary).map(([k, v]) => (
                <div className="kpi-card" key={k} style={{ padding: '14px 16px' }}>
                  <div>
                    <div className="kpi-label">{k.replace(/([A-Z])/g, ' $1')}</div>
                    <div className="kpi-value" style={{ fontSize: 22 }}>
                      {k.toLowerCase().includes('value') || k.toLowerCase().includes('cost')
                        ? `$${Number(v).toLocaleString()}`
                        : Number(v).toLocaleString()}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Data Table */}
          <div className="card">
            <div className="card-header">
              <div>
                <h3>{report?.title || 'Report'}</h3>
                <p>{report ? `${report.rows.length} record(s) matched` : ''}</p>
              </div>
            </div>
            <div className="table-wrap">
              {loading ? <div className="empty-state"><div className="spinner" /></div> : !report || report.rows.length === 0 ? (
                <div className="empty-state"><BarChart3 size={30} /><p>No records match the selected filter criteria.</p></div>
              ) : (
                <table>
                  <thead>
                    <tr>{report.columns.map((c) => <th key={c.key}>{c.label}</th>)}</tr>
                  </thead>
                  <tbody>
                    {report.rows.map((row, idx) => (
                      <tr key={idx}>
                        {report.columns.map((c) => (
                          <td key={c.key} className="tabular">{row[c.key] ?? '—'}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        @media (max-width: 900px) {
          .reports-grid { grid-template-columns: 1fr !important; }
        }
      `}</style>
    </div>
  );
}
