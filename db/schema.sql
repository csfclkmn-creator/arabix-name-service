-- Arabix Name Service: off-chain cache schema (PostgreSQL 15+).
-- The chain is the source of truth. Everything here can be rebuilt from registry logs.

BEGIN;

CREATE TABLE IF NOT EXISTS indexer_state (
    id              smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    chain_id        bigint      NOT NULL,
    last_block      bigint      NOT NULL,
    last_block_hash text        NOT NULL,
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS names (
    token_id        numeric(78, 0) PRIMARY KEY,
    label           text        NOT NULL,
    owner           text        NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
    resolver        text        CHECK (resolver ~ '^0x[0-9a-f]{40}$'),
    expiry          timestamptz NOT NULL,
    block_number    bigint      NOT NULL,
    block_hash      text        NOT NULL,
    tx_hash         text        NOT NULL,
    log_index       integer     NOT NULL,
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT names_label_unique UNIQUE (label)
);

CREATE INDEX IF NOT EXISTS names_owner_idx  ON names (owner);
CREATE INDEX IF NOT EXISTS names_expiry_idx ON names (expiry);

CREATE TABLE IF NOT EXISTS events (
    id           bigserial PRIMARY KEY,
    token_id     numeric(78, 0) NOT NULL,
    kind         text        NOT NULL CHECK (kind IN ('Registered', 'Renewed', 'Reclaimed', 'ResolverChanged', 'Transfer')),
    block_number bigint      NOT NULL,
    block_hash   text        NOT NULL,
    tx_hash      text        NOT NULL,
    log_index    integer     NOT NULL,
    payload      jsonb       NOT NULL,
    observed_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT events_log_unique UNIQUE (tx_hash, log_index)
);

CREATE INDEX IF NOT EXISTS events_token_idx ON events (token_id, block_number);

-- Marketplace-ready, unused in phase 1. Listings must never outlive the name.
CREATE TABLE IF NOT EXISTS listings (
    token_id   numeric(78, 0) PRIMARY KEY,
    seller     text        NOT NULL CHECK (seller ~ '^0x[0-9a-f]{40}$'),
    price      numeric(78, 0) NOT NULL CHECK (price >= 0),
    expires_at timestamptz NOT NULL,
    active     boolean     NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Policy table, populated before public registration opens.
CREATE TABLE IF NOT EXISTS reserved_labels (
    label      text PRIMARY KEY,
    reason     text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Resolution cache, mirrors the resolver contracts (phase 2).
CREATE TABLE IF NOT EXISTS resolver_addresses (
    token_id  numeric(78, 0) NOT NULL,
    coin_type bigint         NOT NULL DEFAULT 60,
    address   text           NOT NULL,
    PRIMARY KEY (token_id, coin_type)
);

CREATE TABLE IF NOT EXISTS resolver_contenthashes (
    token_id numeric(78, 0) PRIMARY KEY,
    codec    text NOT NULL,
    hash     text NOT NULL
);

CREATE TABLE IF NOT EXISTS resolver_text (
    token_id numeric(78, 0) NOT NULL,
    key      text           NOT NULL,
    value    text           NOT NULL,
    PRIMARY KEY (token_id, key)
);

COMMIT;
