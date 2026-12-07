'use strict';
const shell = document.getElementById('workspace-shell');
shell.innerHTML = `<header class="app-bar"><div class="app-inner"><a href="/" class="app-brand"><img src="/logo.png" alt="GearZone LK"><span>Inventory workspace</span></a><nav class="app-nav" aria-label="Workspace"><a href="/">Overview</a><a href="/operations">Operations</a><a href="/dispatch">Dispatch</a></nav></div></header>`;
const area = location.pathname.startsWith('/operations') ? '/operations' : location.pathname.startsWith('/dispatch') ? '/dispatch' : '/';
shell.querySelector('nav a[href="' + area + '"]').setAttribute('aria-current','page');
