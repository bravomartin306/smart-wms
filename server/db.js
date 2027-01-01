import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DATA_DIR = path.join(__dirname, 'data');
export const BACKUPS_DIR = path.join(__dirname, 'backups');
export const UPLOADS_DIR = path.join(__dirname, 'uploads');
export const DB_PATH = path.join(DATA_DIR, 'smartwms.db');

for (const dir of [DATA_DIR, BACKUPS_DIR, UPLOADS_DIR]) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

let dbInstance = null;

export function getDb() {
  if (!dbInstance) {
    dbInstance = new Database(DB_PATH);
    dbInstance.pragma('journal_mode = WAL');
    dbInstance.pragma('foreign_keys = ON');
    dbInstance.pragma('busy_timeout = 5000');
  }
  return dbInstance;
}

export function closeDb() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function initSchema() {
  const db = getDb();

  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      description TEXT NOT NULL,
      permissions TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      address TEXT,
      manager_name TEXT,
      phone TEXT,
      capacity INTEGER NOT NULL DEFAULT 10000,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_code TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role_id INTEGER NOT NULL,
      warehouse_id INTEGER,
      phone TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      last_login TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (role_id) REFERENCES roles(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      contact_person TEXT,
      email TEXT,
      phone TEXT,
      address TEXT,
      tax_pin TEXT,
      lead_time_days INTEGER DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      contact_person TEXT,
      email TEXT,
      phone TEXT,
      address TEXT,
      city TEXT,
      customer_type TEXT DEFAULT 'Wholesale',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT UNIQUE NOT NULL,
      sku TEXT UNIQUE NOT NULL,
      barcode TEXT UNIQUE NOT NULL,
      qr_code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      category_id INTEGER NOT NULL,
      supplier_id INTEGER,
      unit_of_measure TEXT NOT NULL DEFAULT 'pcs',
      purchase_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      min_stock_level INTEGER NOT NULL DEFAULT 10,
      reorder_quantity INTEGER NOT NULL DEFAULT 50,
      shelf_location TEXT,
      expiry_date TEXT,
      image_url TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (category_id) REFERENCES categories(id),
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      reserved_quantity INTEGER NOT NULL DEFAULT 0,
      shelf_location TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(product_id, warehouse_id),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number TEXT UNIQUE NOT NULL,
      supplier_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      order_date TEXT NOT NULL,
      expected_date TEXT,
      status TEXT NOT NULL DEFAULT 'Ordered',
      total_amount REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      ordered_qty INTEGER NOT NULL,
      received_qty INTEGER NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS grns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_number TEXT UNIQUE NOT NULL,
      po_id INTEGER,
      po_number TEXT,
      supplier_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      received_date TEXT NOT NULL,
      delivery_note_ref TEXT,
      document_url TEXT,
      document_name TEXT,
      status TEXT NOT NULL DEFAULT 'Pending Approval',
      notes TEXT,
      received_by INTEGER,
      approved_by INTEGER,
      approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE SET NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (received_by) REFERENCES users(id),
      FOREIGN KEY (approved_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS grn_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      ordered_qty INTEGER NOT NULL DEFAULT 0,
      received_qty INTEGER NOT NULL DEFAULT 0,
      accepted_qty INTEGER NOT NULL DEFAULT 0,
      damaged_qty INTEGER NOT NULL DEFAULT 0,
      missing_qty INTEGER NOT NULL DEFAULT 0,
      rejected_qty INTEGER NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      remarks TEXT,
      FOREIGN KEY (grn_id) REFERENCES grns(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS dispatches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      delivery_note_number TEXT UNIQUE NOT NULL,
      customer_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      destination_address TEXT NOT NULL,
      dispatch_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      carrier_name TEXT,
      vehicle_number TEXT,
      tracking_ref TEXT,
      notes TEXT,
      dispatched_by INTEGER,
      total_value REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (customer_id) REFERENCES customers(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (dispatched_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS dispatch_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dispatch_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      scanned_qty INTEGER NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      FOREIGN KEY (dispatch_id) REFERENCES dispatches(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference_no TEXT NOT NULL,
      product_id INTEGER NOT NULL,
      warehouse_id INTEGER NOT NULL,
      destination_warehouse_id INTEGER,
      movement_type TEXT NOT NULL,
      quantity_change INTEGER NOT NULL,
      previous_balance INTEGER NOT NULL,
      new_balance INTEGER NOT NULL,
      reason TEXT,
      user_id INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (destination_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_number TEXT UNIQUE NOT NULL,
      from_warehouse_id INTEGER NOT NULL,
      to_warehouse_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Requested',
      notes TEXT,
      requested_by INTEGER,
      approved_by INTEGER,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (requested_by) REFERENCES users(id),
      FOREIGN KEY (approved_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS stock_transfer_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL,
      FOREIGN KEY (transfer_id) REFERENCES stock_transfers(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id)
    );

    CREATE TABLE IF NOT EXISTS reconciliations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rec_number TEXT UNIQUE NOT NULL,
      warehouse_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      system_qty INTEGER NOT NULL,
      physical_qty INTEGER NOT NULL,
      variance INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft',
      reason TEXT,
      counted_by INTEGER,
      approved_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
      FOREIGN KEY (product_id) REFERENCES products(id),
      FOREIGN KEY (counted_by) REFERENCES users(id),
      FOREIGN KEY (approved_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alert_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      product_id INTEGER,
      warehouse_id INTEGER,
      message TEXT NOT NULL,
      is_acknowledged INTEGER NOT NULL DEFAULT 0,
      acknowledged_by INTEGER,
      acknowledged_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE CASCADE,
      FOREIGN KEY (acknowledged_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT,
      user_role TEXT,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_by INTEGER,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (created_by) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_inventory_prod_wh ON inventory(product_id, warehouse_id);
    CREATE INDEX IF NOT EXISTS idx_movements_created ON stock_movements(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_movements_product ON stock_movements(product_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
    CREATE INDEX IF NOT EXISTS idx_products_qr ON products(qr_code);
    CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
  `);
}

export function getOrCreateInventoryRow(db, productId, warehouseId) {
  let row = db.prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ?').get(productId, warehouseId);
  if (!row) {
    const product = db.prepare('SELECT shelf_location FROM products WHERE id = ?').get(productId);
    db.prepare(
      'INSERT INTO inventory (product_id, warehouse_id, quantity, reserved_quantity, shelf_location) VALUES (?, ?, 0, 0, ?)'
    ).run(productId, warehouseId, product?.shelf_location || 'A-01-01');
    row = db.prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ?').get(productId, warehouseId);
  }
  return row;
}

export function adjustStockAtomic(db, {
  productId,
  warehouseId,
  quantityChange,
  movementType,
  referenceNo,
  reason,
  userId,
  destinationWarehouseId = null,
  allowNegative = false,
}) {
  const inv = getOrCreateInventoryRow(db, productId, warehouseId);
  const prevBalance = inv.quantity;
  const newBalance = prevBalance + quantityChange;

  if (!allowNegative && newBalance < 0) {
    const product = db.prepare('SELECT name, sku FROM products WHERE id = ?').get(productId);
    throw new Error(
      `Insufficient stock for ${product?.name || 'Product'} (${product?.sku || productId}). Available: ${prevBalance}, Required: ${Math.abs(quantityChange)}`
    );
  }

  db.prepare(
    `UPDATE inventory SET quantity = ?, updated_at = datetime('now') WHERE product_id = ? AND warehouse_id = ?`
  ).run(newBalance, productId, warehouseId);

  db.prepare(
    `INSERT INTO stock_movements (reference_no, product_id, warehouse_id, destination_warehouse_id, movement_type, quantity_change, previous_balance, new_balance, reason, user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    referenceNo,
    productId,
    warehouseId,
    destinationWarehouseId,
    movementType,
    quantityChange,
    prevBalance,
    newBalance,
    reason || null,
    userId || null
  );

  // Sync automated alerts for this product
  syncProductAlerts(db, productId);

  return { previousBalance: prevBalance, newBalance };
}

export function syncProductAlerts(db, productId) {
  const product = db.prepare('SELECT id, name, sku, min_stock_level, expiry_date FROM products WHERE id = ?').get(productId);
  if (!product) return;

  const totalRow = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory WHERE product_id = ?').get(productId);
  const totalQty = totalRow.total;

  // Remove stale unresolved stock alerts if stock is now healthy
  if (totalQty > product.min_stock_level) {
    db.prepare(
      `DELETE FROM alerts WHERE product_id = ? AND alert_type IN ('low_stock', 'out_of_stock') AND is_acknowledged = 0`
    ).run(productId);
  } else if (totalQty === 0) {
    db.prepare(
      `DELETE FROM alerts WHERE product_id = ? AND alert_type = 'low_stock' AND is_acknowledged = 0`
    ).run(productId);
    const existing = db.prepare(
      `SELECT id FROM alerts WHERE product_id = ? AND alert_type = 'out_of_stock' AND is_acknowledged = 0`
    ).get(productId);
    if (!existing) {
      db.prepare(
        `INSERT INTO alerts (alert_type, severity, product_id, message) VALUES ('out_of_stock', 'critical', ?, ?)`
      ).run(productId, `${product.name} (${product.sku}) is completely out of stock across all warehouses.`);
    }
  } else {
    db.prepare(
      `DELETE FROM alerts WHERE product_id = ? AND alert_type = 'out_of_stock' AND is_acknowledged = 0`
    ).run(productId);
    const existing = db.prepare(
      `SELECT id FROM alerts WHERE product_id = ? AND alert_type = 'low_stock' AND is_acknowledged = 0`
    ).get(productId);
    const msg = `${product.name} (${product.sku}) is below minimum level (${totalQty} / ${product.min_stock_level} min).`;
    if (!existing) {
      db.prepare(
        `INSERT INTO alerts (alert_type, severity, product_id, message) VALUES ('low_stock', 'warning', ?, ?)`
      ).run(productId, msg);
    } else {
      db.prepare(`UPDATE alerts SET message = ? WHERE id = ?`).run(msg, existing.id);
    }
  }

  // Expiry check (within 45 days or already expired)
  if (product.expiry_date) {
    const expDate = new Date(product.expiry_date);
    const now = new Date();
    const diffDays = Math.ceil((expDate - now) / (1000 * 60 * 60 * 24));
    if (diffDays <= 45 && totalQty > 0) {
      const existingExp = db.prepare(
        `SELECT id FROM alerts WHERE product_id = ? AND alert_type = 'expiring' AND is_acknowledged = 0`
      ).get(productId);
      const sev = diffDays <= 0 ? 'critical' : 'warning';
      const msg = diffDays <= 0
        ? `${product.name} (${product.sku}) has EXPIRED on ${product.expiry_date} (${totalQty} units remaining).`
        : `${product.name} (${product.sku}) expires in ${diffDays} day(s) on ${product.expiry_date}.`;
      if (!existingExp) {
        db.prepare(
          `INSERT INTO alerts (alert_type, severity, product_id, message) VALUES ('expiring', ?, ?, ?)`
        ).run(sev, productId, msg);
      } else {
        db.prepare(`UPDATE alerts SET severity = ?, message = ? WHERE id = ?`).run(sev, msg, existingExp.id);
      }
    }
  }
}

export function generateCode(prefix, db, table, column) {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get();
  let next = (row.cnt || 0) + 1;
  while (true) {
    const candidate = `${prefix}-${String(next).padStart(4, '0')}`;
    const exists = db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ?`).get(candidate);
    if (!exists) return candidate;
    next++;
  }
}
