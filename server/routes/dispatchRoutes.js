import express from 'express';
import { getDb, adjustStockAtomic, generateCode } from '../db.js';
import { requireAuth, requirePerm, logAudit } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

router.get('/', requirePerm('dispatch:read'), (req, res) => {
  const db = getDb();
  const { warehouse_id, status } = req.query;
  const where = [];
  const params = [];
  if (warehouse_id) { where.push('d.warehouse_id = ?'); params.push(Number(warehouse_id)); }
  if (status) { where.push('d.status = ?'); params.push(status); }

  const rows = db.prepare(`
    SELECT d.*, c.name AS customer_name, c.contact_person AS customer_contact, c.phone AS customer_phone, c.city AS customer_city,
           w.name AS warehouse_name, w.code AS warehouse_code,
           u.full_name AS dispatched_by_name
    FROM dispatches d
    JOIN customers c ON c.id = d.customer_id
    JOIN warehouses w ON w.id = d.warehouse_id
    LEFT JOIN users u ON u.id = d.dispatched_by
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY d.created_at DESC, d.id DESC
  `).all(...params);

  const itemsStmt = db.prepare(`
    SELECT di.*, p.name AS product_name, p.sku, p.barcode, p.unit_of_measure, p.shelf_location
    FROM dispatch_items di
    JOIN products p ON p.id = di.product_id
    WHERE di.dispatch_id = ?
  `);

  const result = rows.map((d) => {
    const items = itemsStmt.all(d.id);
    const totalQty = items.reduce((s, i) => s + i.quantity, 0);
    return { ...d, items, totalQty };
  });

  res.json(result);
});

router.post('/', requirePerm('dispatch:write'), (req, res) => {
  const db = getDb();
  const { customer_id, warehouse_id, destination_address, carrier_name, vehicle_number, notes, status, items } = req.body;

  if (!customer_id || !warehouse_id || !destination_address || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Customer, warehouse, destination address, and at least one product are required.' });
  }

  try {
    const tx = db.transaction(() => {
      const dnNumber = generateCode('DN-2026', db, 'dispatches', 'delivery_note_number');
      const trackingRef = `TRK-${Math.floor(10000 + Math.random() * 89999)}`;
      let totalValue = 0;

      // Validate stock BEFORE creating dispatch record
      for (const item of items) {
        const qty = Number(item.quantity || 0);
        if (qty <= 0) throw new Error('Dispatch quantity must be greater than zero.');
        const product = db.prepare('SELECT name, sku, selling_price FROM products WHERE id = ?').get(Number(item.product_id));
        if (!product) throw new Error(`Product ID ${item.product_id} not found.`);
        const inv = db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND warehouse_id = ?').get(Number(item.product_id), Number(warehouse_id));
        const available = inv?.quantity || 0;
        if (available < qty) {
          throw new Error(`Insufficient stock for ${product.name} (${product.sku}). Available in selected warehouse: ${available}, Requested: ${qty}.`);
        }
        totalValue += qty * Number(item.unit_price ?? product.selling_price ?? 0);
      }

      const info = db.prepare(`
        INSERT INTO dispatches (delivery_note_number, customer_id, warehouse_id, destination_address, dispatch_date, status, carrier_name, vehicle_number, tracking_ref, notes, dispatched_by, total_value)
        VALUES (?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?)
      `).run(
        dnNumber,
        Number(customer_id),
        Number(warehouse_id),
        destination_address.trim(),
        status || 'Dispatched',
        carrier_name || 'SmartFleet Express',
        vehicle_number || '',
        trackingRef,
        notes || '',
        req.user.id,
        Math.round(totalValue * 100) / 100
      );
      const dispatchId = info.lastInsertRowid;

      const customer = db.prepare('SELECT name FROM customers WHERE id = ?').get(Number(customer_id));
      const insertItem = db.prepare(`
        INSERT INTO dispatch_items (dispatch_id, product_id, quantity, scanned_qty, unit_price) VALUES (?, ?, ?, ?, ?)
      `);

      for (const item of items) {
        const qty = Number(item.quantity);
        const product = db.prepare('SELECT selling_price FROM products WHERE id = ?').get(Number(item.product_id));
        const unitPrice = Number(item.unit_price ?? product.selling_price ?? 0);
        insertItem.run(dispatchId, Number(item.product_id), qty, Number(item.scanned_qty ?? qty), unitPrice);

        // Immediately deduct stock atomically
        adjustStockAtomic(db, {
          productId: Number(item.product_id),
          warehouseId: Number(warehouse_id),
          quantityChange: -qty,
          movementType: 'OUT',
          referenceNo: dnNumber,
          reason: `Dispatched to ${customer?.name || 'Customer'}`,
          userId: req.user.id,
          allowNegative: false,
        });
      }

      logAudit(db, req, 'CREATE_DISPATCH', 'dispatch', dnNumber, `Dispatched ${items.reduce((s, i) => s + Number(i.quantity), 0)} units to ${customer?.name}`);
      return { id: dispatchId, delivery_note_number: dnNumber, tracking_ref: trackingRef };
    });

    const created = tx();
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.patch('/:id/status', requirePerm('dispatch:write'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const { status } = req.body;
  const allowed = ['Pending', 'Picking', 'Packed', 'Dispatched', 'Delivered', 'Cancelled'];
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: `Invalid status. Must be one of: ${allowed.join(', ')}` });
  }
  const existing = db.prepare('SELECT * FROM dispatches WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Dispatch not found.' });

  const tx = db.transaction(() => {
    // Restock if cancelling a non-cancelled dispatch
    if (status === 'Cancelled' && existing.status !== 'Cancelled') {
      const items = db.prepare('SELECT * FROM dispatch_items WHERE dispatch_id = ?').all(id);
      for (const item of items) {
        adjustStockAtomic(db, {
          productId: item.product_id,
          warehouseId: existing.warehouse_id,
          quantityChange: item.quantity,
          movementType: 'ADJUSTMENT',
          referenceNo: `CXL-${existing.delivery_note_number}`,
          reason: `Stock returned from cancelled dispatch ${existing.delivery_note_number}`,
          userId: req.user.id,
        });
      }
    }
    db.prepare(`UPDATE dispatches SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, id);
    logAudit(db, req, 'UPDATE_DISPATCH_STATUS', 'dispatch', existing.delivery_note_number, `Status changed from ${existing.status} to ${status}`);
  });

  tx();
  res.json({ ok: true, status });
});

export default router;
