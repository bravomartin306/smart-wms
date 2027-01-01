# SmartWMS — Enterprise Warehouse Management System

A full-stack, real-time Warehouse Management System built with **React 18 + Vite**, **Node.js + Express**, and **SQLite (`better-sqlite3`, WAL mode)**. Designed for logistics companies, distributors, manufacturers, wholesalers, and warehouse operators.

## Features
- **Interactive Dashboard**: Real-time KPIs (total products, stock quantity, goods received/dispatched, available stock, low-stock, out-of-stock, transactions), 14-day movement trends, category valuation chart, warehouse utilization table, alerts, and activity feed.
- **Barcode & QR Scanning**: Camera-based scanning (`html5-qrcode`), USB scanner/manual lookup, Code 128 barcode & QR code generation (`jsbarcode`, `qrcode`), printable label sheets, and instant stock actions.
- **Digital Inventory Management**: Full CRUD, product images, SKU/barcode/QR auto-generation, bin/shelf locations, supplier mapping, expiry tracking, warehouse breakdown, Excel (`.xlsx`) & PDF export.
- **Goods Receiving (GRN)**: PO linking, ordered vs. received vs. damaged/missing/rejected tracking, invoice/document upload, approval workflow with atomic stock increments, printable GRNs.
- **Goods Dispatch (Delivery Notes)**: Customer & delivery address capture, scan-to-pick, strict stock validation (prevents dispatch when insufficient), order status tracking, automatic stock deduction, printable Delivery Notes.
- **Stock Movements, Transfers & Reconciliation**: Complete audit ledger with previous/new balances, inter-warehouse transfers, loss/damage/expiry adjustments, and physical cycle count reconciliation.
- **Low-Stock Alert System**: Automated detection of low-stock, out-of-stock, and expiring stock, manager review acknowledgements, replenishment report, and one-click PO creation.
- **12 Performance Reports**: Daily activity, weekly/monthly inventory, receiving, dispatch, stock movement, low-stock, out-of-stock, damaged/expired, valuation, turnover, employee performance, and warehouse productivity — all filterable and exportable to PDF & Excel.
- **Security & RBAC**: JWT authentication, bcrypt password hashing, 6 role profiles, searchable audit logs, and live SQLite snapshot backup, download, restore, and JSON dump export.

## Demo Accounts (Password: `@2027`)
| Role | Login / Email |
|---|---|
| System Administrator | `smart warehouse` |
| Warehouse Manager | `manager@smartwms.co.ke` |
| Inventory Controller | `controller@smartwms.co.ke` |
| Receiving Officer | `receiving@smartwms.co.ke` |
| Dispatch Officer | `dispatch@smartwms.co.ke` |
| Auditor | `auditor@smartwms.co.ke` |

## Running Locally
```bash
npm install
npm run build
npm start        # Starts API + built React app on http://localhost:3001
```

For development with hot reload:
```bash
npm run server   # Backend API on :3001
npm run dev      # Frontend Vite dev server on :5173 (proxied to :3001)
```

To reset to a clean empty stock ledger (0 products, 0 stock):
```bash
npm run seed
```

To optionally load sample demo stock for testing:
```bash
node server/seed.js --force --demo
```

## Production Deployment Notes
- Set `JWT_SECRET` and `PORT` environment variables in production.
- Backups are written to `server/backups/` and uploaded files to `server/uploads/`.
- The SQLite schema in `server/db.js` uses standard ANSI SQL types and foreign keys, making migration to PostgreSQL straightforward for multi-node horizontal deployments.
