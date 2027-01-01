import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, CameraOff, Search, CheckCircle2, Package, MapPin, AlertTriangle } from 'lucide-react';
import Modal from './Modal';
import { api, formatMoney } from '../api';
import { useToast } from '../context/ToastContext';

function playScanBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1040, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.11);
  } catch {
    // Audio optional
  }
}

export function ScannerWidget({ onProductFound, autoStart = false, actionLabel = 'Select Product' }) {
  const toast = useToast();
  const scannerRef = useRef(null);
  const regionId = useRef(`wms-scanner-${Math.random().toString(36).slice(2, 8)}`);
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [result, setResult] = useState(null);

  const stopCamera = async () => {
    try {
      if (scannerRef.current && scannerRef.current.isScanning) {
        await scannerRef.current.stop();
      }
      scannerRef.current = null;
    } catch {
      // ignore stop errors
    }
    setScanning(false);
  };

  const lookupCode = async (code) => {
    if (!code?.trim()) return;
    setLookingUp(true);
    setCameraError('');
    try {
      const product = await api.get(`/api/scan/${encodeURIComponent(code.trim())}`);
      playScanBeep();
      setResult(product);
      toast.success(`Found: ${product.name}`);
      if (onProductFound) onProductFound(product);
    } catch (err) {
      setResult(null);
      toast.error(err.message);
    } finally {
      setLookingUp(false);
    }
  };

  const startCamera = async () => {
    setCameraError('');
    try {
      const qr = new Html5Qrcode(regionId.current);
      scannerRef.current = qr;
      await qr.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 240, height: 150 } },
        (decodedText) => {
          stopCamera();
          setManualCode(decodedText);
          lookupCode(decodedText);
        },
        () => {}
      );
      setScanning(true);
    } catch (err) {
      setCameraError(
        'Camera unavailable or permission denied. Use the manual barcode/QR/SKU entry below or connect a USB scanner.'
      );
      setScanning(false);
    }
  };

  useEffect(() => {
    if (autoStart) startCamera();
    return () => {
      stopCamera();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      <div className="scanner-viewport" style={{ marginBottom: 14 }}>
        <div id={regionId.current} style={{ width: '100%' }} />
        {!scanning && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center', color: '#e2e8f0' }}>
            <Camera size={40} color="#60a5fa" style={{ marginBottom: 10 }} />
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 4 }}>Barcode & QR Camera Scanner</div>
            <div style={{ fontSize: 12.5, color: '#94a3b8', maxWidth: 340, marginBottom: 14 }}>
              Point your smartphone or webcam at any product Code 128 barcode or QR code for instant lookup.
            </div>
            <button type="button" className="btn btn-primary" onClick={startCamera}>
              <Camera size={16} /> Start Camera Scan
            </button>
          </div>
        )}
      </div>

      {scanning && (
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
          <button type="button" className="btn btn-danger btn-sm" onClick={stopCamera}>
            <CameraOff size={14} /> Stop Camera
          </button>
        </div>
      )}

      {cameraError && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', background: 'var(--warning-bg)', border: '1px solid var(--warning-border)', borderRadius: 8, padding: '10px 12px', marginBottom: 14, color: '#92400e', fontSize: 12.5 }}>
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>{cameraError}</span>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          lookupCode(manualCode);
        }}
        style={{ display: 'flex', gap: 8, marginBottom: 10 }}
      >
        <div className="search-box" style={{ maxWidth: 'none', flex: 1 }}>
          <Search size={16} />
          <input
            type="text"
            placeholder="Scan with USB scanner or enter Barcode / QR / SKU (e.g. 6161100001012)"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            autoFocus
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={lookingUp || !manualCode.trim()}>
          {lookingUp ? 'Searching...' : 'Lookup'}
        </button>
      </form>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
        <span style={{ fontSize: 11.5, color: 'var(--text-muted)', alignSelf: 'center' }}>Quick test codes:</span>
        {['6161100001012', 'ELC-PRT-304', 'PRD-0005', '6161100001098'].map((sample) => (
          <button
            key={sample}
            type="button"
            className="btn btn-secondary btn-sm mono"
            style={{ fontSize: 11 }}
            onClick={() => {
              setManualCode(sample);
              lookupCode(sample);
            }}
          >
            {sample}
          </button>
        ))}
      </div>

      {result && (
        <div className="card" style={{ borderColor: 'var(--blue-200)', background: 'var(--blue-50)' }}>
          <div className="card-body" style={{ padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div className="kpi-icon blue">
                  <Package size={20} />
                </div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <CheckCircle2 size={15} color="#059669" />
                    <strong style={{ fontSize: 14.5 }}>{result.name}</strong>
                  </div>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--slate-600)', marginTop: 2 }}>
                    SKU: {result.sku} • Barcode: {result.barcode}
                  </div>
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--blue-800)' }} className="tabular">
                  {result.total_stock} {result.unit_of_measure}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--slate-600)' }}>Total across warehouses</div>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, marginTop: 12 }}>
              {(result.warehouseStock || []).map((w) => (
                <div key={w.warehouse_id} style={{ background: '#fff', border: '1px solid var(--border-light)', borderRadius: 8, padding: '8px 10px' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 600 }}>{w.warehouse_name}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 2, alignItems: 'center' }}>
                    <strong className="tabular">{w.quantity}</strong>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--slate-500)', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <MapPin size={10} /> {w.shelf_location}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, fontSize: 12, color: 'var(--slate-600)' }}>
              <span>Cost: <strong>{formatMoney(result.purchase_price)}</strong> • Retail: <strong>{formatMoney(result.selling_price)}</strong></span>
              {onProductFound && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onProductFound(result)}>
                  {actionLabel}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ScannerModal({ open, onClose, onSelect, title = 'Scan Product Barcode / QR' }) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="">
      <ScannerWidget
        onProductFound={(product) => {
          if (onSelect) {
            onSelect(product);
          }
        }}
        actionLabel="Use This Product"
      />
    </Modal>
  );
}
