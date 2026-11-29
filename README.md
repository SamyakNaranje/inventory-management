# Inventory Management — Smart Billing POS

**Status: MVC scaffold, catalog migration and responsive UI preview added; build verification pending.**

## Reference baseline
myBillBook official inventory documentation: https://mybillbook.in/s/features/inventory/ — plan alternate units, batch/expiry, serial tracking, low-stock thresholds, valuation and configurable multi-item barcode printing. These are not implemented yet.

## Phase 1 requirements

### Phase 5 — Responsive workspace
Desktop sidebar, mobile scrollable bottom navigation, overview cards, quick actions and nine module previews implemented. No fabricated metrics; search is disabled until connected and create actions explicitly report unavailable. Actual CRUD, authentication and final browser testing remain pending. PostgreSQL deployment deferred until coding is complete; existing migrations retained.

## Phase 3–5 verification gates
CI now includes schema migration and negative-stock constraint tests, packaged application startup, health/status smoke checks and Playwright desktop/mobile navigation tests. CI uses disposable PostgreSQL; production database setup remains deferred. Functional module forms and real data remain later-phase work. Do not mark phases verified until CI succeeds.

## Phase 6 — Authentication
Spring Security form login, database-backed user lookup with parameterized SQL, BCrypt encoder, session fixation protection, CSRF and POST logout added. No default accounts. Provisioning, password reset, tenant-specific authorization and authenticated browser tests remain pending. Existing role lookup is not a tenant authorization mechanism; do not use it for business data access. Build verification pending.

## Phase 7 — Business-scoped authorization
BusinessAccess checks active user membership and role for each requested business using parameterized SQL. Permission and admin-check endpoints added. Future catalog, billing and report services must invoke this guard and scope all queries; these modules are not yet implemented. Global login roles alone do not authorize tenant operations. Mock authorization test added; execution pending.

## Scope
Retail inventory and POS for desktop and mobile, inspired by myBillBook workflows, with original branding. Admin and cashier roles; Java Spring Boot MVC and PostgreSQL. Local LAN operation without internet; remote access and disconnected-device synchronization are separate capabilities.

### Functional requirements and acceptance criteria
| ID | Requirement | Acceptance criterion |
|---|---|---|
| FR01 | Authentication | Admin and cashier sign in; unauthorized operations denied server-side |
| FR02 | Catalog and pricing | Admin creates SKU, barcode, category, cost, MRP, selling price, tax and unit; invalid prices rejected; price changes audited |
| FR03 | Barcode labels | Generate unique internal Code 128; accept existing valid manufacturer codes; preview and print selected quantities with name, MRP and selling price |
| FR04 | Inventory | Purchases add stock; sales deduct stock atomically; adjustments and returns audited; low-stock and expiry alerts |
| FR05 | POS | Scan or search, change quantity, hold cart, calculate discount and tax, checkout idempotently |
| FR06 | Invoice | Unit MRP, selling price, quantity, discounts, tax, total and savings; historical prices preserved; purchase cost hidden |
| FR07 | Payments | Cash, UPI, card, credit and split payments recorded; manual UPI not represented as verified |
| FR08 | Parties | Customer and supplier balances, history and ledger |
| FR09 | Accounting | Expenses, cashbook, sales and purchase reports, documented cost method and reconciliation |
| FR10 | Printing | Receipt and label profiles, preview, test print, reprint without duplicate sale |
| FR11 | Cross-platform | Responsive desktop and mobile UI, camera scanning where supported; native printing subject to device verification |
| FR12 | Offline | Local LAN billing without internet; disconnected-device outbox, idempotent sync and explicit conflict handling |
| FR13 | Backup | Restricted backup and tested restore |
| FR14 | Data exchange | Validated CSV/Excel imports and exports |
| FR15 | Security | Password hashing, role checks, CSRF, parameterized queries, audit logs, meaningful errors |
| FR16 | Business settings | Shop name, logo, invoice numbering, tax settings and printer configuration |
| FR17 | Advanced inventory | Alternate units, batches, serial tracking and warehouses; validate conversions and location-specific stock |
| FR18 | Sales documents | Quotations, purchase orders, sales/purchase returns and PDF invoices |

### Core business rules
Use BigDecimal and explicit rounding. Enforce applicable MRP limits; distinguish tax-inclusive and exclusive prices. Snapshot invoice values. Prevent duplicate checkout and negative stock in connected mode. Do not expose purchase price or profit to cashier. Returns reference original sales. Print failures never roll back committed sales or create duplicate invoices. No secrets in source control.

### UI
Desktop sidebar, mobile navigation, accessible forms, keyboard-friendly POS, meaningful loading/empty/error states. No copied proprietary assets.

### Hardware verification gate
Exact scanner and printer model, operating systems, USB HID/Bluetooth/Wi-Fi support, printer protocol, 80mm receipt width, adhesive label media and label gap sensing remain unconfirmed. Receipt printers may not support adhesive labels. Test actual devices before claiming compatibility.

### Open decisions
Business GST registration and invoice rules; number of shops/counters; target mobile OS; printer model and media; remote hosting and offline conflict policy. Defaults are provisional. No paid gateway or hosting assumed.

### Phase exit
Requirements baseline documented; stakeholder confirmation of open decisions and actual hardware compatibility remain pending. Implementation and acceptance tests belong to later phases.

## Scope
Retail POS for desktop and mobile: admin/cashier, products, pricing, barcode labels, stock, purchases, sales, GST/non-GST invoices, payments, returns, accounting and reports.

## Architecture
Detailed Phase 2 design: [System architecture](docs/architecture.md). Versioned API convention: `/api/v1`; validation and malformed JSON errors use Problem Details. Transaction, tenancy and offline contracts are documented but not yet implemented.

Java 21, Spring Boot MVC, Thymeleaf/Bootstrap responsive PWA, REST APIs, Spring Security, PostgreSQL, Flyway, Maven, ZXing, Java Print Service, Docker. Mobile packaging via Capacitor and local print bridge subject to device testing.
View → Controller → Service → Repository → PostgreSQL. DTO validation at boundaries; transactions in services. Local server supports LAN billing without internet; disconnected mobile billing requires a durable outbox and reconciliation.

## Roles
Admin manages products, prices, inventory, users, reports and settings. Cashier scans products, creates bills, records payments and prints receipts; no purchase cost or profit access. Enforce permissions server-side.

## Database foundation (Phase 4)
[V1 and V2 schema design](docs/database.md) includes business-scoped catalog and core transaction tables. Migration verification pending; advanced inventory and service-level invariants remain pending. No new public CRUD APIs in this phase.

## Data model (planned)
users, roles, products, categories, barcodes, price_history, batches, stock_movements, suppliers, purchases, purchase_items, customers, invoices, invoice_items, payments, returns, expenses, ledger_entries, audit_logs, printer_settings. Use foreign keys, unique barcode constraints, shop-scoped access and decimal money values.

## Business flows
- Authentication: login → session → role checks → logout; password reset via expiring single-use token.
- Product: admin enters SKU, name, category, cost, MRP, selling price, HSN and tax → validate → save → audit price changes.
- Barcode: assign existing barcode or generate Code 128 → preview label with product name, MRP and selling price → select size and quantity → print. EAN-13 requires valid assigned identifiers. Price changes do not change barcode.
- Purchase: supplier invoice → validate items → record purchase and stock additions atomically.
- Billing: scan/search → fetch current price → cart → validate quantity, discounts and tax → record invoice, payment and stock movements atomically → print/PDF. Retry with idempotency key; print failure must not create another sale.
- Invoice: show quantity, unit MRP, unit selling price, discount, total, tax breakup and savings. Never show cost. Snapshot prices and taxes; use BigDecimal and explicit rounding. Selling price must not exceed applicable MRP.
- Payments: cash, card, UPI, credit and split payment; record status and reference. Manual UPI entry is not automatic verification.
- Returns: reference original invoice → validate remaining returnable quantity → credit/refund and stock movement if sellable → audit.
- Accounting: post sales, purchases, payments and expenses to balanced ledger; reconcile cash and report profit using documented cost method.
- Offline: cache authorized catalog, queue transactions with unique IDs, sync on reconnect; reconcile stock conflicts explicitly. Do not promise globally consistent stock while disconnected.
- Hardware: HID scanner input; mobile camera scanning; receipt and label printer profiles, test print, reprint and failure handling. Verify exact models, protocols and media support before claiming compatibility.
- Backup: encrypted backup, restricted access, restore test.
- Security: BCrypt, CSRF for cookie sessions, parameterized JPA queries, input validation, rate limits, secure cookies, audit logs, no secrets in repository. Use meaningful errors without exposing account existence or sensitive data.

## Planned layout
src/main/java/.../{controller,service,repository,model,dto,security,config,exception,printer,barcode}
src/main/resources/{templates,static,db/migration}
src/test; pom.xml; Dockerfile; compose.yaml; .github/workflows.

## Phase 3 — Build and runtime foundation
Java 21, Maven, Actuator health, non-root multi-stage Docker image and CI artifacts added. Build verification remains pending. Set a strong local DB_PASSWORD in your shell, then run `docker compose up --build -d` for both services. Alternatively run `docker compose up -d db` and `mvn verify` followed by `mvn spring-boot:run`. Local endpoints bind to loopback; do not expose before security implementation. CI runs tests before building the container; the Docker packaging step itself skips tests.

## Database setup (verification pending)
Set DB_PASSWORD in your shell, run `docker compose up -d db`, then `mvn verify` and `mvn spring-boot:run`. Flyway creates the catalog schema. Do not expose the application publicly before authentication is implemented.

## Setup and testing (planned)
Java 21, Maven, PostgreSQL. Configure database credentials through environment variables. After scaffold exists: `mvn verify`, `mvn spring-boot:run`. Docker Compose and CI instructions will be verified when implemented. Test role boundaries, concurrent stock deductions, price snapshots, tax rounding, duplicate checkout, returns, offline retries and physical printing.

## Roadmap
- [x] Phase 1: Requirements
- [x] Phase 2: Architecture
- [ ] Phase 3: Spring MVC setup
- [ ] Phase 4: Database
- [ ] Phase 5: Responsive UI
- [ ] Phase 6: Authentication
- [ ] Phase 7: Permissions
- [ ] Phase 8: Dashboard
- [ ] Phase 9: Products
- [ ] Phase 10: Pricing
- [ ] Phase 11: Barcode generation
- [ ] Phase 12: Label printing
- [ ] Phase 13: External scanner
- [ ] Phase 14: Camera scanner
- [ ] Phase 15: Inventory
- [ ] Phase 16: Suppliers
- [ ] Phase 17: Purchases
- [ ] Phase 18: Customers
- [ ] Phase 19: POS
- [ ] Phase 20: GST
- [ ] Phase 21: Payments
- [ ] Phase 22: Receipt printing
- [ ] Phase 23: PDF
- [ ] Phase 24: Returns
- [ ] Phase 25: Expenses
- [ ] Phase 26: Ledger
- [ ] Phase 27: Reports
- [ ] Phase 28: Search
- [ ] Phase 29: Import/export
- [ ] Phase 30: Alerts
- [ ] Phase 31: Offline storage
- [ ] Phase 32: Sync
- [ ] Phase 33: Backup
- [ ] Phase 34: Mobile packaging
- [ ] Phase 35: Desktop packaging
- [ ] Phase 36: Security
- [ ] Phase 37: Integration tests
- [ ] Phase 38: UI and hardware tests
- [ ] Phase 39: CI/CD
- [ ] Phase 40: Deployment

## Implemented scaffold endpoint

`curl http://localhost:8080/api/v1/status` (legacy `/api/status` also supported) (requires running application; verification pending).

Health check: `curl http://localhost:8080/actuator/health` (database connectivity included; verification pending).

Actual form-login cURL (requires provisioned account): obtain CSRF token and cookie from `GET /login`, then POST URL-encoded `username`, `password`, `_csrf` to `/login` with the same cookie. POST `/logout` with a fresh CSRF token. Proposed JSON auth endpoints below are not implemented.

Implemented access endpoints (authenticated session required):
```bash
curl -b cookies.txt http://localhost:8080/api/v1/businesses/1/access
curl -b cookies.txt http://localhost:8080/api/v1/businesses/1/access/admin
```
The second endpoint requires ADMIN membership for that business. Unauthenticated API requests receive 401; denied membership receives 403.

## Important API endpoints and cURL examples (proposed contracts, not working yet)
Examples assume local server and authenticated cookie session. CSRF token must be obtained from the planned session endpoint and supplied for writes. Update examples to match actual implementation and test them in each phase.

```bash
BASE=http://localhost:8080
# Login (planned JSON session endpoint; bootstrap CSRF first)
curl -c cookies.txt "$BASE/api/auth/csrf"
# Set CSRF to the token returned above
curl -b cookies.txt -c cookies.txt -H "X-CSRF-TOKEN: $CSRF" -H 'Content-Type: application/json' -d '{"username":"admin","password":"YOUR_PASSWORD"}' "$BASE/api/auth/login"
# Refresh CSRF after login
curl -b cookies.txt -c cookies.txt "$BASE/api/auth/csrf"
curl -b cookies.txt "$BASE/api/products"
curl -b cookies.txt -H "X-CSRF-TOKEN: $CSRF" -H 'Content-Type: application/json' -d '{"name":"Face Wash","sku":"FW100","mrp":199,"sellingPrice":149,"purchasePrice":100}' "$BASE/api/products"
curl -b cookies.txt "$BASE/api/products/barcode/100000001245"
curl -b cookies.txt -H "X-CSRF-TOKEN: $CSRF" -H 'Content-Type: application/json' -d '{"productId":1,"quantity":10}' "$BASE/api/barcodes/labels"
curl -b cookies.txt "$BASE/api/inventory"
curl -b cookies.txt -H "X-CSRF-TOKEN: $CSRF" -H 'Idempotency-Key: example-unique-checkout-id' -H 'Content-Type: application/json' -d '{"items":[{"productId":1,"quantity":2}],"payments":[{"method":"CASH","amount":298}]}' "$BASE/api/invoices"
curl -b cookies.txt "$BASE/api/invoices/1/pdf" -o invoice.pdf
curl -b cookies.txt "$BASE/api/reports/sales"
```

## Phase 8 dashboard
Authenticated business selector and scoped dashboard API. Sales totals use posted gross sales, not net returns; stock value uses current purchase price, not historical costing. Reporting timezone is Asia/Kolkata. Cashiers receive sales total only. Admin receives purchases, stock value, low stock, daily sales and recent sales. Profit, receivables, supplier outstanding, expiry and chart visualization remain pending. Build and integration verification pending.

```bash
curl -b cookies.txt http://localhost:8080/api/v1/dashboard/businesses
curl -b cookies.txt http://localhost:8080/api/v1/businesses/1/dashboard
```

## Phase 9 — Catalog API
Admin-only category creation/rename and product creation/update/deactivation. Members can search active products by name, SKU or barcode with category filter and pagination; cashier responses omit purchase price. Price snapshots recorded transactionally. Product images, catalog forms, inactive product listing and execution tests remain pending.

```bash
curl -b cookies.txt 'http://localhost:8080/api/v1/businesses/1/products?q=soap&page=0&size=25'
curl -b cookies.txt http://localhost:8080/api/v1/businesses/1/categories
curl -b cookies.txt -H 'X-CSRF-TOKEN: TOKEN' -H 'Content-Type: application/json' -d '{"name":"Grocery"}' http://localhost:8080/api/v1/businesses/1/categories
```
Mutating endpoints require a valid session and CSRF token. Product JSON fields: categoryId, sku, barcode, name, unit, mrp, sellingPrice, purchasePrice, hsn, taxRate, reorderLevel. PUT and DELETE /products/{id} update and deactivate respectively.

## VM Enterprises local billing workspace

Run this workspace without database configuration:

```sh
python3 -m http.server 8000 --bind 127.0.0.1 --directory src/main/resources/static/vm
```

Open http://127.0.0.1:8000. An authenticated Spring Boot user can open the local workspace from the existing home screen via the Spring MVC route `/vm/workspace`. Both entry points share the same interface. The standalone workspace stores all data in the current browser and origin through `store.js`. The Spring workspace also archives newly issued bills in PostgreSQL. Use one active tab for billing. Clearing browser storage removes local records and leaves the Spring archive available by bill number.

Add an item and its manufacturer barcode in **Items**, or leave the barcode blank to generate one. In **Sales**, focus the scan field and configure the USB or wireless HID scanner to append Enter. **Billbook** can reprint a saved document without changing stock. In **Settings**, choose A4 or 80 mm receipts and match the paper size in the system print dialog. In **Items**, choose the copy count and print Code 128 labels. Settings supports 50 × 30 mm and 58 × 40 mm media. Print at actual size and test alignment and scan readability on the intended hardware.


Use **Stock** to record manual additions or deductions with a reason and before/after quantities. In **Billbook**, open a quotation as a sales invoice or a purchase order as a purchase bill, then review and save the new document. Stock changes at checkout. **Reports** includes a date-filtered Cashbook based on recorded cash payments, the cash share of split payments, and expenses marked as cash.

Spring MVC checkout calculates invoice totals and GST in Java when saving to the archive. Standalone checkout calculates them locally. Inventory, stock and party records used by this workspace still use browser storage.


In **Items**, download the CSV template and replace its example row with your products. Keep barcode columns as text to preserve leading zeros, and save as CSV. Prices and costs are in rupees before GST. Leave the barcode blank to generate one. Preview validates the whole file, and **Add items** appends the validated rows without updating existing items. A duplicate barcode or invalid row rejects the whole import.

In **Settings**, download a JSON backup of the current browser workspace. To restore it on this or another browser, preview the file and confirm replacement. Restoring replaces the saved workspace and clears unsaved carts. Download the current workspace first if you need to keep it.

Run the data-transfer tests with `node ui-tests/data-transfer-check.cjs`.

### Warehouse stock, batches and tax

- In **Stock**, add warehouses and transfer quantities between them. Existing opening stock stays in Main warehouse. A sale uses the selected warehouse, and a return uses the original bill's warehouse. Stock and pricing use base units. To add a pack on a bill, configure the alternate unit and quantity per pack in **Items** and choose **Alternate unit** when adding the item.
- After receiving goods, assign existing unassigned stock to a batch and set the expiry date in **Stock**. Sales consume eligible batches in expiry order, then unassigned stock. Transfers carry batch quantities between warehouses. Purchase returns use unassigned stock from the original warehouse. **Reports** lists expired batches and batches due within 30 days.
- Choose the GST treatment on each bill. Auto uses the state prefixes of both GSTINs when present. Review that selection against the actual place of supply and override it when necessary. Older documents and incomplete GSTIN pairs appear as unclassified. Returns inherit the original treatment. The GST register shows purchases and sales separately with signed return entries. Spring MVC checkout also calculates and checks the split in Java.
- In **Payments**, optionally apply a payment to a specific outstanding invoice or purchase bill. Reports shows document balances and separate party balances. Unallocated payments affect the party balance. Linked returns and payments adjust the corresponding document balance.

- To track individual units, register serial numbers against unassigned stock in **Stock**. Include the actual serials when transferring or selling tracked units. A sales return uses serials from its original invoice. A serial cannot be in two warehouses or on two active sales at once. Batch and serial assignments draw from the same unassigned stock.

### Updating the workspace

Open **Settings → Update** in the standalone workspace on localhost or HTTPS. The app checks the configured GitHub branch for a successful `Java CI` push build with a compatible browser-update manifest. After confirmation, it downloads the workspace files from that exact commit, switches to the complete bundle, and reloads. Save or hold open carts and close other workspace tabs before updating. Saved browser data remains on the same origin.

On the Spring MVC route, **Update** checks for the repository's published GitHub releases. Server administrators install a Java release using their deployment process. The browser updater installs only the standalone workspace.

### Find a saved bill by number

Every printed bill includes its assigned number. In **Billbook**, enter the complete number under **Bill number** and select **Find bill** to view or reprint it. Numbers are matched without regard to case.

In the authenticated Spring workspace, select your billing business. New checkouts save an immutable bill snapshot in PostgreSQL through the V3 Flyway migration. PostgreSQL assigns a unique number such as `VM-INV-00001`. Retries of the same checkout reuse the saved number, and only members of its business can open that archived bill. The archive can be searched from another browser after sign-in.

The standalone workspace assigns local numbers such as `INV-00001` and supports lookup in the same browser. Earlier local bills remain available in that browser or its imported backup. The archive concerns bill snapshots, while inventory, party and stock persistence for the workspace still use local data.

### Connected devices

In **Settings → Connected Devices**, use **Test print** to choose a printer in the browser print dialog and send a sample receipt without issuing a bill. When the Spring app runs on the same computer, the section refreshes its OS printer queues while open and lists Linux barcode scanners identifiable by their input-device names. A listed printer queue indicates an installed OS printer rather than a verified physical connection.

For USB or Bluetooth scanners in keyboard (HID) mode, configure the scanner to append Enter. **Test scan** displays the latest input without creating a bill. This also works in the standalone workspace and when the Spring server is remote. The browser print dialog shows client-side printers when using a remote server.

Upload a PNG, JPEG or WebP in **Settings → Bill logo** to print it at the top of A4 and 80 mm bills, including reprints. The logo is saved in this browser and included in its workspace backup. Use **Remove logo** to restore the text heading.
