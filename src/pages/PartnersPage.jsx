import React, { useEffect, useState, useCallback } from 'react';
import { Building2, Users, Warehouse, Tags, ShoppingCart, Plus } from 'lucide-react';
import { api, formatMoney, formatDate } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import Modal from '../components/Modal';

export default function PartnersPage() {
  const { hasPerm, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState('suppliers');
  const [suppliers, setSuppliers] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [categories, setCategories] = useState([]);
  const [pos, setPos] = useState([]);
  const [products, setProducts] = useState([]);
  const [modal, setModal] = useState(null); // { type, form }

  const loadData = useCallback(async () => {
    try {
      const [s, c, w, cat, po, pr] = await Promise.all([
        api.get('/api/suppliers'),
        api.get('/api/customers'),
        api.get('/api/warehouses'),
        api.get('/api/categories'),
        api.get('/api/purchase-orders').catch(() => []),
        api.get('/api/products'),
      ]);
      setSuppliers(s);
      setCustomers(c);
      setWarehouses(w);
      setCategories(cat);
      setPos(po);
      setProducts(pr);
    } catch (err) {
      toast.error(err.message);
    }
  }, [toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleCreate = async (e) => {
    e.preventDefault();
    const { type, form } = modal;
    try {
      if (type === 'supplier') await api.post('/api/suppliers', form);
      if (type === 'customer') await api.post('/api/customers', form);
      if (type === 'warehouse') await api.post('/api/warehouses', { ...form, capacity: Number(form.capacity || 10000) });
      if (type === 'category') await api.post('/api/categories', form);
      if (type === 'po') {
        const prod = products.find((p) => String(p.id) === String(form.product_id));
        await api.post('/api/purchase-orders', {
          supplier_id: Number(form.supplier_id),
          warehouse_id: Number(form.warehouse_id),
          expected_date: form.expected_date,
          notes: form.notes,
          items: [{ product_id: Number(form.product_id), ordered_qty: Number(form.ordered_qty), unit_price: Number(prod?.purchase_price || 0) }],
        });
      }
      toast.success('Record created successfully.');
      setModal(null);
      loadData();
      refreshGlobalMeta();
    } catch (err) { toast.error(err.message); }
  };

  const openAdd = () => {
    if (tab === 'suppliers') setModal({ type: 'supplier', title: 'Add Supplier', form: { name: '', contact_person: '', email: '', phone: '', address: '', tax_pin: '', lead_time_days: 5 } });
    if (tab === 'customers') setModal({ type: 'customer', title: 'Add Customer', form: { name: '', contact_person: '', email: '', phone: '', address: '', city: '', customer_type: 'Wholesale' } });
    if (tab === 'warehouses') setModal({ type: 'warehouse', title: 'Add Warehouse Location', form: { name: '', location: '', address: '', manager_name: '', phone: '', capacity: 12000 } });
    if (tab === 'categories') setModal({ type: 'category', title: 'Add Product Category', form: { name: '', description: '' } });
    if (tab === 'pos') setModal({ type: 'po', title: 'Create Purchase Order', form: { supplier_id: String(suppliers[0]?.id || ''), warehouse_id: String(warehouses[0]?.id || ''), product_id: String(products[0]?.id || ''), ordered_qty: 25, expected_date: '', notes: '' } });
  };

  const f = (k, val) => setModal((m) => ({ ...m, form: { ...m.form, [k]: val } }));

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Partners, Purchase Orders & Warehouses</h1>
          <p>Manage suppliers, customers, multi-warehouse sites, product categories, and procurement POs.</p>
        </div>
        {hasPerm('partners:write', 'po:write', 'warehouses:write') && (
          <button type="button" className="btn btn-primary" onClick={openAdd}>
            <Plus size={16} /> Add {tab === 'pos' ? 'Purchase Order' : tab.slice(0, -1)}
          </button>
        )}
      </div>

      <div className="tabs">
        <button type="button" className={`tab-btn ${tab === 'suppliers' ? 'active' : ''}`} onClick={() => setTab('suppliers')}><Building2 size={15} /> Suppliers ({suppliers.length})</button>
        <button type="button" className={`tab-btn ${tab === 'customers' ? 'active' : ''}`} onClick={() => setTab('customers')}><Users size={15} /> Customers ({customers.length})</button>
        <button type="button" className={`tab-btn ${tab === 'warehouses' ? 'active' : ''}`} onClick={() => setTab('warehouses')}><Warehouse size={15} /> Warehouses ({warehouses.length})</button>
        <button type="button" className={`tab-btn ${tab === 'categories' ? 'active' : ''}`} onClick={() => setTab('categories')}><Tags size={15} /> Categories ({categories.length})</button>
        <button type="button" className={`tab-btn ${tab === 'pos' ? 'active' : ''}`} onClick={() => setTab('pos')}><ShoppingCart size={15} /> Purchase Orders ({pos.length})</button>
      </div>

      <div className="card">
        <div className="table-wrap">
          {tab === 'suppliers' && (
            <table>
              <thead><tr><th>Code</th><th>Supplier Name</th><th>Contact</th><th>Phone / Email</th><th>Lead Time</th><th>Products</th><th>POs</th></tr></thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.id}>
                    <td className="mono">{s.code}</td>
                    <td><strong>{s.name}</strong><div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{s.address}</div></td>
                    <td>{s.contact_person}</td>
                    <td style={{ fontSize: 12 }}><div>{s.phone}</div><div style={{ color: 'var(--text-muted)' }}>{s.email}</div></td>
                    <td className="tabular">{s.lead_time_days} days</td>
                    <td className="tabular">{s.product_count}</td>
                    <td className="tabular">{s.po_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'customers' && (
            <table>
              <thead><tr><th>Code</th><th>Customer Name</th><th>Type</th><th>City / Address</th><th>Contact</th><th>Orders</th><th>Lifetime Value</th></tr></thead>
              <tbody>
                {customers.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.code}</td>
                    <td><strong>{c.name}</strong></td>
                    <td><span className="badge badge-info">{c.customer_type}</span></td>
                    <td style={{ fontSize: 12 }}>{c.city}<div style={{ color: 'var(--text-muted)' }}>{c.address}</div></td>
                    <td style={{ fontSize: 12 }}>{c.contact_person}<div style={{ color: 'var(--text-muted)' }}>{c.phone}</div></td>
                    <td className="tabular">{c.dispatch_count}</td>
                    <td className="tabular"><strong>{formatMoney(c.lifetime_value)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'warehouses' && (
            <table>
              <thead><tr><th>Code</th><th>Warehouse</th><th>Location</th><th>Manager</th><th>Stock / Capacity</th><th>Utilization</th><th>SKUs</th></tr></thead>
              <tbody>
                {warehouses.map((w) => (
                  <tr key={w.id}>
                    <td className="mono">{w.code}</td>
                    <td><strong>{w.name}</strong><div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{w.address}</div></td>
                    <td>{w.location}</td>
                    <td>{w.manager_name}</td>
                    <td className="tabular"><strong>{w.current_stock}</strong> / {w.capacity}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <div className="progress"><div className="progress-fill" style={{ width: `${w.utilization_pct}%` }} /></div>
                        <span className="tabular" style={{ fontSize: 12 }}>{w.utilization_pct}%</span>
                      </div>
                    </td>
                    <td className="tabular">{w.active_skus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'categories' && (
            <table>
              <thead><tr><th>Code</th><th>Category Name</th><th>Description</th><th>Active Products</th></tr></thead>
              <tbody>
                {categories.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.code}</td>
                    <td><strong>{c.name}</strong></td>
                    <td style={{ color: 'var(--text-secondary)' }}>{c.description}</td>
                    <td className="tabular"><strong>{c.product_count}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {tab === 'pos' && (
            <table>
              <thead><tr><th>PO #</th><th>Order Date</th><th>Expected</th><th>Supplier</th><th>Warehouse</th><th>Items</th><th>Total</th><th>Status</th></tr></thead>
              <tbody>
                {pos.map((po) => (
                  <tr key={po.id}>
                    <td className="mono" style={{ fontWeight: 700 }}>{po.po_number}</td>
                    <td>{formatDate(po.order_date)}</td>
                    <td>{formatDate(po.expected_date)}</td>
                    <td><strong>{po.supplier_name}</strong></td>
                    <td>{po.warehouse_name}</td>
                    <td style={{ fontSize: 12 }}>{(po.items || []).map((i) => `${i.sku} (${i.received_qty}/${i.ordered_qty})`).join(', ')}</td>
                    <td className="tabular"><strong>{formatMoney(po.total_amount)}</strong></td>
                    <td><span className={`badge ${po.status === 'Received' ? 'badge-success' : po.status === 'Partial' ? 'badge-info' : 'badge-warning'}`}>{po.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <Modal
        open={!!modal}
        onClose={() => setModal(null)}
        title={modal?.title || ''}
        footer={<><button type="button" className="btn btn-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" form="partner-form" className="btn btn-primary">Save</button></>}
      >
        {modal && (
          <form id="partner-form" onSubmit={handleCreate} className="form-grid">
            {modal.type === 'supplier' && (
              <>
                <div className="form-group full"><label>Company Name *</label><input className="form-control" required value={modal.form.name} onChange={(e) => f('name', e.target.value)} /></div>
                <div className="form-group"><label>Contact Person</label><input className="form-control" value={modal.form.contact_person} onChange={(e) => f('contact_person', e.target.value)} /></div>
                <div className="form-group"><label>Phone</label><input className="form-control" value={modal.form.phone} onChange={(e) => f('phone', e.target.value)} /></div>
                <div className="form-group"><label>Email</label><input type="email" className="form-control" value={modal.form.email} onChange={(e) => f('email', e.target.value)} /></div>
                <div className="form-group"><label>Lead Time (Days)</label><input type="number" className="form-control" value={modal.form.lead_time_days} onChange={(e) => f('lead_time_days', e.target.value)} /></div>
                <div className="form-group full"><label>Address</label><input className="form-control" value={modal.form.address} onChange={(e) => f('address', e.target.value)} /></div>
              </>
            )}
            {modal.type === 'customer' && (
              <>
                <div className="form-group full"><label>Customer Name *</label><input className="form-control" required value={modal.form.name} onChange={(e) => f('name', e.target.value)} /></div>
                <div className="form-group"><label>Type</label><select className="form-control" value={modal.form.customer_type} onChange={(e) => f('customer_type', e.target.value)}>{['Wholesale', 'Retail Chain', 'Manufacturer', 'Enterprise', 'Healthcare', 'Contractor'].map((t) => <option key={t}>{t}</option>)}</select></div>
                <div className="form-group"><label>City</label><input className="form-control" value={modal.form.city} onChange={(e) => f('city', e.target.value)} /></div>
                <div className="form-group"><label>Contact Person</label><input className="form-control" value={modal.form.contact_person} onChange={(e) => f('contact_person', e.target.value)} /></div>
                <div className="form-group"><label>Phone</label><input className="form-control" value={modal.form.phone} onChange={(e) => f('phone', e.target.value)} /></div>
                <div className="form-group full"><label>Delivery Address</label><input className="form-control" value={modal.form.address} onChange={(e) => f('address', e.target.value)} /></div>
              </>
            )}
            {modal.type === 'warehouse' && (
              <>
                <div className="form-group full"><label>Warehouse Name *</label><input className="form-control" required value={modal.form.name} onChange={(e) => f('name', e.target.value)} /></div>
                <div className="form-group"><label>City / Region *</label><input className="form-control" required value={modal.form.location} onChange={(e) => f('location', e.target.value)} /></div>
                <div className="form-group"><label>Capacity (Units)</label><input type="number" className="form-control" value={modal.form.capacity} onChange={(e) => f('capacity', e.target.value)} /></div>
                <div className="form-group"><label>Manager Name</label><input className="form-control" value={modal.form.manager_name} onChange={(e) => f('manager_name', e.target.value)} /></div>
                <div className="form-group"><label>Phone</label><input className="form-control" value={modal.form.phone} onChange={(e) => f('phone', e.target.value)} /></div>
                <div className="form-group full"><label>Street Address</label><input className="form-control" value={modal.form.address} onChange={(e) => f('address', e.target.value)} /></div>
              </>
            )}
            {modal.type === 'category' && (
              <>
                <div className="form-group full"><label>Category Name *</label><input className="form-control" required value={modal.form.name} onChange={(e) => f('name', e.target.value)} /></div>
                <div className="form-group full"><label>Description</label><textarea className="form-control" value={modal.form.description} onChange={(e) => f('description', e.target.value)} /></div>
              </>
            )}
            {modal.type === 'po' && (
              <>
                <div className="form-group"><label>Supplier</label><select className="form-control" value={modal.form.supplier_id} onChange={(e) => f('supplier_id', e.target.value)}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
                <div className="form-group"><label>Destination Warehouse</label><select className="form-control" value={modal.form.warehouse_id} onChange={(e) => f('warehouse_id', e.target.value)}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
                <div className="form-group full"><label>Product</label><select className="form-control" value={modal.form.product_id} onChange={(e) => f('product_id', e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name} ({formatMoney(p.purchase_price)})</option>)}</select></div>
                <div className="form-group"><label>Order Quantity</label><input type="number" min="1" className="form-control" required value={modal.form.ordered_qty} onChange={(e) => f('ordered_qty', e.target.value)} /></div>
                <div className="form-group"><label>Expected Delivery Date</label><input type="date" className="form-control" value={modal.form.expected_date} onChange={(e) => f('expected_date', e.target.value)} /></div>
                <div className="form-group full"><label>Notes</label><textarea className="form-control" value={modal.form.notes} onChange={(e) => f('notes', e.target.value)} /></div>
              </>
            )}
          </form>
        )}
      </Modal>
    </div>
  );
}
