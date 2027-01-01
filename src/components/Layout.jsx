import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Package, ScanBarcode, PackageCheck, Truck, ArrowLeftRight,
  BellRing, BarChart3, Building2, ShieldCheck, LogOut, Menu, Warehouse, X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import ScannerModal from './ScannerModal';

export default function Layout({ children }) {
  const {
    user, logout, hasPerm, warehouses,
    selectedWarehouseId, setSelectedWarehouseId, alertCount,
  } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [quickScanOpen, setQuickScanOpen] = useState(false);
  const navigate = useNavigate();

  const initials = (user?.full_name || 'U')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const navSections = [
    {
      label: 'Operations',
      items: [
        { to: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard:read' },
        { to: '/scanner', label: 'Barcode / QR Scan', icon: ScanBarcode, perm: 'scan:use' },
        { to: '/inventory', label: 'Inventory Catalog', icon: Package, perm: 'inventory:read' },
        { to: '/receiving', label: 'Goods Receiving (GRN)', icon: PackageCheck, perm: 'receiving:read' },
        { to: '/dispatch', label: 'Goods Dispatch', icon: Truck, perm: 'dispatch:read' },
        { to: '/movements', label: 'Movements & Transfers', icon: ArrowLeftRight, perm: 'movements:read' },
      ],
    },
    {
      label: 'Intelligence',
      items: [
        { to: '/alerts', label: 'Low-Stock Alerts', icon: BellRing, perm: 'alerts:read', badge: alertCount > 0 ? alertCount : null },
        { to: '/reports', label: 'Reports & Analytics', icon: BarChart3, perm: 'reports:read' },
      ],
    },
    {
      label: 'Administration',
      items: [
        { to: '/partners', label: 'Suppliers, POs & Sites', icon: Building2, perm: 'partners:read' },
        { to: '/admin', label: 'Users, Audit & Backup', icon: ShieldCheck, perm: 'audit:read' },
      ],
    },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="app-shell">
      <div className={`sidebar-overlay ${sidebarOpen ? 'open' : ''}`} onClick={() => setSidebarOpen(false)} />

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark">
            <Warehouse size={20} />
          </div>
          <div className="brand-text">
            <strong>SmartWMS</strong>
            <span>Logistics Platform</span>
          </div>
          <button
            type="button"
            className="btn-icon mobile-menu-btn"
            style={{ marginLeft: 'auto', color: '#94a3b8', border: 'none' }}
            onClick={() => setSidebarOpen(false)}
          >
            <X size={18} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {navSections.map((section) => {
            const visibleItems = section.items.filter((i) => !i.perm || hasPerm(i.perm));
            if (visibleItems.length === 0) return null;
            return (
              <div key={section.label}>
                <div className="sidebar-section-label">{section.label}</div>
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                      onClick={() => setSidebarOpen(false)}
                    >
                      <Icon size={17} />
                      <span>{item.label}</span>
                      {item.badge != null && <span className="nav-badge">{item.badge}</span>}
                    </NavLink>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <div className="avatar">{initials}</div>
            <div className="sidebar-user-meta">
              <strong>{user?.full_name}</strong>
              <span>{user?.role_name}</span>
            </div>
            <button
              type="button"
              className="btn-icon"
              style={{ color: '#94a3b8' }}
              title="Sign Out"
              onClick={handleLogout}
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={20} />
            </button>

            <div className="wh-switcher">
              <Warehouse size={15} color="#2563eb" />
              <select
                aria-label="Active Warehouse Filter"
                value={selectedWarehouseId}
                onChange={(e) => setSelectedWarehouseId(e.target.value)}
              >
                <option value="">All Warehouses</option>
                {warehouses.map((w) => (
                  <option key={w.id} value={String(w.id)}>
                    {w.name} ({w.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="topbar-right">
            {hasPerm('scan:use') && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setQuickScanOpen(true)}
              >
                <ScanBarcode size={15} color="#1d4ed8" />
                <span className="hide-sm">Quick Scan</span>
              </button>
            )}

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ position: 'relative' }}
              onClick={() => navigate('/alerts')}
              title="Inventory Alerts"
            >
              <BellRing size={17} />
              {alertCount > 0 && (
                <span
                  style={{
                    position: 'absolute', top: 2, right: 2, background: '#dc2626', color: '#fff',
                    fontSize: 10, fontWeight: 700, borderRadius: 999, padding: '0 4.5px', lineHeight: '15px',
                  }}
                >
                  {alertCount}
                </span>
              )}
            </button>
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>

      <ScannerModal
        open={quickScanOpen}
        onClose={() => setQuickScanOpen(false)}
        title="Quick Barcode / QR Product Lookup"
      />
    </div>
  );
}
