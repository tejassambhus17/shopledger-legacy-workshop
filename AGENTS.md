# Repository Guidelines

## Stack

Node.js with CommonJS, Express 4, and `body-parser`. The browser UI uses plain HTML, CSS, and JavaScript. The app stores its data in a JSON file.

## Module Map

- `server.js` serves `public/`, mounts the `/api` routers, and handles printable invoices.
- `routes/` contains the product, order, customer, and report handlers.
- `lib/` contains order and inventory logic, pricing, coupons, GST, the khata ledger, invoices, reports, date helpers, and storage.
- `config.js` holds shop settings and business rules. `lib/store.js` reads and writes `data/db.json`.

## Commands

- `npm install` installs the declared dependencies.
- `npm start` runs `node server.js` on port `3000` by default. Set `PORT` to override it. The browser assets require no build step.
- `node --check routes/orders.js` checks syntax without starting the server.
- `npm test` runs the `node:test` suite in `test/`.
- For admin export, set `SHOPLEDGER_ADMIN_KEY` before starting the server and pass the key in the `Authorization: Bearer <key>` header.

## Rules

- Write characterization tests that capture existing behaviour before changing it.
- Change only the module the ticket is about.
- Tests must never read or write `data/db.json`. Use in-memory or temporary fixtures.
- Add no dependencies.
