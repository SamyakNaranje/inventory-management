# Phase 2 — System architecture

## Architecture decision
Use a modular monolith, Java 21 and Spring Boot MVC, with PostgreSQL as the authoritative store. Avoid microservices until independent scaling is justified.

```mermaid
flowchart TD
 A[Desktop browser / Mobile PWA] --> B[MVC and REST controllers]
 B --> C[Authentication and authorization]
 C --> D[Application services]
 D --> E[Repositories]
 E --> F[(PostgreSQL)]
 D --> G[Invoice and label rendering]
 G --> H[Local print adapter]
```

## Module boundaries
Catalog owns products and prices; inventory owns stock movements and balances; purchasing owns supplier receipts; sales owns invoice snapshots; payments owns payment records; accounting owns ledger postings; identity owns roles and business membership; reporting reads authorized projections; printing consumes committed document snapshots. Modules communicate through service interfaces, not direct cross-module table writes.

## Transaction boundaries
Checkout orchestrates invoice, stock deduction, payment record and ledger postings in one database transaction. Lock stock rows in deterministic product/location order, validate availability, and enforce unique business-scoped idempotency keys. External payment confirmation and printing occur outside the transaction. Returns reference original invoice lines and lock returnable quantities. Use an outbox for durable asynchronous notifications and sync events.

## API contract
New REST endpoints use /api/v1; existing /api/status remains compatible. JSON errors use RFC 9457 Problem Details with stable code and optional fieldErrors. HTTP 400 validation, 401 authentication, 403 authorization, 404 missing resource, 409 conflict, 500 unexpected failure. Never expose stack traces or SQL. Success payloads are resource-specific. Pagination and sort fields must be bounded and allowlisted.

## Security and tenancy
Default local binding until security is implemented. Future session authentication with BCrypt, CSRF, secure cookies over HTTPS, server-side role and business membership checks. Every business-owned query must scope by business ID. Existing catalog migration is single-business only; add business ownership migration before exposing catalog APIs. Do not trust client prices, totals or role claims.

## Offline and hardware
Local server with LAN clients is the first offline milestone. Disconnected devices require durable local queue, unique operation IDs, conflict handling and explicit pending status. Printer adapters are device-specific; never assume receipt printer supports labels.

## Implementation status
MVC foundation and catalog migration exist. This phase adds shared API error handling and a versioned status endpoint. Authentication, tenant scoping, transactional checkout, sync and printing are architectural contracts, not implemented features.
