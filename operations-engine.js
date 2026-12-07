/**
 * GearZone LK - Daily Operations, Multi-Item Order & A4 Invoice Engine
 * Unified with products.json, WhatsApp orders.json, Versioned Pricing & A4 Invoices.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');

function createOperationsRouter(options = {}) {
  const router = express.Router();
  const dataDir = options.dataDir || path.join(__dirname, 'data');
  const publicDir = options.publicDir || path.join(__dirname, 'public');
  const productsJsonPath = options.productsFile || path.join(__dirname, 'products.json');
  const botOrdersJsonPath = options.botOrdersFile || path.join(__dirname, 'orders.json');
  const authMiddleware = options.authMiddleware || ((req, res, next) => next());

  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  const FILES = {
    products: path.join(dataDir, 'products_master.json'),
    versions: path.join(dataDir, 'terms_versions.json'),
    orders: path.join(dataDir, 'orders_v2.json'),
    stock: path.join(dataDir, 'stock_movements.json'),
    expenses: path.join(dataDir, 'expenses.json'),
    settings: path.join(dataDir, 'business_settings.json')
  };

  function readJson(file, fallback) {
    try {
      if (!fs.existsSync(file)) return fallback;
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(fallback)) {
        return Array.isArray(parsed) ? parsed : fallback;
      }
      if (fallback && typeof fallback === 'object') {
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
      }
      return parsed ?? fallback;
    } catch (e) {
      console.error('Error reading', file, e);
      return fallback;
    }
  }

  function writeJson(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  }

  function getSettings() {
    return readJson(FILES.settings, {
      businessName: 'GEARZONE LK',
      tagline: 'Gear Up Your Tech.',
      phone: '078 666 1033',
      email: 'gearzonelk@gmail.com',
      currency: 'LKR'
    });
  }

  function getSlYearShort(dateStr) {
    if (dateStr && /^\d{4}/.test(String(dateStr))) {
      return String(dateStr).slice(2, 4);
    }
    const now = new Date();
    const slTime = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    return String(slTime.getUTCFullYear()).slice(-2);
  }

  function parseWarrantyString(wStr) {
    if (!wStr || String(wStr).toLowerCase().includes('no')) {
      return { warrantyLength: 0, warrantyUnit: 'None' };
    }
    const m = String(wStr).match(/(\d+)\s*(month|day|year)/i);
    if (!m) return { warrantyLength: 0, warrantyUnit: 'None' };
    let len = Number(m[1]);
    let unit = m[2].toLowerCase();
    if (unit.startsWith('year')) {
      len = len * 12;
      unit = 'Months';
    } else if (unit.startsWith('month')) {
      unit = 'Months';
    } else {
      unit = 'Days';
    }
    return { warrantyLength: len, warrantyUnit: unit };
  }

  function nextTermsId(versions) {
    let maxNum = 0;
    for (const v of versions) {
      const m = String(v.termsId || '').match(/^GZT-(\d+)$/);
      if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
    }
    return `GZT-${String(maxNum + 1).padStart(4, '0')}`;
  }

  function loadCatalogAndVersions() {
    const master = readJson(FILES.products, []);
    const versions = readJson(FILES.versions, []);
    const botCatalog = readJson(productsJsonPath, []);

    let masterDirty = false;
    let versionsDirty = false;

    for (const bp of botCatalog) {
      if (!bp || typeof bp !== 'object') continue;
      const sku = String(bp.id || bp.sku || '').trim().toUpperCase();
      if (!sku) continue;

      let existing = master.find(p => String(p.sku || '').toUpperCase() === sku);
      if (!existing) {
        existing = {
          sku,
          name: bp.name || sku,
          short_name: bp.short_name || bp.name || sku,
          category: bp.category || 'General',
          description: bp.name || bp.specs || sku,
          specs: bp.specs || '',
          reorderAt: 2,
          active: bp.in_stock !== false
        };
        master.push(existing);
        masterDirty = true;
      } else {
        if (!existing.short_name && bp.short_name) {
          existing.short_name = bp.short_name;
          masterDirty = true;
        }
        if (!existing.specs && bp.specs) {
          existing.specs = bp.specs;
          masterDirty = true;
        }
        if (bp.name && (!existing.name || existing.name === existing.sku)) {
          existing.name = bp.name;
          masterDirty = true;
        }
      }

      const skuVersions = versions.filter(v => String(v.sku || '').toUpperCase() === sku);
      const botPrice = Number(bp.price_lkr || 0);
      const parsedW = parseWarrantyString(bp.warranty);

      if (!skuVersions.length) {
        versions.push({
          termsId: nextTermsId(versions),
          sku,
          validFrom: new Date().toISOString().slice(0, 10),
          sellingPrice: botPrice,
          unitCost: 0,
          warrantyLength: parsedW.warrantyLength,
          warrantyUnit: parsedW.warrantyUnit,
          notes: 'Synced from products.json'
        });
        versionsDirty = true;
      } else {
        for (const v of skuVersions) {
          if (Number(v.sellingPrice || 0) === 0 && botPrice > 0) {
            v.sellingPrice = botPrice;
            versionsDirty = true;
          }
          if ((!v.warrantyLength || Number(v.warrantyLength) === 0) && parsedW.warrantyLength > 0) {
            v.warrantyLength = parsedW.warrantyLength;
            v.warrantyUnit = parsedW.warrantyUnit;
            versionsDirty = true;
          }
        }
      }
    }

    if (masterDirty) writeJson(FILES.products, master);
    if (versionsDirty) writeJson(FILES.versions, versions);

    return { products: master, versions, botCatalog };
  }

  function syncProductToBotCatalog(prod, latestVersion) {
    const botCatalog = readJson(productsJsonPath, []);
    const idx = botCatalog.findIndex(p => String(p.id || p.sku || '').toUpperCase() === prod.sku);
    const warrantyText = latestVersion && Number(latestVersion.warrantyLength) > 0
      ? `${latestVersion.warrantyLength} ${String(latestVersion.warrantyUnit || 'months').toLowerCase()}`
      : 'No warranty';

    const updatedEntry = {
      id: prod.sku,
      short_name: prod.short_name || prod.name,
      name: prod.name,
      category: prod.category || 'General',
      price_lkr: Number(latestVersion ? latestVersion.sellingPrice : 0),
      in_stock: prod.active !== false,
      warranty: warrantyText,
      specs: prod.specs || prod.description || ''
    };

    if (idx === -1) {
      botCatalog.push(updatedEntry);
    } else {
      botCatalog[idx] = { ...botCatalog[idx], ...updatedEntry };
    }
    writeJson(productsJsonPath, botCatalog);
  }

  function addWarrantyPeriod(dateStr, length, unit) {
    if (!length || Number(length) <= 0 || !unit || unit === 'None') return null;
    const base = new Date(dateStr + 'T00:00:00');
    if (isNaN(base.getTime())) return null;
    if (unit.toLowerCase().startsWith('month')) {
      base.setMonth(base.getMonth() + Number(length));
    } else if (unit.toLowerCase().startsWith('day')) {
      base.setDate(base.getDate() + Number(length));
    }
    return base.toISOString().slice(0, 10);
  }

  function getLatestVersionForSku(sku, versions) {
    const clean = String(sku || '').toUpperCase();
    const matching = versions.filter(v => String(v.sku || '').toUpperCase() === clean);
    if (!matching.length) return null;
    return matching[matching.length - 1];
  }

  function normalizeBotOrder(bo) {
    const stageMap = {
      CONFIRMED_AWAITING_DISPATCH: 'Reserved',
      DISPATCHED: 'Dispatched',
      DELIVERED: 'Delivered',
      CANCELLED: 'Cancelled'
    };
    const dateStr = bo.createdAt
      ? new Date(bo.createdAt).toISOString().slice(0, 10)
      : new Date().toISOString().slice(0, 10);

    return {
      orderId: bo.orderId,
      legacyOrderId: bo.legacyOrderId || undefined,
      source: 'WhatsApp',
      date: dateStr,
      customer: bo.customerName || 'WhatsApp Customer',
      phone: bo.customerPhone || '',
      address: bo.deliveryDetails || '',
      stage: stageMap[bo.status] || 'Reserved',
      deliveryFee: Number(bo.deliveryFee || 0),
      amountReceived: Number(bo.amountReceived || 0),
      discountType: bo.discountType || '',
      discountValue: Number(bo.discountValue || 0),
      offerName: bo.offerName || '',
      notes: [bo.paymentMethod, bo.adminNote, bo.trackingNote].filter(Boolean).join(' | '),
      items: (bo.items || []).map(it => ({
        sku: String(it.id || it.sku || '').toUpperCase(),
        qty: Number(it.qty || 1),
        agreedPrice: Number(it.price_lkr || it.unitPrice || 0) || null,
        description: it.name || it.short_name || it.id
      })),
      createdAt: bo.createdAt || new Date().toISOString()
    };
  }

  function standardizeOrderNumbers(v2Orders, botOrders) {
    const standardRegex = /^GZ[WM]\d{2}\d{4}$/;
    const maxByPrefix = {};
    const legacyToNewMap = new Map();

    const registerId = (id) => {
      const s = String(id || '').trim().toUpperCase();
      if (standardRegex.test(s)) {
        const prefix = s.slice(0, 5);
        const seq = parseInt(s.slice(5), 10);
        if (!isNaN(seq)) {
          maxByPrefix[prefix] = Math.max(maxByPrefix[prefix] || 0, seq);
        }
      }
    };

    v2Orders.forEach(o => registerId(o.orderId));
    botOrders.forEach(o => registerId(o.orderId));

    let v2Changed = false;
    let botChanged = false;

    for (let i = v2Orders.length - 1; i >= 0; i--) {
      const ord = v2Orders[i];
      const currentId = String(ord.orderId || '').trim().toUpperCase();
      if (!standardRegex.test(currentId)) {
        const channel = ord.source === 'WhatsApp' ? 'W' : 'M';
        const yy = getSlYearShort(ord.date || ord.createdAt);
        const prefix = `GZ${channel}${yy}`;
        const nextSeq = (maxByPrefix[prefix] || 0) + 1;
        maxByPrefix[prefix] = nextSeq;
        const newId = `${prefix}${String(nextSeq).padStart(4, '0')}`;
        if (!ord.legacyOrderId && ord.orderId) ord.legacyOrderId = ord.orderId;
        legacyToNewMap.set(currentId, newId);
        ord.orderId = newId;
        v2Changed = true;
      }
    }

    for (let i = 0; i < botOrders.length; i++) {
      const ord = botOrders[i];
      const currentId = String(ord.orderId || '').trim().toUpperCase();
      if (!standardRegex.test(currentId)) {
        let newId = legacyToNewMap.get(currentId);
        if (!newId) {
          const yy = getSlYearShort(ord.createdAt);
          const prefix = `GZW${yy}`;
          const nextSeq = (maxByPrefix[prefix] || 0) + 1;
          maxByPrefix[prefix] = nextSeq;
          newId = `${prefix}${String(nextSeq).padStart(4, '0')}`;
        }
        if (!ord.legacyOrderId && ord.orderId) ord.legacyOrderId = ord.orderId;
        ord.orderId = newId;
        botChanged = true;
      }
    }

    if (v2Changed) writeJson(FILES.orders, v2Orders);
    if (botChanged && fs.existsSync(botOrdersJsonPath)) writeJson(botOrdersJsonPath, botOrders);
  }

  function loadAllRawOrders() {
    const v2Orders = readJson(FILES.orders, []);
    const botOrders = readJson(botOrdersJsonPath, []);
    standardizeOrderNumbers(v2Orders, botOrders);

    const seen = new Set(v2Orders.map(o => o.orderId));
    const combined = [...v2Orders];

    for (const bo of botOrders) {
      if (bo && bo.orderId && !seen.has(bo.orderId)) {
        combined.push(normalizeBotOrder(bo));
        seen.add(bo.orderId);
      }
    }
    return combined;
  }

  function computeInventory(products, versions, stockMovements, orders) {
    return products.map(p => {
      const cleanSku = String(p.sku || '').toUpperCase();
      const latest = getLatestVersionForSku(cleanSku, versions) || {
        termsId: '',
        sellingPrice: 0,
        unitCost: 0,
        warrantyLength: 0,
        warrantyUnit: 'None'
      };

      const netStockAdded = stockMovements
        .filter(m => String(m.sku || '').toUpperCase() === cleanSku)
        .reduce((sum, m) => sum + Number(m.qtyChange || 0), 0);

      let unitsSent = 0;
      let reserved = 0;

      for (const ord of orders) {
        if (ord.stage === 'Cancelled' || ord.stage === 'Draft') continue;
        for (const item of (ord.items || [])) {
          const itemSku = String(item.sku || item.id || '').toUpperCase();
          if (itemSku !== cleanSku) continue;
          const q = Number(item.qty || 0);
          if (ord.stage === 'Reserved') {
            reserved += q;
          } else if (ord.stage === 'Dispatched' || ord.stage === 'Delivered') {
            unitsSent += q;
          }
        }
      }

      const onHand = netStockAdded - unitsSent;
      const available = onHand - reserved;
      const status = available <= Number(p.reorderAt || 0) ? 'Reorder' : 'OK';

      return {
        ...p,
        sku: cleanSku,
        currentTermsId: latest.termsId,
        currentPrice: Number(latest.sellingPrice || 0),
        currentCost: Number(latest.unitCost || 0),
        warrantyLength: Number(latest.warrantyLength || 0),
        warrantyUnit: latest.warrantyUnit || 'None',
        warrantyLabel: Number(latest.warrantyLength || 0) > 0
          ? `${latest.warrantyLength} ${String(latest.warrantyUnit || 'months').toLowerCase()}`
          : 'No warranty',
        netStockAdded,
        unitsSent,
        onHand,
        reserved,
        available,
        review: status
      };
    });
  }

  function recalculateOrder(order, products, versions, botCatalog = []) {
    const dateStr = order.date || new Date().toISOString().slice(0, 10);
    let itemSubtotal = 0;
    let recordedItemCost = 0;

    const normalizedItems = (order.items || []).map((rawItem, idx) => {
      const rawSku = String(rawItem.sku || rawItem.id || '').trim().toUpperCase();
      const rawDescLower = String(rawItem.description || rawItem.productName || '').trim().toLowerCase();

      const prod = products.find(p => String(p.sku || '').toUpperCase() === rawSku)
        || products.find(p =>
          (p.name && p.name.toLowerCase() === rawDescLower) ||
          (p.description && p.description.toLowerCase() === rawDescLower)
        )
        || {};

      const resolvedSku = prod.sku || rawSku;
      const botProd = botCatalog.find(bp => String(bp.id || bp.sku || '').toUpperCase() === resolvedSku)
        || botCatalog.find(bp =>
          (bp.name && bp.name.toLowerCase() === rawDescLower) ||
          (bp.short_name && bp.short_name.toLowerCase() === rawDescLower)
        )
        || {};

      const ver = (rawItem.termsId ? versions.find(v => v.termsId === rawItem.termsId) : null)
        || getLatestVersionForSku(resolvedSku, versions)
        || { termsId: '', sellingPrice: 0, unitCost: 0, warrantyLength: 0, warrantyUnit: 'None' };

      const qty = Math.max(1, Number(rawItem.qty || 1));

      const catalogPrice = Number(ver.sellingPrice || 0) > 0
        ? Number(ver.sellingPrice)
        : Number(botProd.price_lkr || 0);

      let resolvedPrice = 0;
      if (rawItem.isFreeGift === true) {
        resolvedPrice = 0;
      } else if (Number(rawItem.agreedPrice || 0) > 0) {
        resolvedPrice = Number(rawItem.agreedPrice);
      } else if (Number(rawItem.unitPrice || 0) > 0) {
        resolvedPrice = Number(rawItem.unitPrice);
      } else if (Number(rawItem.price_lkr || 0) > 0) {
        resolvedPrice = Number(rawItem.price_lkr);
      } else if (Number(rawItem.price || 0) > 0) {
        resolvedPrice = Number(rawItem.price);
      } else {
        resolvedPrice = catalogPrice;
      }

      const unitPrice = resolvedPrice;
      const unitCost = rawItem.actualCost !== undefined && rawItem.actualCost !== '' && rawItem.actualCost !== null
        ? Number(rawItem.actualCost)
        : Number(ver.unitCost || 0);

      const lineTotal = unitPrice * qty;
      const lineCost = unitCost * qty;
      itemSubtotal += lineTotal;
      recordedItemCost += lineCost;

      const parsedBotWarranty = parseWarrantyString(botProd.warranty);
      const wLen = Number(ver.warrantyLength || parsedBotWarranty.warrantyLength || 0);
      const wUnit = (ver.warrantyLength > 0 ? ver.warrantyUnit : parsedBotWarranty.warrantyUnit) || 'None';
      const warrantyPeriod = wLen > 0 ? `${wLen} ${wUnit}` : 'No warranty';
      const warrantyExpires = addWarrantyPeriod(dateStr, wLen, wUnit);

      const fullName = prod.name || botProd.name || rawItem.productName || rawItem.description || resolvedSku;
      const displayDescription = rawItem.customDescription || fullName;

      return {
        lineNo: idx + 1,
        sku: resolvedSku,
        termsId: ver.termsId,
        description: displayDescription,
        productName: fullName,
        qty,
        unitPrice,
        agreedPrice: Number(rawItem.agreedPrice || 0) > 0 ? Number(rawItem.agreedPrice) : null,
        lineTotal,
        unitCost,
        actualCost: rawItem.actualCost !== undefined && rawItem.actualCost !== '' && rawItem.actualCost !== null
          ? Number(rawItem.actualCost)
          : null,
        lineCost,
        warrantyLength: wLen,
        warrantyUnit: wUnit,
        warrantyPeriod,
        warrantyExpires
      };
    });

    const discountType = order.discountType || '';
    const discountValue = Number(order.discountValue || 0);
    let discountLkr = 0;
    if (discountType === '%' && discountValue > 0) {
      discountLkr = Math.round((itemSubtotal * Math.min(100, discountValue)) / 100);
    } else if (discountType === 'LKR' && discountValue > 0) {
      discountLkr = Math.min(itemSubtotal, discountValue);
    }

    const deliveryFee = Number(order.deliveryFee ?? order.delivery_fee ?? 0);
    const amountReceived = Number(order.amountReceived || 0);
    const total = Math.max(0, itemSubtotal - discountLkr) + deliveryFee;
    const balance = total - amountReceived;

    let paymentStatus = 'Unpaid';
    if (total === 0 && amountReceived === 0) paymentStatus = 'Free / Zero';
    else if (amountReceived > total) paymentStatus = 'Overpaid';
    else if (amountReceived === total) paymentStatus = 'Paid';
    else if (amountReceived > 0) paymentStatus = 'Partial';

    const reviewFlags = [];
    if (!order.customer) reviewFlags.push('Missing customer');
    if (!normalizedItems.length) reviewFlags.push('No items');
    if (amountReceived > total) reviewFlags.push('Overpayment');

    return {
      ...order,
      date: dateStr,
      stage: order.stage || 'Reserved',
      items: normalizedItems,
      itemSubtotal,
      discountType,
      discountValue,
      offerName: order.offerName || '',
      discountLkr,
      deliveryFee,
      total,
      amountReceived,
      balance,
      paymentStatus,
      recordedItemCost,
      orderMarginBeforeExpenses: (itemSubtotal - discountLkr) - recordedItemCost,
      review: reviewFlags.length ? reviewFlags.join('; ') : 'OK'
    };
  }

  function nextManualOrderId(allOrders, dateStr) {
    const yy = getSlYearShort(dateStr);
    const prefix = `GZM${yy}`;

    let maxSeq = 0;
    for (const o of allOrders) {
      const id = String(o.orderId || '').trim().toUpperCase();
      if (id.startsWith(prefix)) {
        const numPart = parseInt(id.slice(prefix.length), 10);
        if (!isNaN(numPart) && numPart > maxSeq) {
          maxSeq = numPart;
        }
      }
    }
    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }

  router.get('/api/operations/state', authMiddleware, (req, res) => {
    try {
      const { products, versions, botCatalog } = loadCatalogAndVersions();
      const stockMovements = readJson(FILES.stock, []);
      const expenses = readJson(FILES.expenses, []);
      const rawOrders = loadAllRawOrders();
      const orders = rawOrders.map(o => recalculateOrder(o, products, versions, botCatalog));
      const inventory = computeInventory(products, versions, stockMovements, orders);

      res.json({
        settings: getSettings(),
        inventory,
        versions,
        orders,
        stockMovements,
        expenses
      });
    } catch (err) {
      console.error('GET /api/operations/state error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/orders/manual', authMiddleware, (req, res) => {
    try {
      const {
        date, customer, phone, address, stage,
        deliveryFee, amountReceived, discountType, discountValue,
        offerName, notes, items
      } = req.body || {};

      if (!customer || !Array.isArray(items) || !items.length) {
        return res.status(400).json({ error: 'Customer name and at least one product item are required.' });
      }

      const { products, versions, botCatalog } = loadCatalogAndVersions();
      const orders = readJson(FILES.orders, []);
      const allOrders = loadAllRawOrders();
      const orderDate = date || new Date().toISOString().slice(0, 10);

      const orderId = nextManualOrderId(allOrders, orderDate);
      const newOrder = recalculateOrder({
        orderId,
        source: 'Manual',
        date: orderDate,
        customer: String(customer).trim(),
        phone: String(phone || '').trim(),
        address: String(address || '').trim(),
        stage: stage || 'Reserved',
        deliveryFee: Number(deliveryFee || 0),
        amountReceived: Number(amountReceived || 0),
        discountType: discountType || '',
        discountValue: Number(discountValue || 0),
        offerName: String(offerName || '').trim(),
        notes: String(notes || '').trim(),
        items,
        createdAt: new Date().toISOString()
      }, products, versions, botCatalog);

      orders.unshift(newOrder);
      writeJson(FILES.orders, orders);
      res.json({ ok: true, order: newOrder });
    } catch (err) {
      console.error('POST /api/orders/manual error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/api/orders/:orderId', authMiddleware, (req, res) => {
    try {
      const { products, versions, botCatalog } = loadCatalogAndVersions();
      loadAllRawOrders();
      const orders = readJson(FILES.orders, []);
      const botOrders = readJson(botOrdersJsonPath, []);
      let idx = orders.findIndex(o => o.orderId === req.params.orderId || o.legacyOrderId === req.params.orderId);

      if (idx === -1) {
        const botFound = botOrders.find(o => o.orderId === req.params.orderId || o.legacyOrderId === req.params.orderId);
        if (!botFound) return res.status(404).json({ error: 'Order not found' });
        orders.unshift(normalizeBotOrder(botFound));
        idx = 0;
      }

      if (req.headers['if-match'] === '"Reserved"' && orders[idx].stage !== 'Reserved') {
        return res.status(412).json({ error: 'The order stage has changed. Refresh the queue.' });
      }
      const merged = {
        ...orders[idx],
        ...(req.body || {}),
        orderId: orders[idx].orderId,
        updatedAt: new Date().toISOString()
      };
      orders[idx] = recalculateOrder(merged, products, versions, botCatalog);
      writeJson(FILES.orders, orders);

      // Sync stage change back to orders.json if this order also exists there
      const botIdx = botOrders.findIndex(o => o.orderId === orders[idx].orderId || o.legacyOrderId === orders[idx].orderId);
      if (botIdx !== -1 && req.body?.stage) {
        const reverseStageMap = {
          Reserved: 'CONFIRMED_AWAITING_DISPATCH',
          Dispatched: 'DISPATCHED',
          Delivered: 'DELIVERED',
          Cancelled: 'CANCELLED'
        };
        if (reverseStageMap[req.body.stage]) {
          botOrders[botIdx].status = reverseStageMap[req.body.stage];
          botOrders[botIdx].updatedAt = new Date().toISOString();
          writeJson(botOrdersJsonPath, botOrders);
        }
      }

      res.json({ ok: true, order: orders[idx] });
    } catch (err) {
      console.error('PUT /api/orders/:orderId error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/api/orders/:orderId', authMiddleware, (req, res) => {
    try {
      const targetId = String(req.params.orderId || '').trim();
      const v2Orders = readJson(FILES.orders, []);
      const botOrders = readJson(botOrdersJsonPath, []);

      const nextV2 = v2Orders.filter(o => o.orderId !== targetId && o.legacyOrderId !== targetId);
      const nextBot = botOrders.filter(o => o.orderId !== targetId && o.legacyOrderId !== targetId);

      if (nextV2.length === v2Orders.length && nextBot.length === botOrders.length) {
        return res.status(404).json({ error: 'Order not found' });
      }

      writeJson(FILES.orders, nextV2);
      if (fs.existsSync(botOrdersJsonPath)) {
        writeJson(botOrdersJsonPath, nextBot);
      }

      res.json({ ok: true, deletedOrderId: targetId });
    } catch (err) {
      console.error('DELETE /api/orders/:orderId error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/products/version', authMiddleware, (req, res) => {
    try {
      const {
        sku, name, short_name, category, description, specs, reorderAt,
        sellingPrice, unitCost, warrantyLength, warrantyUnit, validFrom, notes, active
      } = req.body || {};

      if (!sku) return res.status(400).json({ error: 'SKU is required' });

      const { products, versions } = loadCatalogAndVersions();

      const cleanSku = String(sku).trim().toUpperCase();
      let prodIdx = products.findIndex(p => String(p.sku || '').toUpperCase() === cleanSku);
      if (prodIdx === -1) {
        products.push({
          sku: cleanSku,
          name: String(name || cleanSku).trim(),
          short_name: String(short_name || name || cleanSku).trim(),
          category: String(category || 'General').trim(),
          description: String(description || name || cleanSku).trim(),
          specs: String(specs || description || '').trim(),
          reorderAt: Number(reorderAt || 1),
          active: active !== false
        });
        prodIdx = products.length - 1;
      } else {
        if (name !== undefined && name !== '') products[prodIdx].name = String(name).trim();
        if (short_name !== undefined && short_name !== '') products[prodIdx].short_name = String(short_name).trim();
        if (category !== undefined && category !== '') products[prodIdx].category = String(category).trim();
        if (description !== undefined) products[prodIdx].description = String(description).trim();
        if (specs !== undefined) products[prodIdx].specs = String(specs).trim();
        if (reorderAt !== undefined) products[prodIdx].reorderAt = Number(reorderAt);
        if (active !== undefined) products[prodIdx].active = Boolean(active);
      }

      const wLen = Number(warrantyLength || 0);
      const version = {
        termsId: nextTermsId(versions),
        sku: cleanSku,
        validFrom: validFrom || new Date().toISOString().slice(0, 10),
        sellingPrice: Number(sellingPrice || 0),
        unitCost: Number(unitCost || 0),
        warrantyLength: wLen,
        warrantyUnit: wLen > 0 ? (warrantyUnit || 'Months') : 'None',
        notes: String(notes || '').trim()
      };

      versions.push(version);
      writeJson(FILES.products, products);
      writeJson(FILES.versions, versions);
      syncProductToBotCatalog(products[prodIdx], version);

      res.json({ ok: true, product: products[prodIdx], version });
    } catch (err) {
      console.error('POST /api/products/version error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.delete('/api/products/:sku', authMiddleware, (req, res) => {
    try {
      const cleanSku = String(req.params.sku || '').trim().toUpperCase();
      const products = readJson(FILES.products, []);
      const versions = readJson(FILES.versions, []);
      const botCatalog = readJson(productsJsonPath, []);

      const nextProducts = products.filter(p => String(p.sku || '').toUpperCase() !== cleanSku);
      const nextVersions = versions.filter(v => String(v.sku || '').toUpperCase() !== cleanSku);
      const nextBotCatalog = botCatalog.filter(bp => String(bp.id || bp.sku || '').toUpperCase() !== cleanSku);

      if (nextProducts.length === products.length && nextBotCatalog.length === botCatalog.length) {
        return res.status(404).json({ error: 'Product not found' });
      }

      writeJson(FILES.products, nextProducts);
      writeJson(FILES.versions, nextVersions);
      if (fs.existsSync(productsJsonPath)) {
        writeJson(productsJsonPath, nextBotCatalog);
      }

      res.json({ ok: true, deletedSku: cleanSku });
    } catch (err) {
      console.error('DELETE /api/products/:sku error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/stock-movements', authMiddleware, (req, res) => {
    try {
      const { date, sku, reason, qtyChange, reference, notes } = req.body || {};
      if (!sku || !reason || qtyChange === undefined || Number(qtyChange) === 0) {
        return res.status(400).json({ error: 'SKU, reason, and non-zero quantity change are required.' });
      }
      const movements = readJson(FILES.stock, []);
      const entry = {
        id: `STK-${String(movements.length + 1).padStart(4, '0')}`,
        date: date || new Date().toISOString().slice(0, 10),
        sku: String(sku).trim().toUpperCase(),
        reason: String(reason).trim(),
        qtyChange: Number(qtyChange),
        reference: String(reference || '').trim(),
        notes: String(notes || '').trim()
      };
      movements.unshift(entry);
      writeJson(FILES.stock, movements);
      res.json({ ok: true, movement: entry });
    } catch (err) {
      console.error('POST /api/stock-movements error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/api/expenses', authMiddleware, (req, res) => {
    try {
      const { date, category, amount, orderId, description, reference } = req.body || {};
      if (!category || amount === undefined || Number(amount) < 0) {
        return res.status(400).json({ error: 'Category and non-negative LKR amount are required.' });
      }
      const expenses = readJson(FILES.expenses, []);
      const entry = {
        id: `EXP-${String(expenses.length + 1).padStart(4, '0')}`,
        date: date || new Date().toISOString().slice(0, 10),
        category: String(category).trim(),
        amount: Number(amount),
        orderId: String(orderId || '').trim(),
        description: String(description || '').trim(),
        reference: String(reference || '').trim()
      };
      expenses.unshift(entry);
      writeJson(FILES.expenses, expenses);
      res.json({ ok: true, expense: entry });
    } catch (err) {
      console.error('POST /api/expenses error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/api/pnl', authMiddleware, (req, res) => {
    try {
      const year = String(req.query.year || new Date().getFullYear());
      const { products, versions, botCatalog } = loadCatalogAndVersions();
      const stockMovements = readJson(FILES.stock, []);
      const expenses = readJson(FILES.expenses, []);
      const orders = loadAllRawOrders().map(o => recalculateOrder(o, products, versions, botCatalog));

      const delivered = orders.filter(o => o.stage === 'Delivered' && String(o.date).startsWith(year));
      const pending = orders.filter(o => (o.stage === 'Reserved' || o.stage === 'Dispatched') && String(o.date).startsWith(year));
      const yearExpenses = expenses.filter(e => String(e.date).startsWith(year));

      const sumCat = (cat) => yearExpenses.filter(e => e.category === cat).reduce((s, e) => s + Number(e.amount || 0), 0);

      const itemsBeforeDiscounts = delivered.reduce((s, o) => s + o.itemSubtotal, 0);
      const orderDiscounts = delivered.reduce((s, o) => s + o.discountLkr, 0);
      const productRefunds = sumCat('Sales refund');
      const netProductRevenue = itemsBeforeDiscounts - orderDiscounts - productRefunds;
      const deliveryCharged = delivered.reduce((s, o) => s + o.deliveryFee, 0);
      const deliveryRefunded = sumCat('Delivery refund');
      const totalRevenue = netProductRevenue + deliveryCharged - deliveryRefunded;

      const recordedCogs = delivered.reduce((s, o) => s + o.recordedItemCost, 0);
      const costRestoredOnReturns = sumCat('COGS reversal');
      const netCogs = recordedCogs - costRestoredOnReturns;
      const grossProfit = totalRevenue - netCogs;

      const opExpensesBreakdown = {
        'Delivery costs': sumCat('Delivery'),
        'Packaging': sumCat('Packaging'),
        'Marketing': sumCat('Marketing'),
        'Payment fees': sumCat('Payment fees'),
        'Warranty costs': sumCat('Warranty cost'),
        'Other operating expenses': ['Travel', 'Utilities', 'Registration', 'Other expense', 'Stock loss']
          .reduce((s, c) => s + sumCat(c), 0)
      };
      const totalOpExpenses = Object.values(opExpensesBreakdown).reduce((a, b) => a + b, 0);
      const operatingProfit = grossProfit - totalOpExpenses;
      const operatingMargin = totalRevenue > 0 ? (operatingProfit / totalRevenue) * 100 : null;
      const pendingMarginBeforeExpenses = pending.reduce((s, o) => s + o.orderMarginBeforeExpenses, 0);

      const months = Array.from({ length: 12 }, (_, i) => {
        const mPrefix = `${year}-${String(i + 1).padStart(2, '0')}`;
        const mOrders = delivered.filter(o => String(o.date).startsWith(mPrefix));
        const mExp = yearExpenses.filter(e => String(e.date).startsWith(mPrefix));
        const mSumCat = (c) => mExp.filter(e => e.category === c).reduce((s, e) => s + Number(e.amount || 0), 0);

        const salesInclDelivery = mOrders.reduce((s, o) => s + o.total, 0);
        const refunds = mSumCat('Sales refund') + mSumCat('Delivery refund');
        const netGoodsCost = mOrders.reduce((s, o) => s + o.recordedItemCost, 0) - mSumCat('COGS reversal');
        const opExp = ['Delivery', 'Packaging', 'Marketing', 'Payment fees', 'Warranty cost', 'Travel', 'Utilities', 'Registration', 'Other expense', 'Stock loss']
          .reduce((s, c) => s + mSumCat(c), 0);
        const opProfit = (salesInclDelivery - refunds) - netGoodsCost - opExp;
        return {
          month: mPrefix,
          salesInclDelivery,
          refunds,
          netGoodsCost,
          expenses: opExp,
          operatingProfit: opProfit,
          margin: (salesInclDelivery - refunds) > 0 ? (opProfit / (salesInclDelivery - refunds)) * 100 : null
        };
      });

      const inv = computeInventory(products, versions, stockMovements, orders);
      const productProfitability = inv.map(p => {
        let unitsSold = 0, itemSales = 0, allocDiscounts = 0, recCost = 0;
        for (const o of delivered) {
          for (const it of o.items) {
            if (it.sku !== p.sku) continue;
            unitsSold += it.qty;
            itemSales += it.lineTotal;
            recCost += it.lineCost;
            if (o.itemSubtotal > 0 && o.discountLkr > 0) {
              allocDiscounts += Math.round((it.lineTotal / o.itemSubtotal) * o.discountLkr);
            }
          }
        }
        const netItemSales = itemSales - allocDiscounts;
        const gp = netItemSales - recCost;
        return {
          sku: p.sku,
          name: p.name,
          unitsSold,
          itemSales,
          orderDiscounts: allocDiscounts,
          netItemSales,
          recordedCost: recCost,
          grossProfit: gp,
          margin: netItemSales > 0 ? (gp / netItemSales) * 100 : null,
          onHand: p.onHand,
          available: p.available
        };
      });

      res.json({
        year,
        summary: {
          itemsBeforeDiscounts,
          orderDiscounts,
          productRefunds,
          netProductRevenue,
          deliveryCharged,
          deliveryRefunded,
          totalRevenue,
          recordedCogs,
          costRestoredOnReturns,
          netCogs,
          grossProfit,
          opExpensesBreakdown,
          totalOpExpenses,
          operatingProfit,
          operatingMargin,
          deliveredCount: delivered.length,
          pendingMarginBeforeExpenses
        },
        months,
        productProfitability
      });
    } catch (err) {
      console.error('GET /api/pnl error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/orders/invoice/:orderId', authMiddleware, (req, res) => {
    const invoiceHtmlPath = path.join(publicDir, 'invoice.html');
    if (fs.existsSync(invoiceHtmlPath)) {
      return res.sendFile(invoiceHtmlPath);
    }
    res.status(404).send('invoice.html not found in public directory.');
  });

  router.get('/api/orders/:orderId', authMiddleware, (req, res) => {
    try {
      const { products, versions, botCatalog } = loadCatalogAndVersions();
      const allOrders = loadAllRawOrders();
      const found = allOrders.find(o => o.orderId === req.params.orderId || o.legacyOrderId === req.params.orderId);
      if (!found) return res.status(404).json({ error: 'Order not found' });
      res.json({
        settings: getSettings(),
        order: recalculateOrder(found, products, versions, botCatalog)
      });
    } catch (err) {
      console.error('GET /api/orders/:orderId error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createOperationsRouter };