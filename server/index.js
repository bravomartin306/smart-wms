import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { UPLOADS_DIR } from './db.js';
import { seedDatabase } from './seed.js';

import authRoutes from './routes/authRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import inventoryRoutes from './routes/inventoryRoutes.js';
import receivingRoutes from './routes/receivingRoutes.js';
import dispatchRoutes from './routes/dispatchRoutes.js';
import movementRoutes from './routes/movementRoutes.js';
import partnerRoutes from './routes/partnerRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import adminRoutes from './routes/adminRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure schema & seed exist on startup
seedDatabase({ force: false });

const app = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Static uploads (product images & GRN docs)
app.use('/uploads', express.static(UPLOADS_DIR));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'SmartWMS API', timestamp: new Date().toISOString() });
});

// Mount API routes
app.use('/api/auth', authRoutes);
app.use('/api', dashboardRoutes);
app.use('/api', inventoryRoutes);
app.use('/api/receiving', receivingRoutes);
app.use('/api/dispatch', dispatchRoutes);
app.use('/api', movementRoutes);
app.use('/api', partnerRoutes);
app.use('/api', reportRoutes);
app.use('/api', adminRoutes);

// Serve built frontend in production
const distPath = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api/')) {
      res.sendFile(path.join(distPath, 'index.html'));
    } else {
      res.status(404).json({ error: 'API endpoint not found.' });
    }
  });
}

// Global error handler
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error.' });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 SmartWMS Server running on http://localhost:${PORT}`);
});
