import express from 'express';
import fs from 'fs';
import path from 'path';
import { getDb, closeDb, DB_PATH, BACKUPS_DIR, generateCode } from '../db.js';
import { requireAuth, requirePerm, hashPassword, logAudit } from '../auth.js';

const router = express.Router();
router.use(requireAuth);

// Roles list (accessible for user dropdowns & matrix)
router.get('/roles', requirePerm('users:read', 'dashboard:read'), (req, res) => {
  const db = getDb();
  const roles = db.prepare('SELECT * FROM roles ORDER BY id ASC').all().map((r) => ({
    ...r,
    permissions: JSON.parse(r.permissions || '[]'),
  }));
  res.json(roles);
});

// Employees lookup (for report filtering)
router.get('/employees', requirePerm('reports:read', 'dashboard:read'), (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT u.id, u.employee_code, u.full_name, u.email, r.name AS role_name
    FROM users u JOIN roles r ON r.id = u.role_id
    ORDER BY u.full_name ASC
  `).all());
});

// --- USERS MANAGEMENT (Admin) ---
router.get('/users', requirePerm('*'), (req, res) => {
  const db = getDb();
  res.json(db.prepare(`
    SELECT u.id, u.employee_code, u.full_name, u.email, u.phone, u.role_id, u.warehouse_id, u.status, u.last_login, u.created_at,
           r.name AS role_name, w.name AS warehouse_name
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN warehouses w ON w.id = u.warehouse_id
    ORDER BY u.id ASC
  `).all());
});

router.post('/users', requirePerm('*'), (req, res) => {
  const db = getDb();
  const { full_name, email, password, role_id, warehouse_id, phone } = req.body;
  if (!full_name || !email || !password || !role_id) {
    return res.status(400).json({ error: 'Name, email, password, and role are required.' });
  }
  try {
    const code = generateCode('EMP', db, 'users', 'employee_code');
    const hash = hashPassword(password);
    const info = db.prepare(`
      INSERT INTO users (employee_code, full_name, email, password_hash, role_id, warehouse_id, phone, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
    `).run(code, full_name.trim(), email.trim().toLowerCase(), hash, Number(role_id), warehouse_id ? Number(warehouse_id) : null, phone || '');
    logAudit(db, req, 'CREATE_USER', 'user', code, `Created user account ${email}`);
    res.status(201).json({ id: info.lastInsertRowid, employee_code: code });
  } catch (err) {
    res.status(400).json({ error: err.message.includes('UNIQUE') ? 'Email address already exists.' : err.message });
  }
});

router.put('/users/:id', requirePerm('*'), (req, res) => {
  const db = getDb();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'User not found.' });
  const b = req.body;
  const newHash = b.password && b.password.length >= 6 ? hashPassword(b.password) : existing.password_hash;

  db.prepare(`
    UPDATE users SET full_name = ?, role_id = ?, warehouse_id = ?, phone = ?, status = ?, password_hash = ?
    WHERE id = ?
  `).run(
    b.full_name ?? existing.full_name,
    b.role_id ? Number(b.role_id) : existing.role_id,
    b.warehouse_id !== undefined ? (b.warehouse_id ? Number(b.warehouse_id) : null) : existing.warehouse_id,
    b.phone ?? existing.phone,
    b.status ?? existing.status,
    newHash,
    id
  );
  logAudit(db, req, 'UPDATE_USER', 'user', existing.employee_code, `Updated user ${existing.email}${b.password ? ' (password reset)' : ''}`);
  res.json({ ok: true });
});

// --- AUDIT LOGS ---
router.get('/audit-logs', requirePerm('audit:read'), (req, res) => {
  const db = getDb();
  const { search, entity_type } = req.query;
  const where = [];
  const params = [];
  if (entity_type) { where.push('entity_type = ?'); params.push(entity_type); }
  if (search) {
    where.push('(LOWER(user_name) LIKE ? OR LOWER(action) LIKE ? OR LOWER(details) LIKE ? OR LOWER(COALESCE(entity_id, "")) LIKE ?)');
    const q = `%${search.trim().toLowerCase()}%`;
    params.push(q, q, q, q);
  }
  const rows = db.prepare(`
    SELECT * FROM audit_logs
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY created_at DESC, id DESC
    LIMIT 300
  `).all(...params);
  res.json(rows);
});

// --- DATABASE BACKUP & RECOVERY ---
router.get('/backups', requirePerm('*'), (req, res) => {
  const db = getDb();
  const rows = db.prepare(`
    SELECT b.*, u.full_name AS created_by_name
    FROM backups b
    LEFT JOIN users u ON u.id = b.created_by
    ORDER BY b.created_at DESC, b.id DESC
  `).all();
  res.json(rows);
});

router.post('/backups', requirePerm('*'), async (req, res) => {
  const db = getDb();
  try {
    const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `smartwms-backup-${ts}.db`;
    const destPath = path.join(BACKUPS_DIR, filename);
    await db.backup(destPath);
    const stat = fs.statSync(destPath);
    const info = db.prepare('INSERT INTO backups (filename, size_bytes, created_by, notes) VALUES (?, ?, ?, ?)')
      .run(filename, stat.size, req.user.id, req.body?.notes || 'Manual administrator backup');
    logAudit(db, req, 'CREATE_BACKUP', 'backup', filename, `Created database snapshot (${Math.round(stat.size / 1024)} KB)`);
    res.status(201).json({ id: info.lastInsertRowid, filename, size_bytes: stat.size });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/backups/:id/download', requirePerm('*'), (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Backup not found.' });
  const filePath = path.join(BACKUPS_DIR, path.basename(row.filename));
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Backup file missing from disk.' });
  res.download(filePath, row.filename);
});

router.post('/backups/:id/restore', requirePerm('*'), async (req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT * FROM backups WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Backup not found.' });
  const srcPath = path.join(BACKUPS_DIR, path.basename(row.filename));
  if (!fs.existsSync(srcPath)) return res.status(404).json({ error: 'Backup file missing from disk.' });

  try {
    // Save safety copy before restore
    const safetyName = `pre-restore-${Date.now()}.db`;
    await db.backup(path.join(BACKUPS_DIR, safetyName));
    closeDb();
    fs.copyFileSync(srcPath, DB_PATH);
    // Remove stale WAL/SHM files
    for (const ext of ['-wal', '-shm']) {
      if (fs.existsSync(DB_PATH + ext)) fs.unlinkSync(DB_PATH + ext);
    }
    const reopened = getDb();
    logAudit(reopened, req, 'RESTORE_BACKUP', 'backup', row.filename, `Database restored from ${row.filename}`);
    res.json({ ok: true, restored: row.filename });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/export-json', requirePerm('*'), (req, res) => {
  const db = getDb();
  const tables = ['warehouses', 'categories', 'suppliers', 'customers', 'products', 'inventory', 'purchase_orders', 'grns', 'dispatches', 'stock_movements', 'stock_transfers', 'reconciliations', 'alerts'];
  const dump = { exportedAt: new Date().toISOString(), app: 'SmartWMS', data: {} };
  for (const t of tables) {
    dump.data[t] = db.prepare(`SELECT * FROM ${t}`).all();
  }
  logAudit(db, req, 'EXPORT_JSON', 'backup', 'json-dump', 'Exported full database JSON snapshot');
  res.setHeader('Content-Disposition', `attachment; filename="smartwms-export-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(dump);
});

export default router;
