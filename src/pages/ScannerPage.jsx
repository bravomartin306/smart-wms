import React, { useState } from 'react';
import { PackageCheck, Truck, SlidersHorizontal, ScanBarcode, CheckCircle2 } from 'lucide-react';
import { ScannerWidget } from '../components/ScannerModal';
import { BarcodeSvg, QrCodeImg } from '../components/BarcodeDisplay';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { api } from '../api';

export default function ScannerPage() {
  const { warehouses, selectedWarehouseId, refreshGlobalMeta } = useAuth();
  const toast = useToast();
  const [activeProduct, setActiveProduct] = useState(null);
  const [actionType, setActionType] = useState('IN');
  const [warehouseId, setWarehouseId] = useState(selectedWarehouseId || '');
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const effectiveWhId = warehouseId || String(warehouses[0]?.id || '');

  const handleQuickTransaction = async (e) => {
    e.preventDefault();
    if (!activeProduct) return;
    setSubmitting(true);
    try {
      const res = await api.post('/api/adjustments', {
        product_id: activeProduct.id,
        warehouse_id: Number(effectiveWhId),
        adjustment_type: actionType,
        quantity: Number(quantity),
        reason: reason || `Quick scan ${actionType} via Barcode/QR Workstation`,
      });
      toast.success(`Updated ${activeProduct.sku}! New balance: ${res.newBalance}`);
      // Refresh scanned product balances
      const updated = await api.get(`/api/scan/${encodeURIComponent(activeProduct.barcode)}`);
      setActiveProduct(updated);
      setQuantity(1);
      setReason('');
      refreshGlobalMeta();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Barcode & QR Scanning Workstation</h1>
          <p>Scan with your smartphone camera, USB laser scanner, or manual code entry to update inventory instantly.</p>
        </div>
      </div>

      <div className="grid-2-1">
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <ScanBarcode size={18} color="#2563eb" />
              <h3>Live Scanner & Product Lookup</h3>
            </div>
          </div>
          <div className="card-body">
            <ScannerWidget onProductFound={setActiveProduct} actionLabel="Loaded for Action" />
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="card">
            <div className="card-header">
              <h3>Instant Stock Action</h3>
              <p>Post a scanned transaction directly to the ledger</p>
            </div>
            <div className="card-body">
              {!activeProduct ? (
                <div className="empty-state" style={{ padding: '26px 12px' }}>
                  <ScanBarcode size={30} />
                  <p>Scan or look up a product to record receiving, dispatch, or adjustment.</p>
                </div>
              ) : (
                <form onSubmit={handleQuickTransaction} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ background: 'var(--slate-50)', border: '1px solid var(--border-light)', borderRadius: 8, padding: 10 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>{activeProduct.name}</div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{activeProduct.sku}</div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                    {[
                      { id: 'IN', label: 'Receive', icon: PackageCheck },
                      { id: 'OUT', label: 'Dispatch', icon: Truck },
                      { id: 'DAMAGED', label: 'Damaged', icon: SlidersHorizontal },
                    ].map((btn) => {
                      const Icon = btn.icon;
                      return (
                        <button
                          key={btn.id}
                          type="button"
                          className={`btn btn-sm ${actionType === btn.id ? 'btn-primary' : 'btn-secondary'}`}
                          onClick={() => setActionType(btn.id)}
                        >
                          <Icon size={13} /> {btn.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="form-group">
                    <label>Warehouse</label>
                    <select className="form-control" value={effectiveWhId} onChange={(e) => setWarehouseId(e.target.value)}>
                      {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </select>
                  </div>

                  <div className="form-group">
                    <label>Quantity ({activeProduct.unit_of_measure})</label>
                    <input type="number" min="1" className="form-control" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
                  </div>

                  <div className="form-group">
                    <label>Reference / Notes</label>
                    <input className="form-control" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional delivery or batch note" />
                  </div>

                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    <CheckCircle2 size={16} />
                    {submitting ? 'Updating Ledger...' : `Post ${actionType} Transaction`}
                  </button>
                </form>
              )}
            </div>
          </div>

          {activeProduct && (
            <div className="card">
              <div className="card-header"><h3>Generated Codes</h3></div>
              <div className="card-body" style={{ textAlign: 'center' }}>
                <BarcodeSvg value={activeProduct.barcode} height={44} />
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
                  <QrCodeImg value={activeProduct.qr_code} size={96} />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
