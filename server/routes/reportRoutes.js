import express from 'express';
import { getDb } from '../db.js';
import { requireAuth, requirePerm, logAudit } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

// --- ALERTS ---
router.get('/alerts', requirePerm('alerts:read'), (req, res) => {
  const db = getDb();
  const alerts = db.prepare(`
    SELECT a.*, p.name AS product_name, p.sku, p.min_stock_level, p.reorder_quantity, p.supplier_id,
           p.purchase_price, p.expiry_date, s.name AS supplier_name,
           COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.product_id = p.id), 0) AS current_stock,
           u.full_name AS acknowledged_by_name
    FROM alerts a
    LEFT JOIN products p ON p.id = a.product_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN users u ON u.id = a.acknowledged_by
    ORDER BY a.is_acknowledged ASC, CASE a.severity WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, a.created_at DESC
  `).all();

  const replenishment = db.prepare(`
    SELECT p.id, p.product_code, p.sku, p.name, c.name AS category_name, s.id AS supplier_id, s.name AS supplier_name,
           p.min_stock_level, p.reorder_quantity, p.purchase_price, p.unit_of_measure,
           COALESCE(SUM(i.quantity), 0) AS current_stock
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN suppliers s ON s.id = p.supplier_id
    LEFT JOIN inventory i ON i.product_id = p.id
    WHERE p.status = 'active'
    GROUP BY p.id
    HAVING current_stock <= p.min_stock_level
    ORDER BY current_stock ASC
  `).all().map((p) => ({
    ...p,
    suggested_order_qty: Math.max(p.reorder_quantity, p.min_stock_level * 2 - p.current_stock),
    estimated_cost: Math.round(Math.max(p.reorder_quantity, p.min_stock_level * 2 - p.current_stock) * p.purchase_price * 100) / 100,
    urgency: p.current_stock === 0 ? 'OUT OF STOCK' : 'LOW STOCK',
  }));

  res.json({ alerts, replenishment });
});

router.post('/alerts/:id/acknowledge', requirePerm('alerts:write'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  db.prepare(`UPDATE alerts SET is_acknowledged = 1, acknowledged_by = ?, acknowledged_at = datetime('now') WHERE id = ?`).run(req.user.id, id);
  logAudit(db, req, 'ACK_ALERT', 'alert', id, 'Acknowledged inventory alert');
  res.json({ ok: true });
});

router.post('/alerts/acknowledge-all', requirePerm('alerts:write'), (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE alerts SET is_acknowledged = 1, acknowledged_by = ?, acknowledged_at = datetime('now') WHERE is_acknowledged = 0`).run(req.user.id);
  logAudit(db, req, 'ACK_ALL_ALERTS', 'alert', 'all', 'Acknowledged all active alerts');
  res.json({ ok: true });
});

// --- COMPREHENSIVE REPORTS ---
router.get('/reports/:type', requirePerm('reports:read'), (req, res) => {
  const db = getDb();
  const { type } = req.params;
  const { date_from, date_to, category_id, supplier_id, warehouse_id, user_id, product_id } = req.query;

  let title = 'Report';
  let columns = [];
  let rows = [];
  let summary = {};

  if (type === 'daily_activity' || type === 'stock_movement') {
    title = type === 'daily_activity' ? 'Daily Warehouse Activity Report' : 'Stock Movement Report';
    const where = [];
    const params = [];
    if (date_from) { where.push('date(m.created_at) >= ?'); params.push(date_from); }
    if (date_to) { where.push('date(m.created_at) <= ?'); params.push(date_to); }
    if (warehouse_id) { where.push('m.warehouse_id = ?'); params.push(Number(warehouse_id)); }
    if (product_id) { where.push('m.product_id = ?'); params.push(Number(product_id)); }
    if (category_id) { where.push('p.category_id = ?'); params.push(Number(category_id)); }
    if (supplier_id) { where.push('p.supplier_id = ?'); params.push(Number(supplier_id)); }
    if (user_id) { where.push('m.user_id = ?'); params.push(Number(user_id)); }
    if (type === 'daily_activity' && !date_from && !date_to) {
      where.push("date(m.created_at) >= date('now', '-7 days')");
    }

    rows = db.prepare(`
      SELECT substr(m.created_at, 1, 16) AS date, m.reference_no, m.movement_type,
             p.sku, p.name AS product_name, c.name AS category, w.name AS warehouse,
             m.previous_balance, m.quantity_change, m.new_balance, u.full_name AS employee, m.reason
      FROM stock_movements m
      JOIN products p ON p.id = m.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      JOIN warehouses w ON w.id = m.warehouse_id
      LEFT JOIN users u ON u.id = m.user_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY m.created_at DESC
    `).all(...params);

    columns = [
      { key: 'date', label: 'Timestamp' },
      { key: 'reference_no', label: 'Reference' },
      { key: 'movement_type', label: 'Type' },
      { key: 'sku', label: 'SKU' },
      { key: 'product_name', label: 'Product' },
      { key: 'warehouse', label: 'Warehouse' },
      { key: 'previous_balance', label: 'Prev Bal' },
      { key: 'quantity_change', label: 'Change' },
      { key: 'new_balance', label: 'New Bal' },
      { key: 'employee', label: 'Employee' },
    ];
    summary = {
      totalRecords: rows.length,
      totalIn: rows.filter((r) => r.quantity_change > 0).reduce((s, r) => s + r.quantity_change, 0),
      totalOut: Math.abs(rows.filter((r) => r.quantity_change < 0).reduce((s, r) => s + r.quantity_change, 0)),
    };
  } else if (type === 'inventory_periodic' || type === 'inventory_valuation') {
    title = type === 'inventory_valuation' ? 'Inventory Valuation Report' : 'Weekly & Monthly Inventory Report';
    const where = ["p.status = 'active'"];
    const params = [];
    let whJoin = 'LEFT JOIN inventory i ON i.product_id = p.id';
    if (warehouse_id) { whJoin = 'LEFT JOIN inventory i ON i.product_id = p.id AND i.warehouse_id = ?'; params.push(Number(warehouse_id)); }
    if (category_id) { where.push('p.category_id = ?'); params.push(Number(category_id)); }
    if (supplier_id) { where.push('p.supplier_id = ?'); params.push(Number(supplier_id)); }
    if (product_id) { where.push('p.id = ?'); params.push(Number(product_id)); }

    rows = db.prepare(`
      SELECT p.product_code, p.sku, p.name AS product_name, c.name AS category, s.name AS supplier,
             COALESCE(SUM(i.quantity), 0) AS qty, p.unit_of_measure AS uom, p.min_stock_level AS min_level,
             p.purchase_price AS unit_cost, p.selling_price AS unit_price,
             ROUND(COALESCE(SUM(i.quantity), 0) * p.purchase_price, 2) AS cost_value,
             ROUND(COALESCE(SUM(i.quantity), 0) * p.selling_price, 2) AS retail_value
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      ${whJoin}
      WHERE ${where.join(' AND ')}
      GROUP BY p.id
      ORDER BY cost_value DESC
    `).all(...params);

    columns = [
      { key: 'sku', label: 'SKU' },
      { key: 'product_name', label: 'Product' },
      { key: 'category', label: 'Category' },
      { key: 'supplier', label: 'Supplier' },
      { key: 'qty', label: 'Stock Qty' },
      { key: 'unit_cost', label: 'Unit Cost ($)' },
      { key: 'cost_value', label: 'Cost Value ($)' },
      { key: 'retail_value', label: 'Retail Value ($)' },
    ];
    summary = {
      totalSKUs: rows.length,
      totalUnits: rows.reduce((s, r) => s + r.qty, 0),
      totalCostValue: Math.round(rows.reduce((s, r) => s + r.cost_value, 0) * 100) / 100,
      totalRetailValue: Math.round(rows.reduce((s, r) => s + r.retail_value, 0) * 100) / 100,
    };
  } else if (type === 'receiving') {
    title = 'Goods Receiving Report (GRN)';
    const where = [];
    const params = [];
    if (date_from) { where.push('date(g.received_date) >= ?'); params.push(date_from); }
    if (date_to) { where.push('date(g.received_date) <= ?'); params.push(date_to); }
    if (warehouse_id) { where.push('g.warehouse_id = ?'); params.push(Number(warehouse_id)); }
    if (supplier_id) { where.push('g.supplier_id = ?'); params.push(Number(supplier_id)); }
    if (user_id) { where.push('g.received_by = ?'); params.push(Number(user_id)); }

    rows = db.prepare(`
      SELECT g.grn_number, substr(g.received_date, 1, 10) AS date, g.po_number, s.name AS supplier,
             w.name AS warehouse, g.status, u.full_name AS received_by,
             SUM(gi.ordered_qty) AS ordered_qty, SUM(gi.received_qty) AS received_qty,
             SUM(gi.accepted_qty) AS accepted_qty, SUM(gi.damaged_qty) AS damaged_qty,
             ROUND(SUM(gi.accepted_qty * gi.unit_price), 2) AS total_value
      FROM grns g
      JOIN suppliers s ON s.id = g.supplier_id
      JOIN warehouses w ON w.id = g.warehouse_id
      LEFT JOIN grn_items gi ON gi.grn_id = g.id
      LEFT JOIN users u ON u.id = g.received_by
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      GROUP BY g.id
      ORDER BY g.received_date DESC
    `).all(...params);

    columns = [
      { key: 'grn_number', label: 'GRN #' },
      { key: 'date', label: 'Date' },
      { key: 'po_number', label: 'PO #' },
      { key: 'supplier', label: 'Supplier' },
      { key: 'warehouse', label: 'Warehouse' },
      { key: 'ordered_qty', label: 'Ordered' },
      { key: 'accepted_qty', label: 'Accepted' },
      { key: 'damaged_qty', label: 'Damaged' },
      { key: 'total_value', label: 'Value ($)' },
      { key: 'status', label: 'Status' },
    ];
    summary = {
      totalGRNs: rows.length,
      totalAccepted: rows.reduce((s, r) => s + (r.accepted_qty || 0), 0),
      totalDamaged: rows.reduce((s, r) => s + (r.damaged_qty || 0), 0),
      totalValue: Math.round(rows.reduce((s, r) => s + (r.total_value || 0), 0) * 100) / 100,
    };
  } else if (type === 'dispatch') {
    title = 'Goods Dispatch Report';
    const where = [];
    const params = [];
    if (date_from) { where.push('date(d.dispatch_date) >= ?'); params.push(date_from); }
    if (date_to) { where.push('date(d.dispatch_date) <= ?'); params.push(date_to); }
    if (warehouse_id) { where.push('d.warehouse_id = ?'); params.push(Number(warehouse_id)); }
    if (user_id) { where.push('d.dispatched_by = ?'); params.push(Number(user_id)); }

    rows = db.prepare(`
      SELECT d.delivery_note_number, substr(d.dispatch_date, 1, 10) AS date, c.name AS customer,
             c.city, w.name AS warehouse, d.carrier_name, d.status,
             u.full_name AS dispatched_by, COALESCE(SUM(di.quantity), 0) AS total_qty,
             ROUND(d.total_value, 2) AS total_value
      FROM dispatches d
      JOIN customers c ON c.id = d.customer_id
      JOIN warehouses w ON w.id = d.warehouse_id
      LEFT JOIN dispatch_items di ON di.dispatch_id = d.id
      LEFT JOIN users u ON u.id = d.dispatched_by
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      GROUP BY d.id
      ORDER BY d.dispatch_date DESC
    `).all(...params);

    columns = [
      { key: 'delivery_note_number', label: 'DN #' },
      { key: 'date', label: 'Date' },
      { key: 'customer', label: 'Customer' },
      { key: 'warehouse', label: 'Warehouse' },
      { key: 'total_qty', label: 'Qty' },
      { key: 'total_value', label: 'Value ($)' },
      { key: 'carrier_name', label: 'Carrier' },
      { key: 'dispatched_by', label: 'Employee' },
      { key: 'status', label: 'Status' },
    ];
    summary = {
      totalDispatches: rows.length,
      totalQty: rows.reduce((s, r) => s + (r.total_qty || 0), 0),
      totalValue: Math.round(rows.reduce((s, r) => s + (r.total_value || 0), 0) * 100) / 100,
    };
  } else if (type === 'low_stock' || type === 'out_of_stock') {
    title = type === 'out_of_stock' ? 'Out-of-Stock Products Report' : 'Low-Stock & Replenishment Report';
    const cond = type === 'out_of_stock' ? 'qty = 0' : 'qty > 0 AND qty <= p.min_stock_level';
    const params = [];
    const where = ["p.status = 'active'"];
    let whJoin = 'LEFT JOIN inventory i ON i.product_id = p.id';
    if (warehouse_id) { whJoin = 'LEFT JOIN inventory i ON i.product_id = p.id AND i.warehouse_id = ?'; params.push(Number(warehouse_id)); }
    if (category_id) { where.push('p.category_id = ?'); params.push(Number(category_id)); }
    if (supplier_id) { where.push('p.supplier_id = ?'); params.push(Number(supplier_id)); }

    rows = db.prepare(`
      SELECT p.sku, p.name AS product_name, c.name AS category, s.name AS supplier,
             COALESCE(SUM(i.quantity), 0) AS qty, p.min_stock_level AS min_level,
             p.reorder_quantity AS reorder_qty, p.purchase_price AS unit_cost,
             ROUND(p.reorder_quantity * p.purchase_price, 2) AS est_restock_cost
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      ${whJoin}
      WHERE ${where.join(' AND ')}
      GROUP BY p.id
      HAVING ${cond}
      ORDER BY qty ASC
    `).all(...params);

    columns = [
      { key: 'sku', label: 'SKU' },
      { key: 'product_name', label: 'Product' },
      { key: 'category', label: 'Category' },
      { key: 'supplier', label: 'Supplier' },
      { key: 'qty', label: 'Current Qty' },
      { key: 'min_level', label: 'Min Level' },
      { key: 'reorder_qty', label: 'Reorder Qty' },
      { key: 'est_restock_cost', label: 'Est. Cost ($)' },
    ];
    summary = {
      count: rows.length,
      estimatedRestockCost: Math.round(rows.reduce((s, r) => s + r.est_restock_cost, 0) * 100) / 100,
    };
  } else if (type === 'damaged_expired') {
    title = 'Damaged, Expired & Missing Goods Report';
    const where = ["m.movement_type IN ('DAMAGED', 'EXPIRED', 'MISSING')"];
    const params = [];
    if (date_from) { where.push('date(m.created_at) >= ?'); params.push(date_from); }
    if (date_to) { where.push('date(m.created_at) <= ?'); params.push(date_to); }
    if (warehouse_id) { where.push('m.warehouse_id = ?'); params.push(Number(warehouse_id)); }

    rows = db.prepare(`
      SELECT substr(m.created_at, 1, 10) AS date, m.reference_no, m.movement_type AS issue_type,
             p.sku, p.name AS product_name, w.name AS warehouse, ABS(m.quantity_change) AS qty_lost,
             ROUND(ABS(m.quantity_change) * p.purchase_price, 2) AS loss_value,
             u.full_name AS reported_by, m.reason
      FROM stock_movements m
      JOIN products p ON p.id = m.product_id
      JOIN warehouses w ON w.id = m.warehouse_id
      LEFT JOIN users u ON u.id = m.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY m.created_at DESC
    `).all(...params);

    columns = [
      { key: 'date', label: 'Date' },
      { key: 'reference_no', label: 'Ref #' },
      { key: 'issue_type', label: 'Type' },
      { key: 'sku', label: 'SKU' },
      { key: 'product_name', label: 'Product' },
      { key: 'warehouse', label: 'Warehouse' },
      { key: 'qty_lost', label: 'Units Lost' },
      { key: 'loss_value', label: 'Loss Value ($)' },
      { key: 'reported_by', label: 'Reported By' },
    ];
    summary = {
      incidents: rows.length,
      totalUnitsLost: rows.reduce((s, r) => s + r.qty_lost, 0),
      totalLossValue: Math.round(rows.reduce((s, r) => s + r.loss_value, 0) * 100) / 100,
    };
  } else if (type === 'turnover') {
    title = 'Product Movement & Turnover Report';
    rows = db.prepare(`
      SELECT p.sku, p.name AS product_name, c.name AS category,
             COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.product_id = p.id), 0) AS current_stock,
             COALESCE((SELECT SUM(CASE WHEN m.movement_type = 'IN' THEN m.quantity_change ELSE 0 END) FROM stock_movements m WHERE m.product_id = p.id), 0) AS total_in,
             COALESCE((SELECT SUM(CASE WHEN m.movement_type = 'OUT' THEN ABS(m.quantity_change) ELSE 0 END) FROM stock_movements m WHERE m.product_id = p.id), 0) AS total_out
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.status = 'active'
      ORDER BY total_out DESC
    `).all().map((r) => ({
      ...r,
      turnover_ratio: r.current_stock > 0 ? Math.round((r.total_out / r.current_stock) * 100) / 100 : r.total_out > 0 ? 9.99 : 0,
      velocity: r.total_out >= 30 ? 'Fast Moving' : r.total_out >= 10 ? 'Moderate' : 'Slow Moving',
    }));

    columns = [
      { key: 'sku', label: 'SKU' },
      { key: 'product_name', label: 'Product' },
      { key: 'category', label: 'Category' },
      { key: 'current_stock', label: 'On Hand' },
      { key: 'total_in', label: 'Total In' },
      { key: 'total_out', label: 'Total Out' },
      { key: 'turnover_ratio', label: 'Turnover Ratio' },
      { key: 'velocity', label: 'Classification' },
    ];
    summary = {
      fastMoving: rows.filter((r) => r.velocity === 'Fast Moving').length,
      moderate: rows.filter((r) => r.velocity === 'Moderate').length,
      slowMoving: rows.filter((r) => r.velocity === 'Slow Moving').length,
    };
  } else if (type === 'employee_performance') {
    title = 'Employee Performance Report';
    rows = db.prepare(`
      SELECT u.employee_code, u.full_name AS employee, r.name AS role,
             (SELECT COUNT(*) FROM grns g WHERE g.received_by = u.id) AS grns_processed,
             (SELECT COUNT(*) FROM dispatches d WHERE d.dispatched_by = u.id) AS dispatches_handled,
             (SELECT COUNT(*) FROM stock_movements m WHERE m.user_id = u.id) AS movements_logged,
             (SELECT COUNT(*) FROM reconciliations rc WHERE rc.counted_by = u.id) AS counts_completed
      FROM users u
      JOIN roles r ON r.id = u.role_id
      ORDER BY movements_logged DESC
    `).all();

    columns = [
      { key: 'employee_code', label: 'Emp Code' },
      { key: 'employee', label: 'Employee' },
      { key: 'role', label: 'Role' },
      { key: 'grns_processed', label: 'GRNs' },
      { key: 'dispatches_handled', label: 'Dispatches' },
      { key: 'movements_logged', label: 'Transactions' },
      { key: 'counts_completed', label: 'Cycle Counts' },
    ];
    summary = {
      totalStaff: rows.length,
      totalTransactions: rows.reduce((s, r) => s + r.movements_logged, 0),
    };
  } else if (type === 'warehouse_productivity') {
    title = 'Warehouse Productivity Report';
    rows = db.prepare(`
      SELECT w.code, w.name AS warehouse, w.location, w.capacity,
             COALESCE((SELECT SUM(i.quantity) FROM inventory i WHERE i.warehouse_id = w.id), 0) AS stock_qty,
             (SELECT COUNT(*) FROM grns g WHERE g.warehouse_id = w.id) AS total_grns,
             (SELECT COUNT(*) FROM dispatches d WHERE d.warehouse_id = w.id) AS total_dispatches,
             (SELECT COUNT(*) FROM stock_movements m WHERE m.warehouse_id = w.id) AS total_tx,
             ROUND(COALESCE((SELECT SUM(i.quantity * p.purchase_price) FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.warehouse_id = w.id), 0), 2) AS stock_value
      FROM warehouses w
      WHERE w.status = 'active'
    `).all().map((r) => ({
      ...r,
      utilization: `${r.capacity > 0 ? Math.min(100, Math.round((r.stock_qty / r.capacity) * 1000) / 10) : 0}%`,
    }));

    columns = [
      { key: 'code', label: 'Code' },
      { key: 'warehouse', label: 'Warehouse' },
      { key: 'location', label: 'Location' },
      { key: 'stock_qty', label: 'Stock Units' },
      { key: 'utilization', label: 'Utilization' },
      { key: 'total_grns', label: 'GRNs' },
      { key: 'total_dispatches', label: 'Dispatches' },
      { key: 'total_tx', label: 'Movements' },
      { key: 'stock_value', label: 'Value ($)' },
    ];
    summary = {
      warehouses: rows.length,
      combinedValue: Math.round(rows.reduce((s, r) => s + r.stock_value, 0) * 100) / 100,
    };
  } else {
    return res.status(400).json({ error: `Unknown report type "${type}".` });
  }

  res.json({ type, title, generatedAt: new Date().toISOString(), columns, rows, summary });
});

export default router;
