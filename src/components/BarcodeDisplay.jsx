import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import QRCode from 'qrcode';

export function BarcodeSvg({ value, height = 46, width = 1.6, displayValue = true }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && value) {
      try {
        JsBarcode(ref.current, String(value), {
          format: 'CODE128',
          width,
          height,
          displayValue,
          fontSize: 11,
          font: 'JetBrains Mono, monospace',
          margin: 4,
          background: '#ffffff',
          lineColor: '#0f172a',
        });
      } catch (err) {
        console.warn('Barcode render warning:', err.message);
      }
    }
  }, [value, height, width, displayValue]);

  return <svg ref={ref} style={{ maxWidth: '100%' }} />;
}

export function QrCodeImg({ value, size = 110 }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!value) return;
    QRCode.toDataURL(String(value), {
      width: size,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setSrc)
      .catch(() => setSrc(''));
  }, [value, size]);

  if (!src) return null;
  return <img src={src} alt={`QR Code for ${value}`} width={size} height={size} style={{ display: 'block' }} />;
}
