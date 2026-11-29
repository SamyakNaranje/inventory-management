CREATE TABLE categories (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name varchar(120) NOT NULL UNIQUE);
CREATE TABLE products (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 category_id bigint REFERENCES categories(id),
 sku varchar(80) NOT NULL UNIQUE,
 barcode varchar(80) UNIQUE,
 name varchar(200) NOT NULL,
 unit varchar(30) NOT NULL DEFAULT 'PCS',
 mrp numeric(14,2) NOT NULL CHECK (mrp >= 0),
 selling_price numeric(14,2) NOT NULL CHECK (selling_price >= 0 AND selling_price <= mrp),
 purchase_price numeric(14,2) NOT NULL CHECK (purchase_price >= 0),
 hsn varchar(12),
 tax_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 100),
 reorder_level numeric(14,3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE price_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 product_id bigint NOT NULL REFERENCES products(id),
 mrp numeric(14,2) NOT NULL,
 selling_price numeric(14,2) NOT NULL,
 purchase_price numeric(14,2) NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now()
);
