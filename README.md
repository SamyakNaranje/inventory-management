# Inventory Management — Smart Billing POS

**Status: MVC scaffold, catalog migration and responsive UI preview added; build verification pending.**

## Reference baseline
myBillBook official inventory documentation: https://mybillbook.in/s/features/inventory/ — plan alternate units, batch/expiry, serial tracking, low-stock thresholds, valuation and configurable multi-item barcode printing. These are not implemented yet.

## Scope
Retail POS for desktop and mobile: admin/cashier, products, pricing, barcode labels, stock, purchases, sales, GST/non-GST invoices, payments, returns, accounting and reports.

## Architecture
Java 21, Spring Boot MVC, Thymeleaf/Bootstrap responsive PWA, REST APIs, Spring Security, PostgreSQL, Flyway, Maven, ZXing, Java Print Service, Docker. Mobile packaging via Capacitor and local print bridge subject to device testing.
View → Controller → Service → Repository → PostgreSQL. DTO validation at boundaries; transactions in services. Local server supports LAN billing without internet; disconnected mobile billing requires a durable outbox and reconciliation.

## Roles
Admin manages products, prices, inventory, users, reports and settings. Cashier scans products, creates bills, records payments and prints receipts; no purchase cost or profit access. Enforce permissions server-side.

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

`curl http://localhost:8080/api/status` (requires running application; verification pending).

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
