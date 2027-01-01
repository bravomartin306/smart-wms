import express from 'express';
import { getDb } from '../db.js';
import { comparePassword, signToken, requireAuth, logAudit } from '../auth.js';

const router = express.Router();

router.post('/login', (req, res) => {
  const { email, username, login, password } = req.body || {};
  const identifier = String(login ?? username ?? email ?? '').trim();
  if (!identifier || !password) {
    return res.status(400).json({ error: 'Username/email and password are required.' });
  }
  const db = getDb();
  const user = db.prepare(`
    SELECT u.*, r.name AS role_name, r.permissions, w.name AS warehouse_name
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN warehouses w ON w.id = u.warehouse_id
    WHERE LOWER(u.email) = LOWER(?) OR LOWER(u.full_name) = LOWER(?) OR LOWER(u.employee_code) = LOWER(?)
  `).get(identifier, identifier, identifier);

  if (!user || !comparePassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid username/email or password.' });
  }
  if (user.status !== 'active') {
    return res.status(403).json({ error: 'Your account has been deactivated. Contact an administrator.' });
  }

  db.prepare(`UPDATE users SET last_login = datetime('now') WHERE id = ?`).run(user.id);

  const token = signToken(user);
  const safeUser = {
    id: user.id,
    employee_code: user.employee_code,
    full_name: user.full_name,
    email: user.email,
    phone: user.phone,
    role_id: user.role_id,
    role_name: user.role_name,
    permissions: JSON.parse(user.permissions || '[]'),
    warehouse_id: user.warehouse_id,
    warehouse_name: user.warehouse_name,
  };

  req.user = safeUser;
  logAudit(db, req, 'LOGIN', 'auth', user.id, `User ${user.email} signed in`);

  res.json({ token, user: safeUser });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

router.post('/logout', requireAuth, (req, res) => {
  const db = getDb();
  logAudit(db, req, 'LOGOUT', 'auth', req.user.id, `User ${req.user.email} signed out`);
  res.json({ ok: true });
});

export default router;
