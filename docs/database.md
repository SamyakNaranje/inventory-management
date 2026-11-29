# Phase 4 database foundation
V1 creates categories, products and price history. V2 adds business ownership, users/memberships, warehouses, parties, stock balances/movements, documents/items, payments, accounts/journals and audit events. Documents distinguish sales, purchases, returns, quotations and orders. Composite foreign keys prevent cross-business references in core transactional tables. Existing catalog is assigned to a default business; no default credentials are created.

Application services must enforce balanced journals, immutable posted invoices, tax arithmetic, stock movement/balance atomicity, return limits and authorization. These are not guaranteed by schema alone. Batch/serial tracking, unit conversions, expense workflows, GST component breakdown, outbox and printer settings require later migrations. No database migration execution has been verified yet.

```mermaid
erDiagram
 BUSINESSES ||--o{ PRODUCTS : owns
 BUSINESSES ||--o{ MEMBERSHIPS : grants
 APP_USERS ||--o{ MEMBERSHIPS : joins
 PRODUCTS ||--o{ STOCK_BALANCES : tracks
 WAREHOUSES ||--o{ STOCK_BALANCES : stores
 STOCK_BALANCES ||--o{ STOCK_MOVEMENTS : records
 PARTIES ||--o{ DOCUMENTS : relates
 DOCUMENTS ||--o{ DOCUMENT_ITEMS : contains
 DOCUMENTS ||--o{ PAYMENTS : receives
 JOURNALS ||--o{ JOURNAL_LINES : contains
 ACCOUNTS ||--o{ JOURNAL_LINES : posts
```
