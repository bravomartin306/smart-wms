import React, { useEffect, useState, useCallback } from 'react';
import {
  Plus, Search, Printer, Download, FileSpreadsheet, Edit2, Trash2, QrCode,
  Package, MapPin, AlertTriangle, XCircle,
} from 'lucide-react';
import { api, formatMoney, formatDate } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { exportToExcel, exportToPDF } from '../utils/exportUtils';
import Modal from '../components/Modal';
import { BarcodeSvg, QrCodeImg } from '../components/BarcodeDisplay';

const EMPTY_FORM = {
  name: '', description: '', sku: '', barcode: '', category_id: '', supplier_id: '',
  unit_of_measure: 'unit', purchase_price: '', selling_price: '',
  min_stock_level: 10, reorder_quantity: 50, shelf_location: 'A-01-01',
  expiry_date: '', initial_quantity: 0, warehouse_id: '',
};

export default function InventoryPage() {
  const { selectedWarehouseId, warehouses, hasPerm, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [imageFile, setImageFile] = useState(null);
  const [saving, setSaving] = useState(false);

  const [labelModal, setLabelModal] = useState(null); // single product or array for sheet
  const [detailProduct, setDetailProduct] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (selectedWarehouseId) qs.set('warehouse_id', selectedWarehouseId);
      if (search) qs.set('search', search);
      if (categoryFilter) qs.set('category_id', categoryFilter);
      if (statusFilter) qs.set('status', statusFilter);

      const [prods, cats, sups] = await Promise.all([
        api.get(`/api/products?${qs.toString()}`),
        api.get('/api/categories'),
        api.get('/api/suppliers'),
      ]);
      setProducts(prods);
      setCategories(cats);
      setSuppliers(sups);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [selectedWarehouseId, search, categoryFilter, statusFilter, toast]);

  useEffect(() => {
    const t = setTimeout(loadData, 180);
    return () => clearTimeout(t);
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      ...EMPTY_FORM,
      category_id: categories[0]?.id ? String(categories[0].id) : '',
      supplier_id: suppliers[0]?.id ? String(suppliers[0].id) : '',
      warehouse_id: selectedWarehouseId || (warehouses[0]?.id ? String(warehouses[0].id) : ''),
    });
    setImageFile(null);
    setModalOpen(true);
  };

  const openEdit = (p) => {
    setEditing(p);
    setForm({
      name: p.name, description: p.description || '', sku: p.sku, barcode: p.barcode,
      category_id: String(p.category_id || ''), supplier_id: String(p.supplier_id || ''),
      unit_of_measure: p.unit_of_measure, purchase_price: p.purchase_price, selling_price: p.selling_price,
      min_stock_level: p.min_stock_level, reorder_quantity: p.reorder_quantity,
      shelf_location: p.shelf_location || '', expiry_date: p.expiry_date || '',
      initial_quantity: 0, warehouse_id: '',
    });
    setImageFile(null);
    setModalOpen(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, v ?? ''));
      if (imageFile) fd.append('image', imageFile);

      if (editing) {
        await api.put(`/api/products/${editing.id}`, fd);
        toast.success('Product updated successfully.');
      } else {
        await api.post('/api/products', fd);
        toast.success('New product created with unique barcode & QR code.');
      }
      setModalOpen(false);
      loadData();
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p) => {
    if (!window.confirm(`Archive product "${p.name}" (${p.sku})? Transaction history will be preserved.`)) return;
    try {
      await api.del(`/api/products/${p.id}`);
      toast.success('Product archived.');
      loadData();
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openDetails = async (p) => {
    try {
      const detail = await api.get(`/api/products/${p.id}`);
      setDetailProduct(detail);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const exportCols = [
    { key: 'product_code', label: 'Product ID' },
    { key: 'sku', label: 'SKU' },
    { key: 'barcode', label: 'Barcode' },
    { key: 'name', label: 'Product Name' },
    { key: 'category_name', label: 'Category' },
    { key: 'supplier_name', label: 'Supplier' },
    { key: 'shelf_location', label: 'Shelf Bin' },
    { key: 'stock_qty', label: 'Stock Qty' },
    { key: 'min_stock_level', label: 'Min Level' },
    { key: 'purchase_price', label: 'Cost ($)' },
    { key: 'selling_price', label: 'Price ($)' },
    { key: 'expiry_date', label: 'Expiry Date' },
  ];

  const handleExportExcel = () => {
    exportToExcel(`smartwms-inventory-${new Date().toISOString().slice(0, 10)}`, 'Inventory', exportCols, products);
    toast.success('Inventory exported to Excel (.xlsx)');
  };

  const handleExportPDF = () => {
    const totalVal = products.reduce((s, p) => s + p.stock_value, 0);
    exportToPDF('smartwms-inventory', 'Digital Inventory Catalog', exportCols, products, [
      ['Total SKUs', products.length],
      ['Total Units', products.reduce((s, p) => s + p.stock_qty, 0)],
      ['Cost Valuation', formatMoney(totalVal)],
    ]);
    toast.success('Inventory exported to PDF.');
  };

  const statusBadge = (st) => {
    if (st === 'out_of_stock') return <span className="badge badge-danger"><XCircle size={12} /> Out of Stock</span>;
    if (st === 'low_stock') return <span className="badge badge-warning"><AlertTriangle size={12} /> Low Stock</span>;
    return <span className="badge badge-success">In Stock</span>;
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Digital Inventory Management</h1>
          <p>Manage SKUs, barcodes, QR codes, storage locations, suppliers, expiry dates, and stock levels.</p>
        </div>
        <div className="header-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setLabelModal(products.slice(0, 12))}>
            <Printer size={15} /> Print Labels
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleExportExcel}>
            <FileSpreadsheet size={15} /> Excel
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleExportPDF}>
            <Download size={15} /> PDF
          </button>
          {hasPerm('inventory:write') && (
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={16} /> Add Product
            </button>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-body" style={{ paddingBottom: 0 }}>
          <div className="toolbar">
            <div className="search-box">
              <Search size={16} />
              <input
                type="text"
                placeholder="Search by name, SKU, barcode, or shelf location..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select className="form-control" style={{ width: 'auto', minWidth: 165 }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              <option value="">All Categories</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>

            <select className="form-control" style={{ width: 'auto', minWidth: 150 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">All Stock Status</option>
              <option value="in_stock">In Stock</option>
              <option value="low_stock">Low Stock</option>
              <option value="out_of_stock">Out of Stock</option>
            </select>
          </div>
        </div>

        <div className="table-wrap">
          {loading ? (
            <div className="empty-state"><div className="spinner" /></div>
          ) : products.length === 0 ? (
            <div className="empty-state">
              <Package size={34} />
              <p>No products match your filters.</p>
            </div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU / Barcode</th>
                  <th>Category</th>
                  <th>Shelf Bin</th>
                  <th>Stock</th>
                  <th>Min</th>
                  <th>Cost / Price</th>
                  <th>Expiry</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => {
                  const isExpiring = p.expiry_date && (new Date(p.expiry_date) - new Date()) / (1000 * 60 * 60 * 24) <= 45;
                  return (
                    <tr key={p.id}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                          {p.image_url ? (
                            <img src={p.image_url} alt={p.name} className="prod-thumb" />
                          ) : (
                            <div className="prod-thumb"><Package size={17} /></div>
                          )}
                          <div>
                            <button
                              type="button"
                              onClick={() => openDetails(p)}
                              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 700, color: 'var(--slate-900)', textAlign: 'left' }}
                            >
                              {p.name}
                            </button>
                            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{p.supplier_name || 'No supplier'}</div>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="mono" style={{ fontWeight: 600 }}>{p.sku}</div>
                        <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.barcode}</div>
                      </td>
                      <td><span className="badge badge-slate">{p.category_name}</span></td>
                      <td>
                        <span className="mono" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                          <MapPin size={12} color="#2563eb" /> {p.shelf_location || '—'}
                        </span>
                      </td>
                      <td className="tabular">
                        <strong style={{ fontSize: 14 }}>{p.stock_qty}</strong>{' '}
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{p.unit_of_measure}</span>
                      </td>
                      <td className="tabular" style={{ color: 'var(--text-muted)' }}>{p.min_stock_level}</td>
                      <td className="tabular">
                        <div style={{ fontSize: 12 }}>{formatMoney(p.purchase_price)}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--success)', fontWeight: 600 }}>{formatMoney(p.selling_price)}</div>
                      </td>
                      <td style={{ fontSize: 12, color: isExpiring ? 'var(--danger)' : 'var(--text-muted)', fontWeight: isExpiring ? 600 : 400 }}>
                        {p.expiry_date ? formatDate(p.expiry_date) : '—'}
                      </td>
                      <td>{statusBadge(p.stock_status)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <button type="button" className="btn-icon" title="Barcode & QR Label" onClick={() => setLabelModal([p])}>
                          <QrCode size={15} />
                        </button>
                        {hasPerm('inventory:write') && (
                          <>
                            <button type="button" className="btn-icon" title="Edit Product" onClick={() => openEdit(p)}>
                              <Edit2 size={15} />
                            </button>
                            <button type="button" className="btn-icon danger" title="Archive Product" onClick={() => handleDelete(p)}>
                              <Trash2 size={15} />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Add / Edit Product Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Product — ${editing.sku}` : 'Add New Product'}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" form="product-form" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving...' : editing ? 'Update Product' : 'Create Product'}
            </button>
          </>
        }
      >
        <form id="product-form" onSubmit={handleSave} className="form-grid">
          <div className="form-group full">
            <label>Product Name *</label>
            <input className="form-control" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Wireless 2D Barcode Scanner" />
          </div>
          <div className="form-group full">
            <label>Description</label>
            <textarea className="form-control" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Technical specifications or handling notes" />
          </div>
          <div className="form-group">
            <label>SKU (leave blank to auto-generate)</label>
            <input className="form-control mono" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="ELC-SCN-999" />
          </div>
          <div className="form-group">
            <label>Barcode (leave blank to auto-generate EAN-13)</label>
            <input className="form-control mono" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="Auto-generated unique barcode" />
          </div>
          <div className="form-group">
            <label>Category *</label>
            <select className="form-control" required value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
              <option value="">Select category...</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Primary Supplier</label>
            <select className="form-control" value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
              <option value="">None</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Unit of Measure</label>
            <select className="form-control" value={form.unit_of_measure} onChange={(e) => setForm({ ...form, unit_of_measure: e.target.value })}>
              {['unit', 'pcs', 'box', 'pack', 'bundle', 'roll', 'kit', 'pair', 'can', 'jug', 'kg', 'pallet', 'panel'].map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label>Shelf / Bin Location</label>
            <input className="form-control mono" value={form.shelf_location} onChange={(e) => setForm({ ...form, shelf_location: e.target.value })} placeholder="e.g. A-01-02" />
          </div>
          <div className="form-group">
            <label>Purchase Price ($)</label>
            <input type="number" step="0.01" min="0" className="form-control" required value={form.purchase_price} onChange={(e) => setForm({ ...form, purchase_price: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Selling Price ($)</label>
            <input type="number" step="0.01" min="0" className="form-control" required value={form.selling_price} onChange={(e) => setForm({ ...form, selling_price: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Minimum Stock Alert Level</label>
            <input type="number" min="0" className="form-control" value={form.min_stock_level} onChange={(e) => setForm({ ...form, min_stock_level: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Reorder Quantity</label>
            <input type="number" min="1" className="form-control" value={form.reorder_quantity} onChange={(e) => setForm({ ...form, reorder_quantity: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Expiry Date (if applicable)</label>
            <input type="date" className="form-control" value={form.expiry_date} onChange={(e) => setForm({ ...form, expiry_date: e.target.value })} />
          </div>
          <div className="form-group">
            <label>Product Image</label>
            <input type="file" accept="image/*" className="form-control" style={{ paddingTop: 7 }} onChange={(e) => setImageFile(e.target.files?.[0] || null)} />
          </div>
          {!editing && (
            <>
              <div className="form-group">
                <label>Opening Stock Quantity</label>
                <input type="number" min="0" className="form-control" value={form.initial_quantity} onChange={(e) => setForm({ ...form, initial_quantity: e.target.value })} />
              </div>
              <div className="form-group">
                <label>Opening Stock Warehouse</label>
                <select className="form-control" value={form.warehouse_id} onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })}>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                </select>
              </div>
            </>
          )}
        </form>
      </Modal>

      {/* Printable Barcode & QR Label Modal */}
      <Modal
        open={!!labelModal}
        onClose={() => setLabelModal(null)}
        title="Printable Barcode & QR Labels"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setLabelModal(null)}>Close</button>
            <button type="button" className="btn btn-primary" onClick={() => window.print()}>
              <Printer size={15} /> Print Labels
            </button>
          </>
        }
      >
        <div className="label-sheet">
          {(labelModal || []).map((p) => (
            <div className="barcode-label-card" key={p.id}>
              <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--blue-700)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                SmartWMS • {p.shelf_location}
              </div>
              <div style={{ fontWeight: 700, fontSize: 12.5, margin: '4px 0 2px', color: 'var(--slate-900)' }}>{p.name}</div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--slate-600)', marginBottom: 6 }}>{p.sku}</div>
              <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}>
                <BarcodeSvg value={p.barcode} height={42} width={1.45} />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, paddingTop: 6, borderTop: '1px solid var(--slate-200)' }}>
                <QrCodeImg value={p.qr_code} size={56} />
                <div style={{ textAlign: 'left', fontSize: 10.5, color: 'var(--slate-600)' }}>
                  <div><strong>ID:</strong> {p.product_code}</div>
                  <div><strong>Price:</strong> {formatMoney(p.selling_price)}</div>
                  <div><strong>UoM:</strong> {p.unit_of_measure}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Modal>

      {/* Product Detail Drawer/Modal */}
      <Modal
        open={!!detailProduct}
        onClose={() => setDetailProduct(null)}
        title={detailProduct ? `${detailProduct.name} (${detailProduct.sku})` : ''}
        size="lg"
      >
        {detailProduct && (
          <div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 16, marginBottom: 18, alignItems: 'center' }}>
              <div>
                <p style={{ color: 'var(--text-secondary)', marginBottom: 10 }}>{detailProduct.description || 'No description provided.'}</p>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12.5 }}>
                  <span className="badge badge-info">ID: {detailProduct.product_code}</span>
                  <span className="badge badge-slate">Bin: {detailProduct.shelf_location}</span>
                  <span className="badge badge-slate">Cost: {formatMoney(detailProduct.purchase_price)}</span>
                  <span className="badge badge-success">Retail: {formatMoney(detailProduct.selling_price)}</span>
                </div>
              </div>
              <QrCodeImg value={detailProduct.qr_code} size={88} />
            </div>

            <h4 style={{ fontSize: 13, marginBottom: 8 }}>Warehouse Stock Distribution</h4>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10, marginBottom: 18 }}>
              {(detailProduct.warehouseStock || []).map((w) => (
                <div key={w.warehouse_id} style={{ border: '1px solid var(--border-light)', borderRadius: 9, padding: 12, background: 'var(--slate-50)' }}>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>{w.name}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, marginTop: 4 }} className="tabular">{w.quantity}</div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--slate-500)' }}>Bin: {w.shelf_location}</div>
                </div>
              ))}
            </div>

            <h4 style={{ fontSize: 13, marginBottom: 8 }}>Recent Stock Movement Ledger</h4>
            <div className="table-wrap" style={{ border: '1px solid var(--border-light)', borderRadius: 8 }}>
              <table>
                <thead>
                  <tr><th>Date</th><th>Ref</th><th>Type</th><th>Warehouse</th><th>Change</th><th>Balance</th><th>By</th></tr>
                </thead>
                <tbody>
                  {(detailProduct.movements || []).map((m) => (
                    <tr key={m.id}>
                      <td style={{ fontSize: 11.5 }}>{m.created_at}</td>
                      <td className="mono">{m.reference_no}</td>
                      <td><span className="badge badge-slate">{m.movement_type}</span></td>
                      <td>{m.warehouse_name}</td>
                      <td className="tabular" style={{ fontWeight: 700, color: m.quantity_change > 0 ? 'var(--success)' : 'var(--danger)' }}>
                        {m.quantity_change > 0 ? `+${m.quantity_change}` : m.quantity_change}
                      </td>
                      <td className="tabular">{m.new_balance}</td>
                      <td>{m.user_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
