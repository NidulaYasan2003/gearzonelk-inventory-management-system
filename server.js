require('dotenv').config();
const crypto = require('crypto');
const path = require('path');
const express = require('express');
const { createOperationsRouter } = require('./operations-engine');

const app = express();
const PORT = process.env.PORT || 3001;
const ADMIN_USER = (process.env.ADMIN_USER || 'admin').trim();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
const publicDir = path.join(__dirname, 'public');

app.use(express.json());

function requireAdminAuth(req, res, next) {
  if (!ADMIN_PASSWORD) {
    return res
      .status(503)
      .send('Admin dashboard disabled: set ADMIN_PASSWORD in your .env or host environment variables.');
  }

  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) {
    res.setHeader('WWW-Authenticate', 'Basic realm="GearZone LK Command Center"');
    return res.status(401).send('Authentication required.');
  }

  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  const user = sep >= 0 ? decoded.slice(0, sep) : '';
  const pass = sep >= 0 ? decoded.slice(sep + 1) : '';

  const userOk =
    user.length === ADMIN_USER.length &&
    crypto.timingSafeEqual(Buffer.from(user), Buffer.from(ADMIN_USER));
  const passOk =
    pass.length === ADMIN_PASSWORD.length &&
    crypto.timingSafeEqual(Buffer.from(pass), Buffer.from(ADMIN_PASSWORD));

  if (!userOk || !passOk) {
    res.setHeader('WWW-Authenticate', 'Basic realm="GearZone LK Command Center"');
    return res.status(401).send('Invalid credentials.');
  }

  next();
}

app.get('/logo.png', (req, res) => res.sendFile(path.join(publicDir, 'logo.png')));

app.get(['/', '/dispatch'], requireAdminAuth, (req, res) => {
  res.set('Cache-Control', 'no-store').sendFile(path.join(publicDir, 'workspace.html'));
});
app.use('/workspace-assets', express.static(path.join(publicDir, 'workspace-assets')));
app.get(['/operations', '/operations-ui.html'], requireAdminAuth, (req, res) => {
  res.sendFile(path.join(publicDir, 'operations-ui.html'));
});

app.get('/orders/label/:orderId', requireAdminAuth, (req, res) => {
  res.set('Cache-Control', 'no-store').sendFile(path.join(publicDir, 'delivery-label.html'));
});

app.use(createOperationsRouter({ publicDir, authMiddleware: requireAdminAuth }));

app.listen(PORT, () => {
  console.log(`GearZone LK workspace available at http://localhost:${PORT}/`);
});
