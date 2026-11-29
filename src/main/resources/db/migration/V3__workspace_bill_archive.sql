CREATE TABLE workspace_bills (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    business_id bigint NOT NULL REFERENCES businesses(id),
    client_id uuid NOT NULL,
    series varchar(3) NOT NULL CHECK (series IN ('INV', 'PUR', 'SR', 'PR', 'QUO', 'PO')),
    number varchar(32) GENERATED ALWAYS AS (
        'VM-' || series || '-' || lpad(id::text, greatest(5, length(id::text)), '0')
    ) STORED,
    snapshot jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (business_id, number),
    UNIQUE (business_id, client_id)
);
