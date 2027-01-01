import express from 'express';
import { getDb, adjustStockAtomic, generateCode } from '../db.js';
import { requireAuth, requirePerm, logAudit } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

// Stock Movements ledger
router.get('/movements', requirePerm('movements:read'), (req, res) => {
  const db = getDb();
  const { warehouse_id, product_id, movement_type, date_from, date_to, search } = req.query;
  const where = [];
  const params = [];

  if (warehouse_id) { where.push('m.warehouse_id = ?'); params.push(Number(warehouse_id)); }
  if (product_id) { where.push('m.product_id = ?'); params.push(Number(product_id)); }
  if (movement_type) { where.push('m.movement_type = ?'); params.push(movement_type); }
  if (date_from) { where.push('date(m.created_at) >= ?'); params.push(date_from); }
  if (date_to) { where.push('date(m.created_at) <= ?'); params.push(date_to); }
  if (search) {
    where.push('(LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ? OR LOWER(m.reference_no) LIKE ? OR LOWER(COALESCE(m.reason, "")) LIKE ?)');
    const q = `%${search.trim().toLowerCase()}%`;
    params.push(q, q, q, q);
  }

  const rows = db.prepare(`
    SELECT m.*, p.name AS product_name, p.sku, p.barcode, p.unit_of_measure,
           w.name AS warehouse_name, w.code AS warehouse_code,
           dw.name AS destination_warehouse_name,
           u.full_name AS user_name
    FROM stock_movements m
    JOIN products p ON p.id = m.product_id
    JOIN warehouses w ON w.id = m.warehouse_id
    LEFT JOIN warehouses dw ON dw.id = m.destination_warehouse_id
    LEFT JOIN users u ON u.id = m.user_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 500
  `).all(...params);

  res.json(rows);
});

// Stock Adjustment (IN/OUT correction, DAMAGED, EXPIRED, MISSING)
router.post('/adjustments', requirePerm('movements:write'), (req, res) => {
  const db = getDb();
  const { product_id, warehouse_id, adjustment_type, quantity, reason } = req.body;
  const qty = Math.abs(Number(quantity || 0));

  if (!product_id || !warehouse_id || qty === 0 || !adjustment_type) {
    return res.status(400).json({ error: 'Product, warehouse, adjustment type, and non-zero quantity are required.' });
  }

  const negativeTypes = ['DAMAGED', 'EXPIRED', 'MISSING', 'OUT'];
  const change = negativeTypes.includes(adjustment_type) ? -qty : qty;

  try {
    const refNo = generateCode('ADJ-2026', db, 'stock_movements', 'reference_no');
    const tx = db.transaction(() => {
      const result = adjustStockAtomic(db, {
        productId: Number(product_id),
        warehouseId: Number(warehouse_id),
        quantityChange: change,
        movementType: adjustment_type,
        referenceNo: refNo,
        reason: reason || `Manual ${adjustment_type.toLowerCase()} adjustment`,
        userId: req.user.id,
        allowNegative: false,
      });
      const product = db.prepare('SELECT name, sku FROM products WHERE id = ?').get(Number(product_id));
      logAudit(db, req, 'STOCK_ADJUSTMENT', 'inventory', refNo, `${adjustment_type} ${change} on ${product?.name} (${product?.sku})`);
      return { reference_no: refNo, ...result };
    });
    res.status(201).json(tx());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Stock Transfers
router.get('/transfers', requirePerm('transfers:read'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT t.*, fw.name AS from_warehouse_name, tw.name AS to_warehouse_name,
           u1.full_name AS requested_by_name, u2.full_name AS approved_by_name
    FROM stock_transfers t
    JOIN warehouses fw ON fw.id = t.from_warehouse_id
    JOIN warehouses tw ON tw.id = t.to_warehouse_id
    LEFT JOIN users u1 ON u1.id = t.requested_by
    LEFT JOIN users u2 ON u2.id = t.approved_by
    ORDER BY t.created_at DESC, t.id DESC
  `).all();

  const itemsStmt = db.prepare(`
    SELECT ti.*, p.name AS product_name, p.sku, p.unit_of_measure
    FROM stock_transfer_items ti
    JOIN products p ON p.id = ti.product_id
    WHERE ti.transfer_id = ?
  `);

  res.json(rows.map((t) => ({ ...t, items: itemsStmt.all(t.id) })));
});

router.post('/transfers', requirePerm('transfers:write'), (req, res) => {
  const db = getDb();
  const { from_warehouse_id, to_warehouse_id, notes, items, execute_now } = req.body;
  if (!from_warehouse_id || !to_warehouse_id || Number(from_warehouse_id) === Number(to_warehouse_id)) {
    return res.status(400).json({ error: 'Source and destination warehouses must be different.' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Add at least one product to transfer.' });
  }

  try {
    const canApprove = execute_now && (req.user.permissions.includes('*') || req.user.permissions.includes('transfers:approve'));
    const status = canApprove ? 'Completed' : 'Requested';

    const tx = db.transaction(() => {
      const trfNo = generateCode('TRF-2026', db, 'stock_transfers', 'transfer_number');
      const info = db.prepare(`
        INSERT INTO stock_transfers (transfer_number, from_warehouse_id, to_warehouse_id, status, notes, requested_by, approved_by, completed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        trfNo, Number(from_warehouse_id), Number(to_warehouse_id), status, notes || '',
        req.user.id, canApprove ? req.user.id : null,
        canApprove ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null
      );
      const transferId = info.lastInsertRowid;

      const insertItem = db.prepare('INSERT INTO stock_transfer_items (transfer_id, product_id, quantity) VALUES (?, ?, ?)');
      for (const item of items) {
        const qty = Number(item.quantity || 0);
        if (qty <= 0) throw new Error('Transfer quantity must be greater than zero.');
        insertItem.run(transferId, Number(item.product_id), qty);

        if (canApprove) {
          adjustStockAtomic(db, {
            productId: Number(item.product_id),
            warehouseId: Number(from_warehouse_id),
            destinationWarehouseId: Number(to_warehouse_id),
            quantityChange: -qty,
            movementType: 'TRANSFER_OUT',
            referenceNo: trfNo,
            reason: notes || 'Inter-warehouse transfer out',
            userId: req.user.id,
          });
          adjustStockAtomic(db, {
            productId: Number(item.product_id),
            warehouseId: Number(to_warehouse_id),
            quantityChange: qty,
            movementType: 'TRANSFER_IN',
            referenceNo: trfNo,
            reason: notes || 'Inter-warehouse transfer in',
            userId: req.user.id,
          });
        }
      }
      logAudit(db, req, 'CREATE_TRANSFER', 'transfer', trfNo, `Transfer (${status}) created with ${items.length} item(s)`);
      return { id: transferId, transfer_number: trfNo, status };
    });

    res.status(201).json(tx());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/transfers/:id/complete', requirePerm('transfers:approve'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const trf = db.prepare('SELECT * FROM stock_transfers WHERE id = ?').get(id);
  if (!trf) return res.status(404).json({ error: 'Transfer not found.' });
  if (trf.status === 'Completed') return res.status(400).json({ error: 'Transfer already completed.' });

  try {
    const tx = db.transaction(() => {
      const items = db.prepare('SELECT * FROM stock_transfer_items WHERE transfer_id = ?').all(id);
      for (const item of items) {
        adjustStockAtomic(db, {
          productId: item.product_id,
          warehouseId: trf.from_warehouse_id,
          destinationWarehouseId: trf.to_warehouse_id,
          quantityChange: -item.quantity,
          movementType: 'TRANSFER_OUT',
          referenceNo: trf.transfer_number,
          reason: `Completed transfer to warehouse #${trf.to_warehouse_id}`,
          userId: req.user.id,
        });
        adjustStockAtomic(db, {
          productId: item.product_id,
          warehouseId: trf.to_warehouse_id,
          quantityChange: item.quantity,
          movementType: 'TRANSFER_IN',
          referenceNo: trf.transfer_number,
          reason: `Received transfer from warehouse #${trf.from_warehouse_id}`,
          userId: req.user.id,
        });
      }
      db.prepare(`UPDATE stock_transfers SET status = 'Completed', approved_by = ?, completed_at = datetime('now') WHERE id = ?`).run(req.user.id, id);
      logAudit(db, req, 'COMPLETE_TRANSFER', 'transfer', trf.transfer_number, 'Completed inter-warehouse stock transfer');
    });
    tx();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Inventory Reconciliation
router.get('/reconciliations', requirePerm('reconciliation:read'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT r.*, p.name AS product_name, p.sku, w.name AS warehouse_name,
           u1.full_name AS counted_by_name, u2.full_name AS approved_by_name
    FROM reconciliations r
    JOIN products p ON p.id = r.product_id
    JOIN warehouses w ON w.id = r.warehouse_id
    LEFT JOIN users u1 ON u1.id = r.counted_by
    LEFT JOIN users u2 ON u2.id = r.approved_by
    ORDER BY r.created_at DESC, r.id DESC
  `).all();
  res.json(rows);
});

router.post('/reconciliations', requirePerm('reconciliation:write'), (req, res) => {
  const db = getDb();
  const { warehouse_id, product_id, physical_qty, reason, post_now } = req.body;
  if (!warehouse_id || !product_id || physical_qty === undefined) {
    return res.status(400).json({ error: 'Warehouse, product, and physical count are required.' });
  }

  try {
    const inv = db.prepare('SELECT quantity FROM inventory WHERE product_id = ? AND warehouse_id = ?').get(Number(product_id), Number(warehouse_id));
    const systemQty = inv?.quantity || 0;
    const phys = Number(physical_qty);
    const variance = phys - systemQty;
    const recNo = generateCode('REC-2026', db, 'reconciliations', 'rec_number');
    const shouldPost = post_now && (req.user.permissions.includes('*') || req.user.permissions.includes('reconciliation:approve'));

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO reconciliations (rec_number, warehouse_id, product_id, system_qty, physical_qty, variance, status, reason, counted_by, approved_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        recNo, Number(warehouse_id), Number(product_id), systemQty, phys, variance,
        shouldPost ? 'Posted' : 'Draft', reason || 'Physical cycle count',
        req.user.id, shouldPost ? req.user.id : null
      );

      if (shouldPost && variance !== 0) {
        adjustStockAtomic(db, {
          productId: Number(product_id),
          warehouseId: Number(warehouse_id),
          quantityChange: variance,
          movementType: variance < 0 ? 'MISSING' : 'ADJUSTMENT',
          referenceNo: recNo,
          reason: reason || 'Inventory reconciliation variance posted',
          userId: req.user.id,
          allowNegative: false,
        });
      }
      logAudit(db, req, 'CREATE_RECONCILIATION', 'reconciliation', recNo, `System: ${systemQty}, Physical: ${phys}, Variance: ${variance}`);
      return { rec_number: recNo, system_qty: systemQty, physical_qty: phys, variance, status: shouldPost ? 'Posted' : 'Draft' };
    });

    res.status(201).json(tx());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/reconciliations/:id/post', requirePerm('reconciliation:approve'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const rec = db.prepare('SELECT * FROM reconciliations WHERE id = ?').get(id);
  if (!rec) return res.status(404).json({ error: 'Reconciliation record not found.' });
  if (rec.status === 'Posted') return res.status(400).json({ error: 'Already posted.' });

  try {
    const tx = db.transaction(() => {
      if (rec.variance !== 0) {
        adjustStockAtomic(db, {
          productId: rec.product_id,
          warehouseId: rec.warehouse_id,
          quantityChange: rec.variance,
          movementType: rec.variance < 0 ? 'MISSING' : 'ADJUSTMENT',
          referenceNo: rec.rec_number,
          reason: rec.reason || 'Posted reconciliation variance',
          userId: req.user.id,
          allowNegative: false,
        });
      }
      db.prepare(`UPDATE reconciliations SET status = 'Posted', approved_by = ? WHERE id = ?`).run(req.user.id, id);
      logAudit(db, req, 'POST_RECONCILIATION', 'reconciliation', rec.rec_number, `Posted variance of ${rec.variance}`);
    });
    tx();
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
