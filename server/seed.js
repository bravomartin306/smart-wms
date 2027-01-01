import { getDb, initSchema, syncProductAlerts, DB_PATH, BACKUPS_DIR } from './db.js';
import { hashPassword, ROLE_PERMISSIONS } from './auth.js';
import fs from 'fs';
import path from 'path';

function daysFromNow(offset) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

function dtDaysAgo(days, hour = 10, min = 30) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, min, 0, 0);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export function seedDatabase({ force = false, withDemoStock = false } = {}) {
  initSchema();
  const db = getDb();

  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (existingUsers > 0 && !force) {
    return false;
  }

  if (force) {
    db.pragma('foreign_keys = OFF');
    const tables = [
      'backups', 'audit_logs', 'alerts', 'reconciliations', 'stock_transfer_items',
      'stock_transfers', 'stock_movements', 'dispatch_items', 'dispatches',
      'grn_items', 'grns', 'purchase_order_items', 'purchase_orders',
      'inventory', 'products', 'customers', 'suppliers', 'categories',
      'users', 'warehouses', 'roles',
    ];
    for (const t of tables) {
      db.prepare(`DELETE FROM ${t}`).run();
      db.prepare(`DELETE FROM sqlite_sequence WHERE name = ?`).run(t);
    }
    db.pragma('foreign_keys = ON');
  }

  const runSeed = db.transaction(() => {
    // 1. Roles
    const roleDescriptions = {
      'System Administrator': 'Full system control including user management, security, audit logs, and database backups.',
      'Warehouse Manager': 'Oversees warehouse operations, approves GRNs/transfers/reconciliations, views reports & alerts.',
      'Inventory Controller': 'Manages product catalog, stock adjustments, transfers, cycle counts, and inventory reports.',
      'Receiving Officer': 'Records incoming deliveries, generates GRNs, scans barcodes, and verifies purchase orders.',
      'Dispatch Officer': 'Processes outgoing customer orders, generates delivery notes, scans picks, and dispatches stock.',
      'Auditor': 'Read-only access to inventory, transactions, audit logs, and downloadable compliance reports.',
    };
    const insertRole = db.prepare('INSERT INTO roles (name, description, permissions) VALUES (?, ?, ?)');
    const roleIds = {};
    for (const [name, perms] of Object.entries(ROLE_PERMISSIONS)) {
      const info = insertRole.run(name, roleDescriptions[name], JSON.stringify(perms));
      roleIds[name] = info.lastInsertRowid;
    }

    // 2. Warehouses
    const insertWh = db.prepare(`
      INSERT INTO warehouses (code, name, location, address, manager_name, phone, capacity, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
    `);
    const whNairobi = insertWh.run(
      'WH-NBO-01', 'Nairobi Central Hub', 'Nairobi, Kenya',
      'Industrial Area, Enterprise Road Plot 42', 'David Kamau', '+254 712 340 100', 18000
    ).lastInsertRowid;
    const whMombasa = insertWh.run(
      'WH-MBA-02', 'Mombasa Port Depot', 'Mombasa, Kenya',
      'Changamwe Logistics Park, Gate 4', 'Amina Hassan', '+254 722 890 210', 14000
    ).lastInsertRowid;
    const whKisumu = insertWh.run(
      'WH-KSM-03', 'Kisumu Distribution Center', 'Kisumu, Kenya',
      'Kibos Road Industrial Zone, Block B', 'Brian Ochieng', '+254 733 551 300', 8500
    ).lastInsertRowid;

    // 3. Users (default demo password: @2027)
    const pw = hashPassword('@2027');
    const insertUser = db.prepare(`
      INSERT INTO users (employee_code, full_name, email, password_hash, role_id, warehouse_id, phone, status, last_login)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)
    `);
    const uAdmin = insertUser.run('EMP-001', 'Sarah Wanjiku', 'smart warehouse', pw, roleIds['System Administrator'], whNairobi, '+254 700 100 001', dtDaysAgo(0, 9, 15)).lastInsertRowid;
    const uMgr = insertUser.run('EMP-002', 'David Kamau', 'manager@smartwms.co.ke', pw, roleIds['Warehouse Manager'], whNairobi, '+254 700 100 002', dtDaysAgo(0, 8, 45)).lastInsertRowid;
    const uCtrl = insertUser.run('EMP-003', 'Grace Muthoni', 'controller@smartwms.co.ke', pw, roleIds['Inventory Controller'], whNairobi, '+254 700 100 003', dtDaysAgo(1, 14, 20)).lastInsertRowid;
    const uRecv = insertUser.run('EMP-004', 'Samuel Kiprop', 'receiving@smartwms.co.ke', pw, roleIds['Receiving Officer'], whNairobi, '+254 700 100 004', dtDaysAgo(0, 7, 55)).lastInsertRowid;
    const uDisp = insertUser.run('EMP-005', 'Faith Njeri', 'dispatch@smartwms.co.ke', pw, roleIds['Dispatch Officer'], whNairobi, '+254 700 100 005', dtDaysAgo(0, 10, 5)).lastInsertRowid;
    const uAudit = insertUser.run('EMP-006', 'Peter Otieno', 'auditor@smartwms.co.ke', pw, roleIds['Auditor'], null, '+254 700 100 006', dtDaysAgo(2, 11, 40)).lastInsertRowid;

    // 4. Categories
    const insertCat = db.prepare('INSERT INTO categories (code, name, description) VALUES (?, ?, ?)');
    const cats = {
      electronics: insertCat.run('CAT-ELC', 'Electronics & Tech', 'Computers, barcode scanners, networking gear, and accessories').lastInsertRowid,
      industrial: insertCat.run('CAT-IND', 'Industrial Hardware', 'Power tools, fasteners, pumps, and maintenance equipment').lastInsertRowid,
      packaging: insertCat.run('CAT-PKG', 'Packaging Materials', 'Corrugated cartons, stretch wrap, pallets, and tape').lastInsertRowid,
      safety: insertCat.run('CAT-PPE', 'Safety & PPE', 'Helmets, gloves, safety boots, vests, and respirators').lastInsertRowid,
      fmcg: insertCat.run('CAT-FMC', 'FMCG & Beverages', 'Fast-moving consumer staples and packaged goods').lastInsertRowid,
      pharma: insertCat.run('CAT-MED', 'Medical & Pharma', 'Temperature-sensitive supplies, diagnostics, and consumables').lastInsertRowid,
      auto: insertCat.run('CAT-AUT', 'Automotive Parts', 'Filters, lubricants, batteries, and fleet spares').lastInsertRowid,
      solar: insertCat.run('CAT-SOL', 'Solar & Electrical', 'Inverters, panels, LED lighting, and cabling').lastInsertRowid,
    };

    // 5. Suppliers
    const insertSup = db.prepare(`
      INSERT INTO suppliers (code, name, contact_person, email, phone, address, tax_pin, lead_time_days)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const supApex = insertSup.run('SUP-001', 'Apex Global Supply Ltd', 'James Mwangi', 'orders@apexglobal.co.ke', '+254 720 111 222', 'Westlands Business Park, Nairobi', 'P051234567A', 4).lastInsertRowid;
    const supCoast = insertSup.run('SUP-002', 'Coastal Industrial Imports', 'Hassan Ali', 'sales@coastalimports.co.ke', '+254 722 333 444', 'Moi Avenue, Mombasa', 'P051876543B', 7).lastInsertRowid;
    const supPack = insertSup.run('SUP-003', 'East Africa Packaging Co.', 'Lucy Achieng', 'supply@eapackaging.co.ke', '+254 733 555 666', 'Athi River EPZ, Machakos', 'P051445566C', 3).lastInsertRowid;
    const supMed = insertSup.run('SUP-004', 'MedCore Distributors', 'Dr. Esther Karanja', 'procurement@medcore.co.ke', '+254 711 777 888', 'Upper Hill Medical Plaza, Nairobi', 'P051998877D', 5).lastInsertRowid;
    const supSol = insertSup.run('SUP-005', 'SunVolt Energy Systems', 'Kevin Mutua', 'dispatch@sunvolt.co.ke', '+254 790 222 333', 'Thika Road Mall Annex, Nairobi', 'P051332211E', 6).lastInsertRowid;
    const supSaf = insertSup.run('SUP-006', 'SafeGuard Pro Gear', 'Daniel Kipchoge', 'b2b@safeguardpro.co.ke', '+254 705 666 999', 'Lunga Lunga Road, Industrial Area', 'P051667788F', 4).lastInsertRowid;

    // 6. Customers
    const insertCust = db.prepare(`
      INSERT INTO customers (code, name, contact_person, email, phone, address, city, customer_type)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const custRift = insertCust.run('CUS-001', 'Rift Valley Retail Group', 'Martin Chebet', 'receiving@riftvalleyretail.co.ke', '+254 721 100 200', 'Kenyatta Avenue, Plot 18', 'Nakuru', 'Retail Chain').lastInsertRowid;
    const custMetro = insertCust.run('CUS-002', 'MetroMart Superstores', 'Beatrice Njoroge', 'logistics@metromart.co.ke', '+254 722 200 300', 'Mombasa Road, Gateway Hub', 'Nairobi', 'Wholesale').lastInsertRowid;
    const custLake = insertCust.run('CUS-003', 'LakeView Manufacturing', 'George Omondi', 'stores@lakeviewmfg.co.ke', '+254 734 300 400', 'Obote Road Industrial Estate', 'Kisumu', 'Manufacturer').lastInsertRowid;
    const custHarbor = insertCust.run('CUS-004', 'HarborLine Fleet Services', 'Fatuma Salim', 'parts@harborline.co.ke', '+254 715 400 500', 'Kipevu Port Access Road', 'Mombasa', 'Enterprise').lastInsertRowid;
    const custMedC = insertCust.run('CUS-005', 'Highland Health Clinics', 'Ruth Wairimu', 'pharmacy@highlandhealth.co.ke', '+254 708 500 600', 'Kimathi Way, Suite 4', 'Nyeri', 'Healthcare').lastInsertRowid;
    const custBuild = insertCust.run('CUS-006', 'BuildRight Contractors', 'Joseph Maina', 'site@buildright.co.ke', '+254 791 600 700', 'Eastern Bypass, Ruiru', 'Kiambu', 'Contractor').lastInsertRowid;

    if (withDemoStock) {
    // 7. Products (24 rich items including low stock, out of stock, and expiring items)
    const productDefs = [
      { code: 'PRD-0001', sku: 'ELC-SCN-201', bc: '6161100001012', name: 'Wireless 2D Barcode Scanner', desc: 'USB/Bluetooth omnidirectional handheld QR & barcode scanner with charging cradle', cat: cats.electronics, sup: supApex, uom: 'unit', buy: 48, sell: 79, min: 15, reorder: 40, shelf: 'A-01-02', exp: null, nbo: 42, mba: 18, ksm: 9 },
      { code: 'PRD-0002', sku: 'ELC-PRT-304', bc: '6161100001029', name: 'Thermal Label Printer 4x6', desc: 'Direct thermal shipping & warehouse barcode label printer, 300 DPI', cat: cats.electronics, sup: supApex, uom: 'unit', buy: 135, sell: 210, min: 10, reorder: 25, shelf: 'A-01-04', exp: null, nbo: 16, mba: 6, ksm: 4 },
      { code: 'PRD-0003', sku: 'ELC-RTR-508', bc: '6161100001036', name: 'Industrial Wi-Fi 6 Access Point', desc: 'IP65 warehouse-grade dual-band wireless access point', cat: cats.electronics, sup: supApex, uom: 'unit', buy: 190, sell: 285, min: 12, reorder: 20, shelf: 'A-02-01', exp: null, nbo: 5, mba: 2, ksm: 0 }, // Low stock!
      { code: 'PRD-0004', sku: 'ELC-TAB-110', bc: '6161100001043', name: 'Rugged Inventory Tablet 10"', desc: 'IP67 drop-resistant Android warehouse tablet with wrist strap', cat: cats.electronics, sup: supApex, uom: 'unit', buy: 320, sell: 460, min: 8, reorder: 15, shelf: 'A-02-03', exp: null, nbo: 0, mba: 0, ksm: 0 }, // Out of stock!
      { code: 'PRD-0005', sku: 'IND-DRL-440', bc: '6161100001050', name: 'Brushless Cordless Hammer Drill', desc: '20V Li-Ion heavy-duty drill kit with 2 batteries and case', cat: cats.industrial, sup: supCoast, uom: 'kit', buy: 82, sell: 128, min: 20, reorder: 40, shelf: 'B-01-01', exp: null, nbo: 36, mba: 14, ksm: 11 },
      { code: 'PRD-0006', sku: 'IND-GRN-125', bc: '6161100001067', name: 'Angle Grinder 125mm 1400W', desc: 'High-torque industrial grinder with safety paddle switch', cat: cats.industrial, sup: supCoast, uom: 'unit', buy: 44, sell: 72, min: 25, reorder: 50, shelf: 'B-01-03', exp: null, nbo: 29, mba: 12, ksm: 7 },
      { code: 'PRD-0007', sku: 'IND-BLT-M12', bc: '6161100001074', name: 'Stainless Steel Hex Bolts M12', desc: 'Grade 304 corrosion-resistant fastener pack (100 pcs/box)', cat: cats.industrial, sup: supCoast, uom: 'box', buy: 14, sell: 24, min: 50, reorder: 150, shelf: 'B-03-06', exp: null, nbo: 185, mba: 90, ksm: 60 },
      { code: 'PRD-0008', sku: 'IND-PMP-075', bc: '6161100001081', name: 'Hydraulic Pallet Jack 2.5T', desc: 'Heavy-duty steel pallet truck with polyurethane steering wheels', cat: cats.industrial, sup: supCoast, uom: 'unit', buy: 265, sell: 395, min: 6, reorder: 10, shelf: 'B-04-01', exp: null, nbo: 4, mba: 1, ksm: 0 }, // Low stock!
      { code: 'PRD-0009', sku: 'PKG-CTN-604', bc: '6161100001098', name: 'Corrugated Shipping Box 60x40x40', desc: 'Double-wall export-grade kraft carton boxes (bundle of 25)', cat: cats.packaging, sup: supPack, uom: 'bundle', buy: 18, sell: 29, min: 100, reorder: 300, shelf: 'C-01-01', exp: null, nbo: 260, mba: 140, ksm: 95 },
      { code: 'PRD-0010', sku: 'PKG-WRP-500', bc: '6161100001104', name: 'Clear Stretch Film Roll 500mm', desc: '23-micron pallet wrapping film, 300m per roll', cat: cats.packaging, sup: supPack, uom: 'roll', buy: 8.5, sell: 14, min: 80, reorder: 200, shelf: 'C-01-04', exp: null, nbo: 190, mba: 110, ksm: 54 },
      { code: 'PRD-0011', sku: 'PKG-TAP-48M', bc: '6161100001111', name: 'Heavy-Duty Packing Tape 48mm', desc: 'Acrylic clear carton sealing tape, 100m (pack of 6 rolls)', cat: cats.packaging, sup: supPack, uom: 'pack', buy: 5.5, sell: 9.5, min: 60, reorder: 180, shelf: 'C-02-02', exp: null, nbo: 42, mba: 10, ksm: 4 }, // Low stock!
      { code: 'PRD-0012', sku: 'PKG-PLT-EUR', bc: '6161100001128', name: 'Heat-Treated Euro Wooden Pallet', desc: 'ISPM-15 certified 1200x800mm warehouse storage pallet', cat: cats.packaging, sup: supPack, uom: 'unit', buy: 16, sell: 25, min: 40, reorder: 100, shelf: 'YARD-02', exp: null, nbo: 115, mba: 75, ksm: 32 },
      { code: 'PRD-0013', sku: 'PPE-HLM-001', bc: '6161100001135', name: 'Ventilated Safety Helmet (Blue)', desc: 'EN397 ABS industrial hard hat with ratchet suspension', cat: cats.safety, sup: supSaf, uom: 'unit', buy: 6.5, sell: 12, min: 40, reorder: 100, shelf: 'D-01-01', exp: null, nbo: 96, mba: 48, ksm: 30 },
      { code: 'PRD-0014', sku: 'PPE-BOT-42S', bc: '6161100001142', name: 'Steel-Toe Leather Safety Boots', desc: 'Oil-resistant anti-slip sole S3 safety footwear', cat: cats.safety, sup: supSaf, uom: 'pair', buy: 29, sell: 46, min: 30, reorder: 60, shelf: 'D-01-05', exp: null, nbo: 55, mba: 22, ksm: 18 },
      { code: 'PRD-0015', sku: 'PPE-GLV-NIT', bc: '6161100001159', name: 'Nitrile Disposable Gloves (Box 100)', desc: 'Powder-free chemical & puncture resistant blue nitrile gloves', cat: cats.safety, sup: supSaf, uom: 'box', buy: 7.2, sell: 13.5, min: 50, reorder: 120, shelf: 'D-02-03', exp: daysFromNow(320), nbo: 128, mba: 64, ksm: 40 },
      { code: 'PRD-0016', sku: 'PPE-VST-HVV', bc: '6161100001166', name: 'High-Visibility Reflective Vest', desc: 'ANSI Class 2 breathable mesh vest with silver reflective strips', cat: cats.safety, sup: supSaf, uom: 'unit', buy: 4.0, sell: 8.0, min: 50, reorder: 120, shelf: 'D-02-01', exp: null, nbo: 0, mba: 0, ksm: 0 }, // Out of stock!
      { code: 'PRD-0017', sku: 'MED-SAN-500', bc: '6161100001173', name: 'Alcohol Hand Sanitizer 5L Gel', desc: '70% isopropyl clinical-grade sanitizer refill jerrycan', cat: cats.pharma, sup: supMed, uom: 'can', buy: 12.5, sell: 21, min: 25, reorder: 60, shelf: 'E-01-02', exp: daysFromNow(28), nbo: 34, mba: 15, ksm: 12 }, // Expiring soon!
      { code: 'PRD-0018', sku: 'MED-SYR-010', bc: '6161100001180', name: 'Sterile Disposable Syringes 10ml', desc: 'Single-use medical grade syringes (box of 100)', cat: cats.pharma, sup: supMed, uom: 'box', buy: 9.5, sell: 16.5, min: 40, reorder: 100, shelf: 'E-02-01', exp: daysFromNow(180), nbo: 88, mba: 36, ksm: 24 },
      { code: 'PRD-0019', sku: 'MED-THM-IR9', bc: '6161100001197', name: 'Infrared Non-Contact Thermometer', desc: 'Fast-read clinical forehead & surface digital thermometer', cat: cats.pharma, sup: supMed, uom: 'unit', buy: 22, sell: 38, min: 20, reorder: 40, shelf: 'E-02-04', exp: daysFromNow(-5), nbo: 9, mba: 3, ksm: 2 }, // Low stock + expired!
      { code: 'PRD-0020', sku: 'FMC-OIL-20L', bc: '6161100001203', name: 'Refined Cooking Oil 20L Jerrycan', desc: 'Fortified vegetable oil bulk foodservice container', cat: cats.fmcg, sup: supPack, uom: 'can', buy: 26, sell: 36, min: 40, reorder: 100, shelf: 'F-01-01', exp: daysFromNow(21), nbo: 62, mba: 44, ksm: 28 }, // Expiring soon!
      { code: 'PRD-0021', sku: 'AUT-OIL-5W3', bc: '6161100001210', name: 'Synthetic Engine Oil 5W-30 (4L)', desc: 'API SP full synthetic fleet motor oil for petrol/diesel engines', cat: cats.auto, sup: supCoast, uom: 'jug', buy: 21, sell: 34, min: 30, reorder: 80, shelf: 'G-01-02', exp: null, nbo: 74, mba: 52, ksm: 19 },
      { code: 'PRD-0022', sku: 'AUT-BAT-75A', bc: '6161100001227', name: 'Maintenance-Free Battery 12V 75Ah', desc: 'Heavy-duty commercial vehicle & backup starter battery', cat: cats.auto, sup: supCoast, uom: 'unit', buy: 78, sell: 120, min: 15, reorder: 30, shelf: 'G-02-01', exp: null, nbo: 22, mba: 14, ksm: 6 },
      { code: 'PRD-0023', sku: 'SOL-PNL-450', bc: '6161100001234', name: 'Monocrystalline Solar Panel 450W', desc: 'High-efficiency half-cut PERC commercial PV solar module', cat: cats.solar, sup: supSol, uom: 'panel', buy: 118, sell: 175, min: 20, reorder: 50, shelf: 'H-01-01', exp: null, nbo: 48, mba: 36, ksm: 14 },
      { code: 'PRD-0024', sku: 'SOL-INV-5KW', bc: '6161100001241', name: 'Hybrid Solar Inverter 5kW 48V', desc: 'Pure sine wave MPPT smart inverter with Wi-Fi monitoring', cat: cats.solar, sup: supSol, uom: 'unit', buy: 495, sell: 720, min: 8, reorder: 16, shelf: 'H-01-03', exp: null, nbo: 14, mba: 7, ksm: 3 },
    ];

    const insertProd = db.prepare(`
      INSERT INTO products (product_code, sku, barcode, qr_code, name, description, category_id, supplier_id, unit_of_measure, purchase_price, selling_price, min_stock_level, reorder_quantity, shelf_location, expiry_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertInv = db.prepare(`
      INSERT INTO inventory (product_id, warehouse_id, quantity, shelf_location) VALUES (?, ?, ?, ?)
    `);

    const prodIds = {};
    for (const p of productDefs) {
      const qr = `SMARTWMS:${p.code}:${p.sku}`;
      const id = insertProd.run(
        p.code, p.sku, p.bc, qr, p.name, p.desc, p.cat, p.sup, p.uom,
        p.buy, p.sell, p.min, p.reorder, p.shelf, p.exp
      ).lastInsertRowid;
      prodIds[p.code] = { id, ...p };

      insertInv.run(id, whNairobi, p.nbo, p.shelf);
      insertInv.run(id, whMombasa, p.mba, p.shelf);
      insertInv.run(id, whKisumu, p.ksm, p.shelf);
    }

    // 8. Purchase Orders
    const insertPo = db.prepare(`
      INSERT INTO purchase_orders (po_number, supplier_id, warehouse_id, order_date, expected_date, status, total_amount, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertPoItem = db.prepare(`
      INSERT INTO purchase_order_items (po_id, product_id, ordered_qty, received_qty, unit_price) VALUES (?, ?, ?, ?, ?)
    `);

    const po1 = insertPo.run('PO-2026-001', supApex, whNairobi, daysFromNow(-18), daysFromNow(-12), 'Received', 4740, 'Quarterly scanner and printer restock', uMgr).lastInsertRowid;
    insertPoItem.run(po1, prodIds['PRD-0001'].id, 50, 50, 48);
    insertPoItem.run(po1, prodIds['PRD-0002'].id, 15, 15, 135);
    insertPoItem.run(po1, prodIds['PRD-0003'].id, 10, 8, 190);

    const po2 = insertPo.run('PO-2026-002', supPack, whNairobi, daysFromNow(-10), daysFromNow(-5), 'Received', 5400, 'Export carton and wrap replenishment', uMgr).lastInsertRowid;
    insertPoItem.run(po2, prodIds['PRD-0009'].id, 200, 195, 18);
    insertPoItem.run(po2, prodIds['PRD-0010'].id, 150, 150, 8.5);
    insertPoItem.run(po2, prodIds['PRD-0011'].id, 100, 100, 5.5);

    const po3 = insertPo.run('PO-2026-003', supSol, whMombasa, daysFromNow(-4), daysFromNow(4), 'Ordered', 10850, 'Port depot solar restock container', uMgr).lastInsertRowid;
    insertPoItem.run(po3, prodIds['PRD-0023'].id, 50, 0, 118);
    insertPoItem.run(po3, prodIds['PRD-0024'].id, 10, 0, 495);

    const po4 = insertPo.run('PO-2026-004', supSaf, whNairobi, daysFromNow(-1), daysFromNow(5), 'Ordered', 1940, 'Urgent replenishment for out-of-stock safety vests', uCtrl).lastInsertRowid;
    insertPoItem.run(po4, prodIds['PRD-0016'].id, 150, 0, 4.0);
    insertPoItem.run(po4, prodIds['PRD-0013'].id, 80, 0, 6.5);
    insertPoItem.run(po4, prodIds['PRD-0014'].id, 30, 0, 29.0);

    // 9. GRNs (Receiving History)
    const insertGrn = db.prepare(`
      INSERT INTO grns (grn_number, po_id, po_number, supplier_id, warehouse_id, received_date, delivery_note_ref, status, notes, received_by, approved_by, approved_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertGrnItem = db.prepare(`
      INSERT INTO grn_items (grn_id, product_id, ordered_qty, received_qty, accepted_qty, damaged_qty, missing_qty, rejected_qty, unit_price, remarks)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const grn1 = insertGrn.run('GRN-2026-001', po1, 'PO-2026-001', supApex, whNairobi, dtDaysAgo(14, 10, 0), 'SUP-DN-8821', 'Approved', 'All barcode scanners passed QA check', uRecv, uMgr, dtDaysAgo(14, 11, 30), dtDaysAgo(14, 10, 0)).lastInsertRowid;
    insertGrnItem.run(grn1, prodIds['PRD-0001'].id, 50, 50, 50, 0, 0, 0, 48, 'Good condition');
    insertGrnItem.run(grn1, prodIds['PRD-0002'].id, 15, 15, 15, 0, 0, 0, 135, 'Sealed OEM boxes');
    insertGrnItem.run(grn1, prodIds['PRD-0003'].id, 10, 8, 7, 1, 2, 0, 190, '1 cracked housing, 2 backordered');

    const grn2 = insertGrn.run('GRN-2026-002', po2, 'PO-2026-002', supPack, whNairobi, dtDaysAgo(7, 9, 15), 'EAP-DN-4410', 'Approved', 'Palletized delivery received at Bay 2', uRecv, uMgr, dtDaysAgo(7, 10, 45), dtDaysAgo(7, 9, 15)).lastInsertRowid;
    insertGrnItem.run(grn2, prodIds['PRD-0009'].id, 200, 195, 192, 3, 5, 0, 18, '3 damp bundles quarantined');
    insertGrnItem.run(grn2, prodIds['PRD-0010'].id, 150, 150, 150, 0, 0, 0, 8.5, 'Verified');
    insertGrnItem.run(grn2, prodIds['PRD-0011'].id, 100, 100, 100, 0, 0, 0, 5.5, 'Verified');

    const grn3 = insertGrn.run('GRN-2026-003', null, 'PO-2026-000', supCoast, whMombasa, dtDaysAgo(3, 13, 20), 'CII-INV-903', 'Approved', 'Direct container clearance — tools and engine oil', uRecv, uMgr, dtDaysAgo(3, 15, 0), dtDaysAgo(3, 13, 20)).lastInsertRowid;
    insertGrnItem.run(grn3, prodIds['PRD-0005'].id, 40, 40, 40, 0, 0, 0, 82, 'OK');
    insertGrnItem.run(grn3, prodIds['PRD-0021'].id, 60, 58, 58, 0, 2, 0, 21, '2 jugs short shipped');

    const grn4 = insertGrn.run('GRN-2026-004', null, 'PO-2026-005', supMed, whNairobi, dtDaysAgo(0, 8, 30), 'MED-DN-1182', 'Pending Approval', 'Awaiting manager QA approval before stock posting', uRecv, null, null, dtDaysAgo(0, 8, 30)).lastInsertRowid;
    insertGrnItem.run(grn4, prodIds['PRD-0018'].id, 50, 50, 48, 2, 0, 0, 9.5, '2 crushed outer cartons');
    insertGrnItem.run(grn4, prodIds['PRD-0017'].id, 30, 30, 30, 0, 0, 0, 12.5, 'Batch EXP checked');

    // 10. Dispatches (Delivery Notes)
    const insertDisp = db.prepare(`
      INSERT INTO dispatches (delivery_note_number, customer_id, warehouse_id, destination_address, dispatch_date, status, carrier_name, vehicle_number, tracking_ref, notes, dispatched_by, total_value, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertDispItem = db.prepare(`
      INSERT INTO dispatch_items (dispatch_id, product_id, quantity, scanned_qty, unit_price) VALUES (?, ?, ?, ?, ?)
    `);

    const d1 = insertDisp.run('DN-2026-001', custMetro, whNairobi, 'Mombasa Road, Gateway Hub, Nairobi', dtDaysAgo(12, 11, 0), 'Delivered', 'SmartFleet Express', 'KDA 421B', 'TRK-8801', 'Signed POD uploaded', uDisp, 2652, dtDaysAgo(12, 11, 0)).lastInsertRowid;
    insertDispItem.run(d1, prodIds['PRD-0001'].id, 12, 12, 79);
    insertDispItem.run(d1, prodIds['PRD-0009'].id, 40, 40, 29);
    insertDispItem.run(d1, prodIds['PRD-0010'].id, 38, 38, 14);

    const d2 = insertDisp.run('DN-2026-002', custRift, whNairobi, 'Kenyatta Avenue Plot 18, Nakuru', dtDaysAgo(8, 14, 15), 'Delivered', 'Rift Haulage Ltd', 'KCB 782M', 'TRK-8819', 'Priority morning delivery', uDisp, 3960, dtDaysAgo(8, 14, 15)).lastInsertRowid;
    insertDispItem.run(d2, prodIds['PRD-0020'].id, 50, 50, 36);
    insertDispItem.run(d2, prodIds['PRD-0014'].id, 25, 25, 46);
    insertDispItem.run(d2, prodIds['PRD-0013'].id, 45, 45, 12);
    insertDispItem.run(d2, prodIds['PRD-0011'].id, 50, 50, 9.5);

    const d3 = insertDisp.run('DN-2026-003', custHarbor, whMombasa, 'Kipevu Port Access Road, Mombasa', dtDaysAgo(5, 9, 45), 'Dispatched', 'Coastline Couriers', 'KDD 193K', 'TRK-8840', 'In transit to port workshop', uDisp, 4440, dtDaysAgo(5, 9, 45)).lastInsertRowid;
    insertDispItem.run(d3, prodIds['PRD-0021'].id, 30, 30, 34);
    insertDispItem.run(d3, prodIds['PRD-0022'].id, 18, 18, 120);
    insertDispItem.run(d3, prodIds['PRD-0005'].id, 10, 10, 128);

    const d4 = insertDisp.run('DN-2026-004', custBuild, whNairobi, 'Eastern Bypass, Ruiru, Kiambu', dtDaysAgo(2, 16, 10), 'Dispatched', 'SmartFleet Express', 'KCE 308P', 'TRK-8872', 'Site supervisor contact on arrival', uDisp, 5820, dtDaysAgo(2, 16, 10)).lastInsertRowid;
    insertDispItem.run(d4, prodIds['PRD-0023'].id, 20, 20, 175);
    insertDispItem.run(d4, prodIds['PRD-0024'].id, 2, 2, 720);
    insertDispItem.run(d4, prodIds['PRD-0006'].id, 12, 12, 72);

    const d5 = insertDisp.run('DN-2026-005', custMedC, whNairobi, 'Kimathi Way Suite 4, Nyeri', dtDaysAgo(0, 9, 30), 'Packed', 'ColdChain Express', 'KDF 510R', 'TRK-8901', 'Scheduled for 2PM dispatch', uDisp, 1485, dtDaysAgo(0, 9, 30)).lastInsertRowid;
    insertDispItem.run(d5, prodIds['PRD-0018'].id, 50, 50, 16.5);
    insertDispItem.run(d5, prodIds['PRD-0015'].id, 40, 40, 13.5);
    insertDispItem.run(d5, prodIds['PRD-0017'].id, 6, 0, 21);

    // 11. Stock Movements (realistic multi-day timeline for charts & audit trail)
    const insertMov = db.prepare(`
      INSERT INTO stock_movements (reference_no, product_id, warehouse_id, destination_warehouse_id, movement_type, quantity_change, previous_balance, new_balance, reason, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const movements = [
      ['GRN-2026-001', 'PRD-0001', whNairobi, null, 'IN', 50, 4, 54, 'Goods received from Apex Global Supply', uRecv, dtDaysAgo(14, 11, 30)],
      ['GRN-2026-001', 'PRD-0002', whNairobi, null, 'IN', 15, 5, 20, 'Goods received from Apex Global Supply', uRecv, dtDaysAgo(14, 11, 31)],
      ['GRN-2026-001', 'PRD-0003', whNairobi, null, 'IN', 7, 2, 9, 'Goods received (1 unit damaged)', uRecv, dtDaysAgo(14, 11, 32)],
      ['DN-2026-001', 'PRD-0001', whNairobi, null, 'OUT', -12, 54, 42, 'Dispatched to MetroMart Superstores', uDisp, dtDaysAgo(12, 11, 15)],
      ['DN-2026-001', 'PRD-0009', whNairobi, null, 'OUT', -40, 108, 68, 'Dispatched to MetroMart Superstores', uDisp, dtDaysAgo(12, 11, 16)],
      ['DN-2026-001', 'PRD-0010', whNairobi, null, 'OUT', -38, 78, 40, 'Dispatched to MetroMart Superstores', uDisp, dtDaysAgo(12, 11, 17)],
      ['DN-2026-002', 'PRD-0020', whNairobi, null, 'OUT', -50, 112, 62, 'Dispatched to Rift Valley Retail', uDisp, dtDaysAgo(8, 14, 20)],
      ['DN-2026-002', 'PRD-0014', whNairobi, null, 'OUT', -25, 80, 55, 'Dispatched to Rift Valley Retail', uDisp, dtDaysAgo(8, 14, 22)],
      ['DN-2026-002', 'PRD-0013', whNairobi, null, 'OUT', -45, 141, 96, 'Dispatched to Rift Valley Retail', uDisp, dtDaysAgo(8, 14, 25)],
      ['GRN-2026-002', 'PRD-0009', whNairobi, null, 'IN', 192, 68, 260, 'Goods received from East Africa Packaging', uRecv, dtDaysAgo(7, 10, 45)],
      ['GRN-2026-002', 'PRD-0010', whNairobi, null, 'IN', 150, 40, 190, 'Goods received from East Africa Packaging', uRecv, dtDaysAgo(7, 10, 46)],
      ['GRN-2026-002', 'PRD-0011', whNairobi, null, 'IN', 100, 12, 112, 'Goods received from East Africa Packaging', uRecv, dtDaysAgo(7, 10, 47)],
      ['ADJ-2026-001', 'PRD-0009', whNairobi, null, 'DAMAGED', -3, 195, 192, 'Water damage detected during bay offload', uCtrl, dtDaysAgo(7, 11, 0)],
      ['TRF-2026-001', 'PRD-0010', whNairobi, whKisumu, 'TRANSFER_OUT', -20, 210, 190, 'Replenishment transfer to Kisumu', uCtrl, dtDaysAgo(6, 13, 10)],
      ['TRF-2026-001', 'PRD-0010', whKisumu, null, 'TRANSFER_IN', 20, 34, 54, 'Received transfer from Nairobi Hub', uCtrl, dtDaysAgo(6, 13, 10)],
      ['DN-2026-003', 'PRD-0021', whMombasa, null, 'OUT', -30, 82, 52, 'Dispatched to HarborLine Fleet', uDisp, dtDaysAgo(5, 9, 50)],
      ['DN-2026-003', 'PRD-0022', whMombasa, null, 'OUT', -18, 32, 14, 'Dispatched to HarborLine Fleet', uDisp, dtDaysAgo(5, 9, 51)],
      ['GRN-2026-003', 'PRD-0005', whMombasa, null, 'IN', 40, 4, 44, 'Direct import cleared at Mombasa', uRecv, dtDaysAgo(3, 15, 0)],
      ['GRN-2026-003', 'PRD-0021', whMombasa, null, 'IN', 58, 24, 82, 'Direct import cleared at Mombasa', uRecv, dtDaysAgo(3, 15, 2)],
      ['ADJ-2026-002', 'PRD-0019', whNairobi, null, 'EXPIRED', -4, 13, 9, 'Expired batch removed from active pick face', uCtrl, dtDaysAgo(3, 16, 40)],
      ['DN-2026-004', 'PRD-0023', whNairobi, null, 'OUT', -20, 68, 48, 'Dispatched to BuildRight Contractors', uDisp, dtDaysAgo(2, 16, 15)],
      ['DN-2026-004', 'PRD-0024', whNairobi, null, 'OUT', -2, 16, 14, 'Dispatched to BuildRight Contractors', uDisp, dtDaysAgo(2, 16, 16)],
      ['ADJ-2026-003', 'PRD-0011', whNairobi, null, 'MISSING', -5, 47, 42, 'Cycle count shrinkage variance', uCtrl, dtDaysAgo(1, 15, 20)],
      ['GRN-2026-004', 'PRD-0018', whNairobi, null, 'IN', 48, 40, 88, 'Medical supplies restock check-in', uRecv, dtDaysAgo(0, 9, 10)],
      ['DN-2026-005', 'PRD-0015', whNairobi, null, 'OUT', -40, 168, 128, 'Picked for Highland Health Clinics', uDisp, dtDaysAgo(0, 9, 35)],
    ];

    for (const m of movements) {
      insertMov.run(m[0], prodIds[m[1]].id, m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10]);
    }

    // 12. Stock Transfers
    const insertTrf = db.prepare(`
      INSERT INTO stock_transfers (transfer_number, from_warehouse_id, to_warehouse_id, status, notes, requested_by, approved_by, completed_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertTrfItem = db.prepare('INSERT INTO stock_transfer_items (transfer_id, product_id, quantity) VALUES (?, ?, ?)');

    const trf1 = insertTrf.run('TRF-2026-001', whNairobi, whKisumu, 'Completed', 'Routine regional packaging restock', uCtrl, uMgr, dtDaysAgo(6, 13, 10), dtDaysAgo(6, 10, 0)).lastInsertRowid;
    insertTrfItem.run(trf1, prodIds['PRD-0010'].id, 20);
    insertTrfItem.run(trf1, prodIds['PRD-0009'].id, 30);

    const trf2 = insertTrf.run('TRF-2026-002', whMombasa, whNairobi, 'Requested', 'Rebalance solar panels toward Nairobi demand', uCtrl, null, null, dtDaysAgo(0, 11, 20)).lastInsertRowid;
    insertTrfItem.run(trf2, prodIds['PRD-0023'].id, 12);
    insertTrfItem.run(trf2, prodIds['PRD-0005'].id, 6);

    // 13. Reconciliations
    const insertRec = db.prepare(`
      INSERT INTO reconciliations (rec_number, warehouse_id, product_id, system_qty, physical_qty, variance, status, reason, counted_by, approved_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertRec.run('REC-2026-001', whNairobi, prodIds['PRD-0011'].id, 47, 42, -5, 'Posted', 'Q4 cycle count — missing tape packs', uCtrl, uMgr, dtDaysAgo(1, 15, 20));
    insertRec.run('REC-2026-002', whNairobi, prodIds['PRD-0007'].id, 185, 185, 0, 'Posted', 'Physical count matched system balance', uCtrl, uMgr, dtDaysAgo(2, 10, 0));
    insertRec.run('REC-2026-003', whMombasa, prodIds['PRD-0021'].id, 52, 50, -2, 'Draft', 'Pending recount on Bay G-01', uCtrl, null, dtDaysAgo(0, 10, 40));

    // 14. Sync Automated Alerts for all products
    for (const p of Object.values(prodIds)) {
      syncProductAlerts(db, p.id);
    }
    }

    // 15. Audit Logs
    const insertAudit = db.prepare(`
      INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, details, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    if (withDemoStock) {
      insertAudit.run(uAdmin, 'Sarah Wanjiku', 'System Administrator', 'SYSTEM_INIT', 'system', '1', 'SmartWMS initialized with 3 warehouses and 24 demo SKUs', '127.0.0.1', dtDaysAgo(14, 8, 0));
      insertAudit.run(uMgr, 'David Kamau', 'Warehouse Manager', 'APPROVE_GRN', 'grn', 'GRN-2026-001', 'Approved incoming delivery from Apex Global Supply Ltd', '192.168.10.22', dtDaysAgo(14, 11, 30));
      insertAudit.run(uDisp, 'Faith Njeri', 'Dispatch Officer', 'CREATE_DISPATCH', 'dispatch', 'DN-2026-004', 'Dispatched solar hardware to BuildRight Contractors', '192.168.10.35', dtDaysAgo(2, 16, 15));
      insertAudit.run(uCtrl, 'Grace Muthoni', 'Inventory Controller', 'POST_RECONCILIATION', 'reconciliation', 'REC-2026-001', 'Posted variance of -5 units on Heavy-Duty Packing Tape', '192.168.10.18', dtDaysAgo(1, 15, 20));
      insertAudit.run(uRecv, 'Samuel Kiprop', 'Receiving Officer', 'CREATE_GRN', 'grn', 'GRN-2026-004', 'Logged pending GRN from MedCore Distributors', '192.168.10.29', dtDaysAgo(0, 8, 30));
      insertAudit.run(uAudit, 'Peter Otieno', 'Auditor', 'EXPORT_REPORT', 'report', 'inventory_valuation', 'Downloaded PDF Inventory Valuation Report', '192.168.10.44', dtDaysAgo(2, 11, 50));
    } else {
      insertAudit.run(uAdmin, 'Sarah Wanjiku', 'System Administrator', 'SYSTEM_INIT', 'system', '1', 'SmartWMS initialized with clean stock (0 products, 0 units) ready for stocktaking', '127.0.0.1', dtDaysAgo(0, 9, 0));
    }
  });

  runSeed();

  // Create an initial WAL-safe backup snapshot record
  try {
    const snapName = `smartwms-initial-${new Date().toISOString().slice(0, 10)}.db`;
    const snapPath = path.join(BACKUPS_DIR, snapName);
    if (!fs.existsSync(snapPath) && fs.existsSync(DB_PATH)) {
      db.pragma('wal_checkpoint(FULL)');
      fs.copyFileSync(DB_PATH, snapPath);
      const stat = fs.statSync(snapPath);
      db.prepare('INSERT INTO backups (filename, size_bytes, created_by, notes) VALUES (?, ?, 1, ?)').run(
        snapName, stat.size, withDemoStock ? 'Baseline backup with demo stock' : 'Clean baseline backup (0 stock)'
      );
    }
  } catch (e) {
    console.warn('Initial backup snapshot skipped:', e.message);
  }

  console.log(withDemoStock
    ? '✅ SmartWMS database seeded with demo stock!'
    : '✅ SmartWMS database initialized cleanly (0 products, 0 stock)!');
  return true;
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const force = process.argv.includes('--force');
  const withDemoStock = process.argv.includes('--demo');
  seedDatabase({ force, withDemoStock });
}
