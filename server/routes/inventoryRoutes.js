import express from 'express';
import multer from 'multer';
import path from 'path';
import { getDb, UPLOADS_DIR, adjustStockAtomic, syncProductAlerts, generateCode } from '../db.js';
import { requireAuth, requirePerm, logAudit } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '.png').toLowerCase();
    cb(null, `prod-${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed.'));
  },
});

function generateBarcode() {
  const rand = String(Math.floor(100000000 + Math.random() * 899999999));
  const base = '616' + rand; // 12 digits
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(base[i]) * (i % 2 === 0 ? 1 : 3);
  }
  const check = (10 - (sum % 10)) % 10;
  return base + check;
}

// Barcode / QR lookup endpoint
router.get('/scan/:code', requirePerm('inventory:read', 'scan:use'), (req, res) => {
  const db = getDb();
  const code = decodeURIComponent(req.params.code).trim();
  const product = db.prepare(`
    SELECT p.*, c.name AS category_name, s.name AS supplier_name,
           COALESCE(SUM(i.quantity), 0) AS total_stock
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN inventory i ON i.product_id = p.id
    WHERE LOWER(p.barcode) = LOWER(?)
       OR LOWER(p.qr_code) = LOWER(?)
       OR LOWER(p.sku) = LOWER(?)
       OR LOWER(p.product_code) = LOWER(?)
       OR LOWER(p.qr_code) LIKE LOWER(?)
    GROUP BY p.id
  `).get(code, code, code, code, `%:${code}%`);

  if (!product) {
    return res.status(404).json({ error: `No product found matching code "${code}".` });
  }

  const warehouseStock = db.prepare(`
    SELECT w.id AS warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
           COALESCE(i.quantity, 0) AS quantity, COALESCE(i.reserved_quantity, 0) AS reserved_quantity,
           COALESCE(i.shelf_location, p.shelf_location) AS shelf_location
    FROM warehouses w
    LEFT JOIN inventory i ON i.warehouse_id = w.id AND i.product_id = ?
    JOIN products p ON p.id = ?
    WHERE w.status = 'active'
    ORDER BY w.id ASC
  `).all(product.id, product.id);

  res.json({ ...product, warehouseStock });
});

// List products with filtering & stock breakdown
router.get('/products', requirePerm('inventory:read'), (req, res) => {
  const db = getDb();
  const { search, category_id, supplier_id, warehouse_id, status } = req.query;

  const params = [];
  let whJoin = 'LEFT JOIN inventory i ON i.product_id = p.id';
  if (warehouse_id) {
    whJoin = 'LEFT JOIN inventory i ON i.product_id = p.id AND i.warehouse_id = ?';
    params.push(Number(warehouse_id));
  }

  const where = ["p.status != 'deleted'"];
  if (search) {
    where.push(`(LOWER(p.name) LIKE ? OR LOWER(p.sku) LIKE ? OR LOWER(p.barcode) LIKE ? OR LOWER(p.product_code) LIKE ? OR LOWER(COALESCE(p.shelf_location,'')) LIKE ?)`);
    const q = `%${search.trim().toLowerCase()}%`;
    params.push(q, q, q, q, q);
  }
  if (category_id) {
    where.push('p.category_id = ?');
    params.push(Number(category_id));
  }
  if (supplier_id) {
    where.push('p.supplier_id = ?');
    params.push(Number(supplier_id));
  }

  let rows = db.prepare(`
    SELECT p.*, c.name AS category_name, s.name AS supplier_name,
           COALESCE(SUM(i.quantity), 0) AS stock_qty,
           COALESCE(SUM(i.reserved_quantity), 0) AS reserved_qty
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    ${whJoin}
    WHERE ${where.join(' AND ')}
    GROUP BY p.id
    ORDER BY p.id DESC
  `).all(...params);

  // Attach per-warehouse balances
  const allInv = db.prepare(`
    SELECT i.product_id, i.warehouse_id, w.name AS warehouse_name, w.code AS warehouse_code, i.quantity, i.shelf_location
    FROM inventory i
    JOIN warehouses w ON w.id = i.warehouse_id
  `).all();
  const invMap = new Map();
  for (const row of allInv) {
    if (!invMap.has(row.product_id)) invMap.set(row.product_id, []);
    invMap.get(row.product_id).push(row);
  }

  rows = rows.map((p) => {
    const stockStatus = p.stock_qty === 0 ? 'out_of_stock' : p.stock_qty <= p.min_stock_level ? 'low_stock' : 'in_stock';
    return {
      ...p,
      available_qty: p.stock_qty - p.reserved_qty,
      stock_status: stockStatus,
      stock_value: Math.round(p.stock_qty * p.purchase_price * 100) / 100,
      warehouses: invMap.get(p.id) || [],
    };
  });

  if (status === 'low_stock') rows = rows.filter((r) => r.stock_status === 'low_stock');
  if (status === 'out_of_stock') rows = rows.filter((r) => r.stock_status === 'out_of_stock');
  if (status === 'in_stock') rows = rows.filter((r) => r.stock_status === 'in_stock');

  res.json(rows);
});

router.get('/products/:id', requirePerm('inventory:read'), (req, res) => {
  const db = getDb();
  const product = db.prepare(`
    SELECT p.*, c.name AS category_name, s.name AS supplier_name
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    WHERE p.id = ?
  `).get(Number(req.params.id));

  if (!product) return res.status(404).json({ error: 'Product not found.' });

  const warehouseStock = db.prepare(`
    SELECT w.id AS warehouse_id, w.code, w.name, COALESCE(i.quantity, 0) AS quantity,
           COALESCE(i.shelf_location, p.shelf_location) AS shelf_location
    FROM warehouses w
    LEFT JOIN inventory i ON i.warehouse_id = w.id AND i.product_id = ?
    JOIN products p ON p.id = ?
    WHERE w.status = 'active'
  `).all(product.id, product.id);

  const movements = db.prepare(`
    SELECT m.*, w.name AS warehouse_name, u.full_name AS user_name
    FROM stock_movements m
    JOIN warehouses w ON w.id = m.warehouse_id
    LEFT JOIN users u ON u.id = m.user_id
    WHERE m.product_id = ?
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 30
  `).all(product.id);

  res.json({ ...product, warehouseStock, movements });
});

router.post('/products', requirePerm('inventory:write'), upload.single('image'), (req, res) => {
  const db = getDb();
  const body = req.body;
  if (!body.name || !body.category_id) {
    return res.status(400).json({ error: 'Product name and category are required.' });
  }

  try {
    const productCode = body.product_code?.trim() || generateCode('PRD', db, 'products', 'product_code');
    const sku = body.sku?.trim() || `SKU-${productCode.replace('PRD-', '')}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const barcode = body.barcode?.trim() || generateBarcode();
    const qrCode = body.qr_code?.trim() || `SMARTWMS:${productCode}:${sku}`;
    const imageUrl = req.file ? `/uploads/${req.file.filename}` : (body.image_url || null);

    const tx = db.transaction(() => {
      const info = db.prepare(`
        INSERT INTO products (
          product_code, sku, barcode, qr_code, name, description, category_id, supplier_id,
          unit_of_measure, purchase_price, selling_price, min_stock_level, reorder_quantity,
          shelf_location, expiry_date, image_url
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        productCode, sku, barcode, qrCode, body.name.trim(), body.description || '',
        Number(body.category_id), body.supplier_id ? Number(body.supplier_id) : null,
        body.unit_of_measure || 'pcs',
        Number(body.purchase_price || 0),
        Number(body.selling_price || 0),
        Number(body.min_stock_level || 10),
        Number(body.reorder_quantity || 50),
        body.shelf_location || 'A-01-01',
        body.expiry_date || null,
        imageUrl
      );
      const productId = info.lastInsertRowid;

      // Initialize inventory rows for all warehouses
      const warehouses = db.prepare(`SELECT id FROM warehouses WHERE status = 'active'`).all();
      const initialQty = Number(body.initial_quantity || 0);
      const initialWhId = Number(body.warehouse_id || warehouses[0]?.id || 1);

      for (const wh of warehouses) {
        db.prepare(`INSERT OR IGNORE INTO inventory (product_id, warehouse_id, quantity, shelf_location) VALUES (?, ?, 0, ?)`)
          .run(productId, wh.id, body.shelf_location || 'A-01-01');
      }

      if (initialQty > 0) {
        adjustStockAtomic(db, {
          productId,
          warehouseId: initialWhId,
          quantityChange: initialQty,
          movementType: 'IN',
          referenceNo: `OPEN-${productCode}`,
          reason: 'Opening stock balance',
          userId: req.user.id,
        });
      } else {
        syncProductAlerts(db, productId);
      }

      logAudit(db, req, 'CREATE_PRODUCT', 'product', productCode, `Added product ${body.name} (${sku})`);
      return productId;
    });

    const id = tx();
    const created = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'SKU, product code, barcode, or QR code already exists.' : err.message });
  }
});

router.put('/products/:id', requirePerm('inventory:write'), upload.single('image'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Product not found.' });

  const b = req.body;
  const imageUrl = req.file ? `/uploads/${req.file.filename}` : (b.image_url !== undefined ? b.image_url : existing.image_url);

  try {
    db.prepare(`
      UPDATE products SET
        sku = ?, barcode = ?, qr_code = ?, name = ?, description = ?,
        category_id = ?, supplier_id = ?, unit_of_measure = ?,
        purchase_price = ?, selling_price = ?, min_stock_level = ?, reorder_quantity = ?,
        shelf_location = ?, expiry_date = ?, image_url = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      b.sku ?? existing.sku,
      b.barcode ?? existing.barcode,
      b.qr_code ?? existing.qr_code,
      b.name ?? existing.name,
      b.description ?? existing.description,
      b.category_id ? Number(b.category_id) : existing.category_id,
      b.supplier_id !== undefined ? (b.supplier_id ? Number(b.supplier_id) : null) : existing.supplier_id,
      b.unit_of_measure ?? existing.unit_of_measure,
      b.purchase_price !== undefined ? Number(b.purchase_price) : existing.purchase_price,
      b.selling_price !== undefined ? Number(b.selling_price) : existing.selling_price,
      b.min_stock_level !== undefined ? Number(b.min_stock_level) : existing.min_stock_level,
      b.reorder_quantity !== undefined ? Number(b.reorder_quantity) : existing.reorder_quantity,
      b.shelf_location ?? existing.shelf_location,
      b.expiry_date !== undefined ? (b.expiry_date || null) : existing.expiry_date,
      imageUrl,
      id
    );

    syncProductAlerts(db, id);
    logAudit(db, req, 'UPDATE_PRODUCT', 'product', existing.product_code, `Updated product ${b.name || existing.name}`);
    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.json(updated);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

router.delete('/products/:id', requirePerm('inventory:write'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Product not found.' });

  // Soft delete to preserve audit trail & historical GRN/dispatch integrity
  db.prepare(`UPDATE products SET status = 'deleted', updated_at = datetime('now') WHERE id = ?`).run(id);
  db.prepare(`DELETE FROM alerts WHERE product_id = ?`).run(id);
  logAudit(db, req, 'DELETE_PRODUCT', 'product', existing.product_code, `Archived product ${existing.name} (${existing.sku})`);
  res.json({ ok: true });
});

export default router;
