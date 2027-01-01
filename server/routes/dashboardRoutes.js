import express from 'express';
import { getDb } from '../db.js';
import { requireAuth, requirePerm } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

router.get('/dashboard', requirePerm('dashboard:read'), (req, res) => {
  const db = getDb();
  const warehouseId = req.query.warehouse_id ? Number(req.query.warehouse_id) : null;

  const whCond = warehouseId ? 'WHERE i.warehouse_id = ?' : '';
  const whParams = warehouseId ? [warehouseId] : [];

  const totalProducts = db.prepare(`SELECT COUNT(*) AS cnt FROM products WHERE status = 'active'`).get().cnt;

  const stockAgg = db.prepare(`
    SELECT COALESCE(SUM(i.quantity), 0) AS total_qty,
           COALESCE(SUM(i.quantity - i.reserved_quantity), 0) AS available_qty,
           COALESCE(SUM(i.quantity * p.purchase_price), 0) AS total_cost_value,
           COALESCE(SUM(i.quantity * p.selling_price), 0) AS total_retail_value
    FROM inventory i
    JOIN products p ON p.id = i.product_id
    ${whCond}
  `).get(...whParams);

  const productStockLevels = warehouseId
    ? db.prepare(`
        SELECT p.id, p.min_stock_level, COALESCE(i.quantity, 0) AS qty
        FROM products p
        LEFT JOIN inventory i ON i.product_id = p.id AND i.warehouse_id = ?
        WHERE p.status = 'active'
      `).all(warehouseId)
    : db.prepare(`
        SELECT p.id, p.min_stock_level, COALESCE(SUM(i.quantity), 0) AS qty
        FROM products p
        LEFT JOIN inventory i ON i.product_id = p.id
        WHERE p.status = 'active'
        GROUP BY p.id
      `).all();

  const lowStockCount = productStockLevels.filter((p) => p.qty > 0 && p.qty <= p.min_stock_level).length;
  const outOfStockCount = productStockLevels.filter((p) => p.qty === 0).length;

  const grnCond = warehouseId ? 'WHERE g.warehouse_id = ?' : '';
  const totalReceived = db.prepare(`
    SELECT COALESCE(SUM(gi.accepted_qty), 0) AS qty
    FROM grn_items gi
    JOIN grns g ON g.id = gi.grn_id
    ${grnCond}
  `).get(...whParams).qty;

  const dispCond = warehouseId ? 'WHERE d.warehouse_id = ?' : '';
  const totalDispatched = db.prepare(`
    SELECT COALESCE(SUM(di.quantity), 0) AS qty
    FROM dispatch_items di
    JOIN dispatches d ON d.id = di.dispatch_id
    ${dispCond}
  `).get(...whParams).qty;

  const movCond = warehouseId ? 'WHERE warehouse_id = ?' : '';
  const totalTransactions = db.prepare(`SELECT COUNT(*) AS cnt FROM stock_movements ${movCond}`).get(...whParams).cnt;

  const pendingGrns = db.prepare(`SELECT COUNT(*) AS cnt FROM grns ${warehouseId ? 'WHERE warehouse_id = ? AND' : 'WHERE'} status = 'Pending Approval'`).get(...whParams).cnt;
  const activeAlerts = db.prepare(`SELECT COUNT(*) AS cnt FROM alerts WHERE is_acknowledged = 0`).get().cnt;
  const openPOs = db.prepare(`SELECT COUNT(*) AS cnt FROM purchase_orders WHERE status IN ('Ordered', 'Partial')`).get().cnt;

  // Stock movement trend (last 14 days)
  const rawMovs = db.prepare(`
    SELECT substr(created_at, 1, 10) AS day,
           SUM(CASE WHEN movement_type IN ('IN', 'TRANSFER_IN') THEN quantity_change ELSE 0 END) AS inbound,
           SUM(CASE WHEN movement_type IN ('OUT', 'TRANSFER_OUT') THEN ABS(quantity_change) ELSE 0 END) AS outbound,
           SUM(CASE WHEN movement_type IN ('DAMAGED', 'EXPIRED', 'MISSING', 'ADJUSTMENT') THEN ABS(quantity_change) ELSE 0 END) AS adjustments
    FROM stock_movements
    ${warehouseId ? 'WHERE warehouse_id = ? AND' : 'WHERE'} date(created_at) >= date('now', '-14 days')
    GROUP BY substr(created_at, 1, 10)
    ORDER BY day ASC
  `).all(...whParams);

  const movMap = new Map(rawMovs.map((r) => [r.day, r]));
  const movementSeries = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const found = movMap.get(key);
    movementSeries.push({
      date: key.slice(5),
      fullDate: key,
      inbound: found ? found.inbound : 0,
      outbound: found ? found.outbound : 0,
      adjustments: found ? found.adjustments : 0,
    });
  }

  // Category distribution
  const categoryBreakdown = db.prepare(`
    SELECT c.name,
           COALESCE(SUM(i.quantity), 0) AS qty,
           ROUND(COALESCE(SUM(i.quantity * p.purchase_price), 0), 2) AS value
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id AND p.status = 'active'
    LEFT JOIN inventory i ON i.product_id = p.id ${warehouseId ? 'AND i.warehouse_id = ?' : ''}
    GROUP BY c.id
    ORDER BY value DESC
  `).all(...whParams);

  // Warehouse performance statistics
  const warehouseStats = db.prepare(`
    SELECT w.id, w.code, w.name, w.location, w.capacity, w.manager_name,
           COALESCE(SUM(i.quantity), 0) AS stock_qty,
           COUNT(DISTINCT CASE WHEN i.quantity > 0 THEN i.product_id END) AS sku_count,
           ROUND(COALESCE(SUM(i.quantity * p.purchase_price), 0), 2) AS stock_value,
           (SELECT COUNT(*) FROM grns g WHERE g.warehouse_id = w.id) AS grn_count,
           (SELECT COUNT(*) FROM dispatches d WHERE d.warehouse_id = w.id) AS dispatch_count
    FROM warehouses w
    LEFT JOIN inventory i ON i.warehouse_id = w.id
    LEFT JOIN products p ON p.id = i.product_id
    WHERE w.status = 'active'
    GROUP BY w.id
    ORDER BY w.id ASC
  `).all().map((w) => ({
    ...w,
    utilization_pct: w.capacity > 0 ? Math.min(100, Math.round((w.stock_qty / w.capacity) * 1000) / 10) : 0,
  }));

  // Recent warehouse activities
  const recentActivities = db.prepare(`
    SELECT m.*, p.name AS product_name, p.sku, w.name AS warehouse_name, u.full_name AS user_name
    FROM stock_movements m
    JOIN products p ON p.id = m.product_id
    JOIN warehouses w ON w.id = m.warehouse_id
    LEFT JOIN users u ON u.id = m.user_id
    ${warehouseId ? 'WHERE m.warehouse_id = ?' : ''}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 12
  `).all(...whParams);

  // Recent alerts
  const topAlerts = db.prepare(`
    SELECT a.*, p.name AS product_name, p.sku
    FROM alerts a
    LEFT JOIN products p ON p.id = a.product_id
    WHERE a.is_acknowledged = 0
    ORDER BY CASE a.severity WHEN 'critical' THEN 1 WHEN 'warning' THEN 2 ELSE 3 END, a.created_at DESC
    LIMIT 6
  `).all();

  res.json({
    kpis: {
      totalProducts,
      totalStockQty: stockAgg.total_qty,
      availableStock: stockAgg.available_qty,
      totalCostValue: Math.round(stockAgg.total_cost_value * 100) / 100,
      totalRetailValue: Math.round(stockAgg.total_retail_value * 100) / 100,
      totalGoodsReceived: totalReceived,
      totalGoodsDispatched: totalDispatched,
      lowStockCount,
      outOfStockCount,
      totalTransactions,
      pendingGrns,
      activeAlerts,
      openPOs,
    },
    movementSeries,
    categoryBreakdown,
    warehouseStats,
    recentActivities,
    topAlerts,
  });
});

export default router;
