# GearZone LK Inventory Management

1. Install Node.js 20–24 and open a terminal in the extracted project folder.
2. Copy `.env.example` to `.env` and set `ADMIN_PASSWORD` to a password of your choice.
3. Run `node server.js`. This archive includes the required Node.js packages.
4. Open http://localhost:3001/operations and sign in with `ADMIN_USER` and `ADMIN_PASSWORD`.

Use the dashboard for products and price versions, stock movements, multi-item orders, expenses, profit and loss, and printable invoices. The local products.json and orders.json retain the original catalog and WhatsApp order history used by the operations engine. Back up both files and the data directory.

Each project starts with its own copy of the supplied records. Later edits and new orders stay local to this project. For deployment, use a single server instance with persistent writable storage for its JSON files.
