'use strict';
const view = document.querySelector('#view');
const statusLine = document.querySelector('#status');
const dispatchPage = location.pathname.replace(/\/$/, '') === '/dispatch';
const currentPath = dispatchPage ? '/dispatch' : '/';
document.querySelector('nav a[href="' + currentPath + '"]').setAttribute('aria-current', 'page');
document.title = (dispatchPage ? 'Dispatch queue' : 'Inventory overview') + ' · GearZone LK';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = value => 'LKR ' + Number(value || 0).toLocaleString('en-LK', {minimumFractionDigits:2, maximumFractionDigits:2});
const detailUrl = id => '/dispatch?order=' + encodeURIComponent(id);
const empty = text => '<p>' + escapeHtml(text) + '</p>';
let pending = [];
let stock = [];
let inTransit = 0;
let query = '';

function overview() {
  const alerts = stock.filter(p => p.review === 'Reorder').sort((a,b) => a.available - b.available);
  const metrics = [[pending.length,'Awaiting dispatch'],[inTransit,'In transit'],[alerts.length,'Products to reorder']];
  const orders = pending.slice(0,5).map(o => `<a class="row" href="${detailUrl(o.orderId)}"><span><b>${escapeHtml(o.orderId)}</b><small>${escapeHtml(o.customer)}</small></span><span>${escapeHtml(o.date)} →</span></a>`).join('');
  const inventory = alerts.slice(0,5).map(p => `<div class="row"><span>${escapeHtml(p.short_name || p.name || p.sku)}<small>${escapeHtml(p.sku)}</small></span><b>${escapeHtml(p.available)} available</b></div>`).join('');
  view.innerHTML = `<section class="hero"><div class="hero-copy"><div class="eyebrow">GearZone LK / Inventory</div><h1>Operations overview</h1><p>${pending.length ? pending.length + (pending.length === 1 ? ' order is' : ' orders are') + ' ready for dispatch.' : 'The dispatch queue is clear.'}</p><a class="cta" href="/dispatch">Open dispatch queue →</a></div><div class="cube" aria-hidden="true"></div></section>
  <div class="shortcuts"><a href="/operations#new-order">Create order</a><a href="/operations#orders">Orders and invoices</a><a href="/operations#stock">Stock movements</a><a href="/operations#pnl">Profit and loss</a></div><div class="stats">${metrics.map(([n,label]) => `<div class="stat"><strong>${n}</strong><span>${label}</span></div>`).join('')}</div>
  <div class="columns"><section class="panel"><div class="head"><h2>Next to dispatch</h2><a class="link" href="/dispatch">View queue →</a></div>${orders || empty('No reserved orders.')}</section><section class="panel"><div class="head"><h2>Stock alerts</h2><a class="link" href="/operations#products">View inventory →</a></div>${inventory || empty('All products are above their reorder level.')}</section></div>`;
}

function orderDetails(o) {
  const field = (label,value) => `<div><dt>${label}</dt><dd>${escapeHtml(value || 'Not recorded')}</dd></div>`;
  const items = (o.items || []).map(i => `<div class="row"><span>${escapeHtml(i.description || i.productName || i.sku)}<small>${escapeHtml(i.sku)}</small></span><b>× ${escapeHtml(i.qty)}</b></div>`).join('');
  return `<div class="eyebrow">Reserved · ${escapeHtml(o.date)}</div><h2>${escapeHtml(o.orderId)}</h2><dl>${field('Recipient',o.customer)}${field('Phone',o.phone)}${field('Delivery address',o.address)}${field('Order notes',o.notes)}</dl><h2>Packing list</h2>${items || empty('No items recorded.')}<dl>${field('Order total',money(o.total))}${field('Balance due',money(o.balance))}</dl><div class="actions"><a class="link" href="/orders/invoice/${encodeURIComponent(o.orderId)}">Open invoice ↗</a><a class="link" href="/orders/label/${encodeURIComponent(o.orderId)}?from=dispatch">Print delivery label</a><button id="send">Mark dispatched</button></div>`;
}

function showQueue() {
  const list = document.querySelector('#list');
  const detail = document.querySelector('#detail');
  const matches = pending.filter(o => [o.orderId,o.customer,o.phone].some(v => String(v || '').toLowerCase().includes(query.toLowerCase())));
  const requested = new URLSearchParams(location.search).get('order');
  const selected = requested ? matches.find(o => o.orderId === requested) : matches[0];
  list.innerHTML = matches.map(o => `<a class="queue" ${o === selected ? 'aria-current="true"' : ''} href="${detailUrl(o.orderId)}"><b>${escapeHtml(o.orderId)}</b><small>${escapeHtml(o.customer)} · ${escapeHtml(o.date)}</small></a>`).join('') || empty(query ? 'No matching orders.' : 'Queue clear.');
  detail.innerHTML = selected ? orderDetails(selected) : empty(requested ? 'This order is outside the current queue. Select an order from the list.' : 'Reserved orders appear here for packing and dispatch.');
  if (selected) document.querySelector('#send').onclick = async event => {
    if (!confirm('Mark ' + selected.orderId + ' as dispatched?')) return;
    event.currentTarget.disabled = true;
    try {
      const response = await fetch('/api/orders/' + encodeURIComponent(selected.orderId), {method:'PUT',headers:{'Content-Type':'application/json','If-Match':'"Reserved"'},body:JSON.stringify({stage:'Dispatched'})});
      if (!response.ok && response.status !== 412) throw new Error();
      history.replaceState(null,'','/dispatch');
      await load(response.ok ? selected.orderId + ' marked dispatched.' : 'Order stage changed. Queue refreshed.');
    } catch { statusLine.textContent = 'Could not confirm dispatch. Refresh to check the current stage.'; }
  };
}

async function load(message = '') {
  try {
    const response = await fetch('/api/operations/state',{cache:'no-store'});
    if (!response.ok) throw new Error();
    const data = await response.json();
    pending = data.orders.filter(o => o.stage === 'Reserved').sort((a,b) => String(a.date).localeCompare(String(b.date)) || String(a.orderId).localeCompare(String(b.orderId)));
    inTransit = data.orders.filter(o => o.stage === 'Dispatched').length;
    stock = data.inventory;
    statusLine.textContent = message;
    statusLine.className = message ? 'notice' : '';
    if (!dispatchPage) return overview();
    view.innerHTML = `<span class="eyebrow">GearZone LK / Fulfilment</span><h1>Dispatch queue</h1><p>${pending.length} reserved · Oldest orders first</p><div class="layout"><section class="panel"><label for="filter">Find an order</label><input id="filter" type="search" placeholder="Order ID, customer or phone"><div id="list"></div></section><section class="panel" id="detail" aria-label="Order details"></section></div>`;
    const filter = document.querySelector('#filter');
    filter.value = query;
    filter.oninput = () => { query = filter.value.trim(); history.replaceState(null,'','/dispatch'); showQueue(); };
    showQueue();
  } catch { view.replaceChildren(); statusLine.textContent = 'Could not load inventory. '; const retry=document.createElement('button'); retry.textContent='Retry'; retry.onclick=()=>load(); statusLine.append(retry); }
}
load();
