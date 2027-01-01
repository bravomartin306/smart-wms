import React, { useEffect, useState, useCallback } from 'react';
import { ShieldCheck, Users, Database, ScrollText, Plus, Download, RotateCcw, KeyRound, FileJson } from 'lucide-react';
import { api, formatDateTime, getToken } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import Modal from '../components/Modal';

export default function AdminPage() {
  const { hasPerm, warehouses } = useAuth();
  const isAdmin = hasPerm('*');
  const toast = useToast();
  const [tab, setTab] = useState(isAdmin ? 'users' : 'audit');

  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [logs, setLogs] = useState([]);
  const [backups, setBackups] = useState([]);
  const [logSearch, setLogSearch] = useState('');

  const [userModal, setUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [userForm, setUserForm] = useState({ full_name: '', email: '', password: '', role_id: '', warehouse_id: '', phone: '', status: 'active' });

  const loadData = useCallback(async () => {
    try {
      const [r, l] = await Promise.all([
        api.get('/api/roles').catch(() => []),
        api.get(`/api/audit-logs${logSearch ? `?search=${encodeURIComponent(logSearch)}` : ''}`).catch(() => []),
      ]);
      setRoles(r);
      setLogs(l);
      if (isAdmin) {
        const [u, b] = await Promise.all([api.get('/api/users'), api.get('/api/backups')]);
        setUsers(u);
        setBackups(b);
      }
    } catch (err) {
      toast.error(err.message);
    }
  }, [isAdmin, logSearch, toast]);

  useEffect(() => { loadData(); }, [loadData]);

  const handleSaveUser = async (e) => {
    e.preventDefault();
    try {
      if (editingUser) {
        await api.put(`/api/users/${editingUser.id}`, userForm);
        toast.success('User account updated.');
      } else {
        await api.post('/api/users', userForm);
        toast.success('New user account created.');
      }
      setUserModal(false);
      loadData();
    } catch (err) { toast.error(err.message); }
  };

  const createBackup = async () => {
    try {
      const res = await api.post('/api/backups', { notes: `Manual backup from Admin console` });
      toast.success(`Backup snapshot created: ${res.filename}`);
      loadData();
    } catch (err) { toast.error(err.message); }
  };

  const downloadFile = async (url, filename) => {
    try {
      const res = await fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } });
      if (!res.ok) throw new Error('Download failed.');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (err) { toast.error(err.message); }
  };

  const restoreBackup = async (b) => {
    if (!window.confirm(`Restore database from "${b.filename}"? A safety copy of the current DB will be saved first.`)) return;
    try {
      await api.post(`/api/backups/${b.id}/restore`);
      toast.success(`Database restored from ${b.filename}!`);
      loadData();
    } catch (err) { toast.error(err.message); }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Security, User Management & Backups</h1>
          <p>Role-based access control (RBAC), employee accounts, audit activity trail, and SQLite backup & recovery.</p>
        </div>
        {isAdmin && tab === 'users' && (
          <button
            type="button" className="btn btn-primary"
            onClick={() => {
              setEditingUser(null);
              setUserForm({ full_name: '', email: '', password: '', role_id: String(roles[1]?.id || ''), warehouse_id: '', phone: '', status: 'active' });
              setUserModal(true);
            }}
          >
            <Plus size={16} /> Add User
          </button>
        )}
        {isAdmin && tab === 'backups' && (
          <div className="header-actions">
            <button type="button" className="btn btn-secondary" onClick={() => downloadFile('/api/export-json', `smartwms-export-${new Date().toISOString().slice(0, 10)}.json`)}>
              <FileJson size={15} /> Export JSON Dump
            </button>
            <button type="button" className="btn btn-primary" onClick={createBackup}>
              <Database size={15} /> Create Snapshot Now
            </button>
          </div>
        )}
      </div>

      <div className="tabs">
        {isAdmin && <button type="button" className={`tab-btn ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}><Users size={15} /> Users & Roles</button>}
        <button type="button" className={`tab-btn ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}><ScrollText size={15} /> Activity & Audit Logs</button>
        {isAdmin && <button type="button" className={`tab-btn ${tab === 'backups' ? 'active' : ''}`} onClick={() => setTab('backups')}><Database size={15} /> Backup & Recovery</button>}
      </div>

      {tab === 'users' && isAdmin && (
        <>
          <div className="card" style={{ marginBottom: 20 }}>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Emp #</th><th>Name</th><th>Email</th><th>Role</th><th>Assigned Site</th><th>Last Login</th><th>Status</th><th style={{ textAlign: 'right' }}>Action</th></tr></thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="mono">{u.employee_code}</td>
                      <td><strong>{u.full_name}</strong><div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{u.phone}</div></td>
                      <td>{u.email}</td>
                      <td><span className="badge badge-info"><ShieldCheck size={12} /> {u.role_name}</span></td>
                      <td>{u.warehouse_name || 'All Warehouses'}</td>
                      <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>{formatDateTime(u.last_login)}</td>
                      <td><span className={`badge ${u.status === 'active' ? 'badge-success' : 'badge-danger'}`}>{u.status}</span></td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button" className="btn btn-secondary btn-sm"
                          onClick={() => {
                            setEditingUser(u);
                            setUserForm({ full_name: u.full_name, email: u.email, password: '', role_id: String(u.role_id), warehouse_id: String(u.warehouse_id || ''), phone: u.phone || '', status: u.status });
                            setUserModal(true);
                          }}
                        >
                          <KeyRound size={13} /> Manage
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><h3>Role-Based Access Control (RBAC) Roles</h3></div>
            <div className="card-body" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
              {roles.map((r) => (
                <div key={r.id} style={{ border: '1px solid var(--border-light)', borderRadius: 9, padding: 14, background: 'var(--slate-50)' }}>
                  <strong style={{ color: 'var(--blue-800)', fontSize: 13.5 }}>{r.name}</strong>
                  <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>{r.description}</p>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>
                    {r.permissions.includes('*') ? 'Full Unrestricted Access (*)' : `${r.permissions.length} granted permission scopes`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {tab === 'audit' && (
        <div className="card">
          <div className="card-body" style={{ paddingBottom: 0 }}>
            <div className="toolbar">
              <div className="search-box">
                <ScrollText size={16} />
                <input placeholder="Filter audit trail by user, action, or entity..." value={logSearch} onChange={(e) => setLogSearch(e.target.value)} />
              </div>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Timestamp</th><th>User</th><th>Role</th><th>Action</th><th>Entity</th><th>Details</th><th>IP</th></tr></thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td style={{ fontSize: 12, whiteSpace: 'nowrap', color: 'var(--text-muted)' }}>{formatDateTime(l.created_at)}</td>
                    <td><strong>{l.user_name}</strong></td>
                    <td><span className="badge badge-slate">{l.user_role}</span></td>
                    <td className="mono" style={{ fontWeight: 600, color: 'var(--blue-700)' }}>{l.action}</td>
                    <td className="mono">{l.entity_type} {l.entity_id ? `(${l.entity_id})` : ''}</td>
                    <td style={{ fontSize: 12 }}>{l.details}</td>
                    <td className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>{l.ip_address}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'backups' && isAdmin && (
        <div className="card">
          <div className="card-header">
            <div>
              <h3>Database Snapshots & Disaster Recovery</h3>
              <p>Live WAL-safe SQLite backups stored securely on the server with instant restore capability</p>
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Filename</th><th>Size</th><th>Created By</th><th>Timestamp</th><th>Notes</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.id}>
                    <td className="mono" style={{ fontWeight: 600 }}>{b.filename}</td>
                    <td className="tabular">{Math.round(b.size_bytes / 1024)} KB</td>
                    <td>{b.created_by_name || 'System'}</td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)' }}>{formatDateTime(b.created_at)}</td>
                    <td style={{ fontSize: 12 }}>{b.notes}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginRight: 6 }} onClick={() => downloadFile(`/api/backups/${b.id}/download`, b.filename)}>
                        <Download size={13} /> Download
                      </button>
                      <button type="button" className="btn btn-dark btn-sm" onClick={() => restoreBackup(b)}>
                        <RotateCcw size={13} /> Restore
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={userModal} onClose={() => setUserModal(false)} title={editingUser ? `Manage User — ${editingUser.email}` : 'Create New User Account'} footer={<><button type="button" className="btn btn-secondary" onClick={() => setUserModal(false)}>Cancel</button><button type="submit" form="user-form" className="btn btn-primary">Save User</button></>}>
        <form id="user-form" onSubmit={handleSaveUser} className="form-grid">
          <div className="form-group full"><label>Full Name *</label><input className="form-control" required value={userForm.full_name} onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })} /></div>
          {!editingUser && <div className="form-group full"><label>Work Email *</label><input type="email" className="form-control" required value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} /></div>}
          <div className="form-group"><label>{editingUser ? 'Reset Password (optional)' : 'Password *'}</label><input type="password" className="form-control" required={!editingUser} minLength={6} value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} placeholder="Min 6 characters" /></div>
          <div className="form-group"><label>Phone</label><input className="form-control" value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} /></div>
          <div className="form-group"><label>Role *</label><select className="form-control" required value={userForm.role_id} onChange={(e) => setUserForm({ ...userForm, role_id: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>
          <div className="form-group"><label>Assigned Warehouse</label><select className="form-control" value={userForm.warehouse_id} onChange={(e) => setUserForm({ ...userForm, warehouse_id: e.target.value })}><option value="">All Warehouses</option>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></div>
          {editingUser && (
            <div className="form-group"><label>Account Status</label><select className="form-control" value={userForm.status} onChange={(e) => setUserForm({ ...userForm, status: e.target.value })}><option value="active">Active</option><option value="inactive">Inactive</option></select></div>
          )}
        </form>
      </Modal>
    </div>
  );
}
