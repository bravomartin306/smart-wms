import express from 'express';
import { getDb, generateCode } from '../db.js';
import { requireAuth, requirePerm, logAudit } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

// --- WAREHOUSES ---
router.get('/warehouses', requirePerm('warehouses:read', 'inventory:read'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT w.*,
           COALESCE(SUM(i.quantity), 0) AS current_stock,
           COUNT(DISTINCT CASE WHEN i.quantity > 0 THEN i.product_id END) AS active_skus
    FROM warehouses w
    LEFT JOIN inventory i ON i.warehouse_id = w.id
    WHERE w.status != 'deleted'
    GROUP BY w.id
    ORDER BY w.id ASC
  `).all();
  res.json(rows.map((w) => ({
    ...w,
    utilization_pct: w.capacity > 0 ? Math.min(100, Math.round((w.current_stock / w.capacity) * 1000) / 10) : 0,
  })));
});

router.post('/warehouses', requirePerm('warehouses:write'), (req, res) => {
  const db = getDb();
  const { name, location, address, manager_name, phone, capacity } = req.body;
  if (!name || !location) return res.status(400).json({ error: 'Name and location are required.' });
  const code = req.body.code?.trim() || generateCode('WH', db, 'warehouses', 'code');
  const info = db.prepare(`
    INSERT INTO warehouses (code, name, location, address, manager_name, phone, capacity)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(code, name.trim(), location.trim(), address || '', manager_name || '', phone || '', Number(capacity || 10000));
  logAudit(db, req, 'CREATE_WAREHOUSE', 'warehouse', code, `Created warehouse ${name}`);
  res.status(201).json(db.prepare('SELECT * FROM warehouses WHERE id = ?').get(info.lastInsertRowid));
});

router.put('/warehouses/:id', requirePerm('warehouses:write'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Warehouse not found.' });
  const b = req.body;
  db.prepare(`
    UPDATE warehouses SET name = ?, location = ?, address = ?, manager_name = ?, phone = ?, capacity = ?, status = ?
    WHERE id = ?
  `).run(
    b.name ?? existing.name, b.location ?? existing.location, b.address ?? existing.address,
    b.manager_name ?? existing.manager_name, b.phone ?? existing.phone,
    Number(b.capacity ?? existing.capacity), b.status ?? existing.status, id
  );
  logAudit(db, req, 'UPDATE_WAREHOUSE', 'warehouse', existing.code, `Updated warehouse ${b.name || existing.name}`);
  res.json(db.prepare('SELECT * FROM warehouses WHERE id = ?').get(id));
});

// --- CATEGORIES ---
router.get('/categories', requirePerm('inventory:read', 'partners:read'), (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT c.*, COUNT(CASE WHEN p.status = 'active' THEN 1 END) AS product_count
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    GROUP BY c.id
    ORDER BY c.name ASC
  `).all());
});

router.post('/categories', requirePerm('inventory:write', 'partners:write'), (req, res) => {
  const db = getDb();
  const { name, description } = req.body;
  if (!name) return res.status(400).json({ error: 'Category name is required.' });
  const code = req.body.code?.trim() || generateCode('CAT', db, 'categories', 'code');
  const info = db.prepare('INSERT INTO categories (code, name, description) VALUES (?, ?, ?)').run(code, name.trim(), description || '');
  logAudit(db, req, 'CREATE_CATEGORY', 'category', code, `Created category ${name}`);
  res.status(201).json(db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid));
});

router.put('/categories/:id', requirePerm('inventory:write', 'partners:write'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const { name, description } = req.body;
  db.prepare('UPDATE categories SET name = ?, description = ? WHERE id = ?').run(name, description || '', id);
  res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
});

// --- SUPPLIERS ---
router.get('/suppliers', requirePerm('partners:read', 'inventory:read'), (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT s.*,
           (SELECT COUNT(*) FROM products p WHERE p.supplier_id = s.id AND p.status = 'active') AS product_count,
           (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.id) AS po_count
    FROM suppliers s
    ORDER BY s.name ASC
  `).all());
});

router.post('/suppliers', requirePerm('partners:write'), (req, res) => {
  const db = getDb();
  const b = req.body;
  if (!b.name) return res.status(400).json({ error: 'Supplier name is required.' });
  const code = b.code?.trim() || generateCode('SUP', db, 'suppliers', 'code');
  const info = db.prepare(`
    INSERT INTO suppliers (code, name, contact_person, email, phone, address, tax_pin, lead_time_days)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(code, b.name.trim(), b.contact_person || '', b.email || '', b.phone || '', b.address || '', b.tax_pin || '', Number(b.lead_time_days || 5));
  logAudit(db, req, 'CREATE_SUPPLIER', 'supplier', code, `Added supplier ${b.name}`);
  res.status(201).json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(info.lastInsertRowid));
});

router.put('/suppliers/:id', requirePerm('partners:write'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Supplier not found.' });
  const b = req.body;
  db.prepare(`
    UPDATE suppliers SET name = ?, contact_person = ?, email = ?, phone = ?, address = ?, tax_pin = ?, lead_time_days = ?, status = ?
    WHERE id = ?
  `).run(
    b.name ?? existing.name, b.contact_person ?? existing.contact_person, b.email ?? existing.email,
    b.phone ?? existing.phone, b.address ?? existing.address, b.tax_pin ?? existing.tax_pin,
    Number(b.lead_time_days ?? existing.lead_time_days), b.status ?? existing.status, id
  );
  res.json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id));
});

// --- CUSTOMERS ---
router.get('/customers', requirePerm('partners:read', 'dispatch:read'), (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT c.*,
           (SELECT COUNT(*) FROM dispatches d WHERE d.customer_id = c.id) AS dispatch_count,
           (SELECT COALESCE(SUM(d.total_value), 0) FROM dispatches d WHERE d.customer_id = c.id) AS lifetime_value
    FROM customers c
    ORDER BY c.name ASC
  `).all());
});

router.post('/customers', requirePerm('partners:write', 'dispatch:write'), (req, res) => {
  const db = getDb();
  const b = req.body;
  if (!b.name) return res.status(400).json({ error: 'Customer name is required.' });
  const code = b.code?.trim() || generateCode('CUS', db, 'customers', 'code');
  const info = db.prepare(`
    INSERT INTO customers (code, name, contact_person, email, phone, address, city, customer_type)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(code, b.name.trim(), b.contact_person || '', b.email || '', b.phone || '', b.address || '', b.city || '', b.customer_type || 'Wholesale');
  logAudit(db, req, 'CREATE_CUSTOMER', 'customer', code, `Added customer ${b.name}`);
  res.status(201).json(db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid));
});

router.put('/customers/:id', requirePerm('partners:write'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Customer not found.' });
  const b = req.body;
  db.prepare(`
    UPDATE customers SET name = ?, contact_person = ?, email = ?, phone = ?, address = ?, city = ?, customer_type = ?, status = ?
    WHERE id = ?
  `).run(
    b.name ?? existing.name, b.contact_person ?? existing.contact_person, b.email ?? existing.email,
    b.phone ?? existing.phone, b.address ?? existing.address, b.city ?? existing.city,
    b.customer_type ?? existing.customer_type, b.status ?? existing.status, id
  );
  res.json(db.prepare('SELECT * FROM customers WHERE id = ?').get(id));
});

// --- PURCHASE ORDERS ---
router.get('/purchase-orders', requirePerm('po:read'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT po.*, s.name AS supplier_name, w.name AS warehouse_name, u.full_name AS created_by_name
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    JOIN warehouses w ON w.id = po.warehouse_id
    LEFT JOIN users u ON u.id = po.created_by
    ORDER BY po.created_at DESC, po.id DESC
  `).all();

  const itemsStmt = db.prepare(`
    SELECT pi.*, p.name AS product_name, p.sku, p.unit_of_measure
    FROM purchase_order_items pi
    JOIN products p ON p.id = pi.product_id
    WHERE pi.po_id = ?
  `);
  res.json(rows.map((po) => ({ ...po, items: itemsStmt.all(po.id) })));
});

router.post('/purchase-orders', requirePerm('po:write'), (req, res) => {
  const db = getDb();
  const { supplier_id, warehouse_id, expected_date, notes, items } = req.body;
  if (!supplier_id || !warehouse_id || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Supplier, warehouse, and at least one item are required.' });
  }

  const tx = db.transaction(() => {
    const poNumber = generateCode('PO-2026', db, 'purchase_orders', 'po_number');
    let total = 0;
    for (const i of items) {
      total += Number(i.ordered_qty || 0) * Number(i.unit_price || 0);
    }
    const info = db.prepare(`
      INSERT INTO purchase_orders (po_number, supplier_id, warehouse_id, order_date, expected_date, status, total_amount, notes, created_by)
      VALUES (?, ?, ?, date('now'), ?, 'Ordered', ?, ?, ?)
    `).run(poNumber, Number(supplier_id), Number(warehouse_id), expected_date || null, Math.round(total * 100) / 100, notes || '', req.user.id);
    const poId = info.lastInsertRowid;

    const ins = db.prepare('INSERT INTO purchase_order_items (po_id, product_id, ordered_qty, received_qty, unit_price) VALUES (?, ?, ?, 0, ?)');
    for (const i of items) {
      ins.run(poId, Number(i.product_id), Number(i.ordered_qty), Number(i.unit_price || 0));
    }
    logAudit(db, req, 'CREATE_PO', 'purchase_order', poNumber, `Created purchase order worth $${total.toFixed(2)}`);
    return { id: poId, po_number: poNumber };
  });

  res.status(201).json(tx());
});

export default router;
