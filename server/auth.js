import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { getDb } from './db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'smartwms-enterprise-secret-key-2026-change-in-prod';

export const ROLE_PERMISSIONS = {
  'System Administrator': ['*'],
  'Warehouse Manager': [
    'dashboard:read', 'inventory:read', 'inventory:write', 'scan:use',
    'receiving:read', 'receiving:write', 'receiving:approve',
    'dispatch:read', 'dispatch:write', 'movements:read', 'movements:write',
    'transfers:read', 'transfers:write', 'transfers:approve',
    'reconciliation:read', 'reconciliation:write', 'reconciliation:approve',
    'alerts:read', 'alerts:write', 'reports:read', 'reports:export',
    'partners:read', 'partners:write', 'po:read', 'po:write',
    'warehouses:read', 'warehouses:write', 'audit:read',
  ],
  'Inventory Controller': [
    'dashboard:read', 'inventory:read', 'inventory:write', 'scan:use',
    'receiving:read', 'dispatch:read',
    'movements:read', 'movements:write',
    'transfers:read', 'transfers:write',
    'reconciliation:read', 'reconciliation:write',
    'alerts:read', 'alerts:write', 'reports:read', 'reports:export',
    'partners:read', 'po:read', 'warehouses:read',
  ],
  'Receiving Officer': [
    'dashboard:read', 'inventory:read', 'scan:use',
    'receiving:read', 'receiving:write',
    'movements:read', 'alerts:read', 'partners:read', 'po:read', 'warehouses:read',
  ],
  'Dispatch Officer': [
    'dashboard:read', 'inventory:read', 'scan:use',
    'dispatch:read', 'dispatch:write',
    'movements:read', 'alerts:read', 'partners:read', 'warehouses:read',
  ],
  'Auditor': [
    'dashboard:read', 'inventory:read', 'receiving:read', 'dispatch:read',
    'movements:read', 'transfers:read', 'reconciliation:read',
    'alerts:read', 'reports:read', 'reports:export',
    'partners:read', 'po:read', 'warehouses:read', 'audit:read',
  ],
};

export function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role_name },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

export function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

export function comparePassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

export function hasPermission(userPermissions, required) {
  if (!required) return true;
  if (!userPermissions || !Array.isArray(userPermissions)) return false;
  if (userPermissions.includes('*')) return true;
  return userPermissions.includes(required);
}

export function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const db = getDb();
    const user = db.prepare(`
      SELECT u.id, u.employee_code, u.full_name, u.email, u.role_id, u.warehouse_id, u.phone, u.status,
             r.name AS role_name, r.permissions, w.name AS warehouse_name
      FROM users u
      JOIN roles r ON r.id = u.role_id
      LEFT JOIN warehouses w ON w.id = u.warehouse_id
      WHERE u.id = ?
    `).get(payload.id);

    if (!user || user.status !== 'active') {
      return res.status(401).json({ error: 'Account is inactive or no longer exists.' });
    }

    req.user = {
      ...user,
      permissions: JSON.parse(user.permissions || '[]'),
    };
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Session expired or invalid token. Please log in again.' });
  }
}

export function requirePerm(...perms) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    const allowed = perms.some((p) => hasPermission(req.user.permissions, p));
    if (!allowed) {
      return res.status(403).json({
        error: `Access denied. Role "${req.user.role_name}" lacks permission (${perms.join(' or ')}).`,
      });
    }
    next();
  };
}

export function logAudit(db, req, action, entityType, entityId, details) {
  try {
    db.prepare(`
      INSERT INTO audit_logs (user_id, user_name, user_role, action, entity_type, entity_id, details, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      req.user?.id || null,
      req.user?.full_name || 'System',
      req.user?.role_name || 'System',
      action,
      entityType,
      entityId != null ? String(entityId) : null,
      typeof details === 'string' ? details : JSON.stringify(details),
      req.ip || req.headers['x-forwarded-for'] || 'local'
    );
  } catch (err) {
    console.error('Audit log error:', err.message);
  }
}
