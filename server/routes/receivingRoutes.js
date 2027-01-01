import express from 'express';
import multer from 'multer';
import path from 'path';
import { getDb, UPLOADS_DIR, adjustStockAtomic, generateCode } from '../db.js';
import { requireAuth, requirePerm, logAudit } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '.pdf').toLowerCase();
    cb(null, `grn-doc-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

router.get('/', requirePerm('receiving:read'), (req, res) => {
  const db = getDb();
  const { warehouse_id, status } = req.query;
  const where = [];
  const params = [];
  if (warehouse_id) { where.push('g.warehouse_id = ?'); params.push(Number(warehouse_id)); }
  if (status) { where.push('g.status = ?'); params.push(status); }

  const rows = db.prepare(`
    SELECT g.*, s.name AS supplier_name, s.contact_person AS supplier_contact, s.phone AS supplier_phone,
           w.name AS warehouse_name, w.code AS warehouse_code,
           u1.full_name AS received_by_name, u2.full_name AS approved_by_name
    FROM grns g
    JOIN suppliers s ON s.id = g.supplier_id
    JOIN warehouses w ON w.id = g.warehouse_id
    LEFT JOIN users u1 ON u1.id = g.received_by
    LEFT JOIN users u2 ON u2.id = g.approved_by
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY g.created_at DESC, g.id DESC
  `).all(...params);

  const itemsStmt = db.prepare(`
    SELECT gi.*, p.name AS product_name, p.sku, p.barcode, p.unit_of_measure, p.shelf_location
    FROM grn_items gi
    JOIN products p ON p.id = gi.product_id
    WHERE gi.grn_id = ?
  `);

  const result = rows.map((g) => {
    const items = itemsStmt.all(g.id);
    const totalOrdered = items.reduce((s, i) => s + i.ordered_qty, 0);
    const totalReceived = items.reduce((s, i) => s + i.received_qty, 0);
    const totalAccepted = items.reduce((s, i) => s + i.accepted_qty, 0);
    const totalDamaged = items.reduce((s, i) => s + i.damaged_qty, 0);
    const totalValue = items.reduce((s, i) => s + i.accepted_qty * i.unit_price, 0);
    return { ...g, items, totalOrdered, totalReceived, totalAccepted, totalDamaged, totalValue: Math.round(totalValue * 100) / 100 };
  });

  res.json(result);
});

router.post('/', requirePerm('receiving:write'), upload.single('document'), (req, res) => {
  const db = getDb();
  let items = req.body.items;
  if (typeof items === 'string') {
    try { items = JSON.parse(items); } catch { return res.status(400).json({ error: 'Invalid items payload.' }); }
  }
  const { supplier_id, warehouse_id, po_id, po_number, delivery_note_ref, notes, auto_approve } = req.body;

  if (!supplier_id || !warehouse_id || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Supplier, warehouse, and at least one product line are required.' });
  }

  try {
    const canApprove = auto_approve === 'true' || auto_approve === true;
    const grnNumber = generateCode('GRN-2026', db, 'grns', 'grn_number');
    const docUrl = req.file ? `/uploads/${req.file.filename}` : null;
    const docName = req.file ? req.file.originalname : null;
    const status = canApprove && (req.user.permissions.includes('*') || req.user.permissions.includes('receiving:approve'))
      ? 'Approved'
      : 'Pending Approval';

    const tx = db.transaction(() => {
      const info = db.prepare(`
        INSERT INTO grns (grn_number, po_id, po_number, supplier_id, warehouse_id, received_date, delivery_note_ref, document_url, document_name, status, notes, received_by, approved_by, approved_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'), ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        grnNumber,
        po_id ? Number(po_id) : null,
        po_number || null,
        Number(supplier_id),
        Number(warehouse_id),
        delivery_note_ref || null,
        docUrl,
        docName,
        status,
        notes || '',
        req.user.id,
        status === 'Approved' ? req.user.id : null,
        status === 'Approved' ? new Date().toISOString().replace('T', ' ').slice(0, 19) : null
      );
      const grnId = info.lastInsertRowid;

      const insertItem = db.prepare(`
        INSERT INTO grn_items (grn_id, product_id, ordered_qty, received_qty, accepted_qty, damaged_qty, missing_qty, rejected_qty, unit_price, remarks)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const item of items) {
        const ordered = Number(item.ordered_qty || 0);
        const received = Number(item.received_qty || 0);
        const damaged = Number(item.damaged_qty || 0);
        const rejected = Number(item.rejected_qty || 0);
        const missing = item.missing_qty !== undefined ? Number(item.missing_qty) : Math.max(0, ordered - received);
        const accepted = item.accepted_qty !== undefined ? Number(item.accepted_qty) : Math.max(0, received - damaged - rejected);
        const product = db.prepare('SELECT purchase_price FROM products WHERE id = ?').get(Number(item.product_id));
        const unitPrice = Number(item.unit_price ?? product?.purchase_price ?? 0);

        insertItem.run(grnId, Number(item.product_id), ordered, received, accepted, damaged, missing, rejected, unitPrice, item.remarks || '');

        if (status === 'Approved' && accepted > 0) {
          adjustStockAtomic(db, {
            productId: Number(item.product_id),
            warehouseId: Number(warehouse_id),
            quantityChange: accepted,
            movementType: 'IN',
            referenceNo: grnNumber,
            reason: `GRN Approved${po_number ? ' (' + po_number + ')' : ''}`,
            userId: req.user.id,
          });
        }
        if (status === 'Approved' && po_id) {
          db.prepare('UPDATE purchase_order_items SET received_qty = received_qty + ? WHERE po_id = ? AND product_id = ?')
            .run(accepted, Number(po_id), Number(item.product_id));
        }
      }

      if (status === 'Approved' && po_id) {
        const pending = db.prepare('SELECT COUNT(*) AS cnt FROM purchase_order_items WHERE po_id = ? AND received_qty < ordered_qty').get(Number(po_id)).cnt;
        db.prepare(`UPDATE purchase_orders SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(pending === 0 ? 'Received' : 'Partial', Number(po_id));
      }

      logAudit(db, req, 'CREATE_GRN', 'grn', grnNumber, `Created GRN (${status}) with ${items.length} line(s)`);
      return { id: grnId, grn_number: grnNumber, status };
    });

    const created = tx();
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/:id/approve', requirePerm('receiving:approve'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const grn = db.prepare('SELECT * FROM grns WHERE id = ?').get(id);
  if (!grn) return res.status(404).json({ error: 'GRN not found.' });
  if (grn.status === 'Approved') return res.status(400).json({ error: 'GRN is already approved.' });

  try {
    const tx = db.transaction(() => {
      const items = db.prepare('SELECT * FROM grn_items WHERE grn_id = ?').all(id);
      for (const item of items) {
        if (item.accepted_qty > 0) {
          adjustStockAtomic(db, {
            productId: item.product_id,
            warehouseId: grn.warehouse_id,
            quantityChange: item.accepted_qty,
            movementType: 'IN',
            referenceNo: grn.grn_number,
            reason: `GRN Approved${grn.po_number ? ' (' + grn.po_number + ')' : ''}`,
            userId: req.user.id,
          });
        }
        if (grn.po_id) {
          db.prepare('UPDATE purchase_order_items SET received_qty = received_qty + ? WHERE po_id = ? AND product_id = ?')
            .run(item.accepted_qty, grn.po_id, item.product_id);
        }
      }

      if (grn.po_id) {
        const pending = db.prepare('SELECT COUNT(*) AS cnt FROM purchase_order_items WHERE po_id = ? AND received_qty < ordered_qty').get(grn.po_id).cnt;
        db.prepare(`UPDATE purchase_orders SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(pending === 0 ? 'Received' : 'Partial', grn.po_id);
      }

      db.prepare(`UPDATE grns SET status = 'Approved', approved_by = ?, approved_at = datetime('now') WHERE id = ?`).run(req.user.id, id);
      logAudit(db, req, 'APPROVE_GRN', 'grn', grn.grn_number, `Approved GRN and posted ${items.reduce((s, i) => s + i.accepted_qty, 0)} accepted units to inventory`);
    });

    tx();
    res.json({ ok: true, grn_number: grn.grn_number });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.post('/:id/reject', requirePerm('receiving:approve'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const grn = db.prepare('SELECT * FROM grns WHERE id = ?').get(id);
  if (!grn) return res.status(404).json({ error: 'GRN not found.' });
  if (grn.status === 'Approved') return res.status(400).json({ error: 'Cannot reject an already approved GRN.' });

  db.prepare(`UPDATE grns SET status = 'Rejected', notes = COALESCE(notes, '') || ? WHERE id = ?`)
    .run(`\n[Rejected by ${req.user.full_name}]: ${req.body.reason || 'Quality check failed'}`, id);
  logAudit(db, req, 'REJECT_GRN', 'grn', grn.grn_number, req.body.reason || 'Rejected GRN');
  res.json({ ok: true });
});

export default router;
