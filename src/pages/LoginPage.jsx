import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Warehouse, Lock, User, Eye, EyeOff, ArrowRight, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

const DEMO_ACCOUNTS = [
  { role: 'System Admin', email: 'smart warehouse', desc: 'Full control' },
  { role: 'Warehouse Manager', email: 'manager@smartwms.co.ke', desc: 'Approve & reports' },
  { role: 'Inventory Controller', email: 'controller@smartwms.co.ke', desc: 'Adjust & count' },
  { role: 'Receiving Officer', email: 'receiving@smartwms.co.ke', desc: 'GRN & inbound' },
  { role: 'Dispatch Officer', email: 'dispatch@smartwms.co.ke', desc: 'Orders & outbound' },
  { role: 'Auditor', email: 'auditor@smartwms.co.ke', desc: 'Read-only logs' },
];

export default function LoginPage() {
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [email, setEmail] = useState('smart warehouse');
  const [password, setPassword] = useState('@2027');
  const [showPw, setShowPw] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const user = await login(email, password);
      toast.success(`Welcome back, ${user.full_name} (${user.role_name})`);
      navigate('/');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-visual">
        <img src="/warehouse-hero.jpg" alt="Automated modern logistics warehouse interior" />
        <div className="login-visual-content">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, marginBottom: 22 }}>
            <div className="brand-mark">
              <Warehouse size={20} />
            </div>
            <span style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.02em' }}>SmartWMS</span>
          </div>
          <h1>Digital Control for Modern Warehouses.</h1>
          <p>
            Manage multi-warehouse inventory, scan barcodes & QR codes in real time, automate
            goods receiving and dispatch, prevent stockouts, and export compliance-ready reports.
          </p>
          <div style={{ display: 'flex', gap: 22, marginTop: 28, fontSize: 13, color: '#bfdbfe' }}>
            <div>
              <strong style={{ display: 'block', color: '#fff', fontSize: 20 }}>99.8%</strong>
              <span>Ledger Accuracy</span>
            </div>
            <div>
              <strong style={{ display: 'block', color: '#fff', fontSize: 20 }}>6 Roles</strong>
              <span>RBAC Protected</span>
            </div>
            <div>
              <strong style={{ display: 'block', color: '#fff', fontSize: 20 }}>Real-Time</strong>
              <span>Barcode & QR</span>
            </div>
          </div>
        </div>
      </div>

      <div className="login-form-side">
        <div className="login-card">
          <div style={{ marginBottom: 24 }}>
            <h2 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.025em' }}>Sign in to SmartWMS</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: 13.5, marginTop: 4 }}>
              Enter your warehouse credentials to access your operations dashboard.
            </p>
          </div>

          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-group">
              <label htmlFor="login-email">Username or Email</label>
              <div style={{ position: 'relative' }}>
                <User size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)' }} />
                <input
                  id="login-email"
                  type="text"
                  className="form-control"
                  style={{ paddingLeft: 38 }}
                  placeholder="smart warehouse"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="form-group">
              <label htmlFor="login-password">Password</label>
              <div style={{ position: 'relative' }}>
                <Lock size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--slate-400)' }} />
                <input
                  id="login-password"
                  type={showPw ? 'text' : 'password'}
                  className="form-control"
                  style={{ paddingLeft: 38, paddingRight: 40 }}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  style={{ position: 'absolute', right: 8, top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--slate-400)', padding: 4 }}
                  aria-label="Toggle password visibility"
                >
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary" style={{ height: 42, marginTop: 6 }} disabled={submitting}>
              {submitting ? 'Authenticating...' : 'Sign In'}
              {!submitting && <ArrowRight size={16} />}
            </button>
          </form>

          <div style={{ marginTop: 24, paddingTop: 18, borderTop: '1px solid var(--border-light)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, fontWeight: 700, color: 'var(--slate-600)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              <ShieldCheck size={14} color="#2563eb" /> Quick-Fill Demo Roles (Password: @2027)
            </div>
            <div className="role-chip-grid">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  className="role-chip"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword('@2027');
                  }}
                >
                  <strong>{acc.role}</strong>
                  <span>{acc.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
