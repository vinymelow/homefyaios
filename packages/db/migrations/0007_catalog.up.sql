-- M1 (T-101 a T-105): o catálogo espelhado da Shopify (IMPLEMENTATION.md §5.2) e o que o sincronizador precisa.
--
--  - `products`: as colunas da §5.2 + as de ESPELHO (lacuna G-13). Quem escreve o espelho é só o sincronizador
--    (`scheduler_rw`, por privilégio de coluna); custo, fornecedor, categoria e ESTÁGIO são do dono e do orquestrador.
--  - Nada é apagado (INV-006): produto que some da Shopify ganha `removed_at`.
--  - `shopify_snapshots`: imutável, a base de toda reversão (M3).
--  - `scheduled_runs`: cada execução agendada é reivindicada pela chave primária (como `event_dispatch`), então com
--    várias instâncias do scheduler ela acontece uma única vez.

CREATE TYPE product_stage AS ENUM (
  'SUBMITTED','INTAKE','INTELLIGENCE','RESEARCH','STRATEGY','COPY','PAGE_BUILD','AUDIT',
  'REWORK','BLOCKED','STAGED','PUBLISHED','CREATIVE_BRIEF','CREATIVES','CREATIVE_REVIEW',
  'AD_TEST_READY','TESTING','LEARN','SCALING','FATIGUE','PAUSED_STOCK','KILLED','ARCHIVED'
);

CREATE TABLE suppliers (
  id                  uuid PRIMARY KEY,
  name                text NOT NULL,
  url                 text,
  channel             text CHECK (channel IN ('cj','dsers','autods','direct')),
  lead_time_days_min  integer CHECK (lead_time_days_min IS NULL OR lead_time_days_min >= 0),
  lead_time_days_max  integer CHECK (lead_time_days_max IS NULL OR lead_time_days_max >= 0),
  notes               text,
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE products (
  id                   uuid PRIMARY KEY,
  shopify_gid          text UNIQUE,
  handle               text,
  title                text NOT NULL,
  stage                product_stage NOT NULL,
  category             text,
  market               text NOT NULL DEFAULT 'US',
  source_url           text,
  supplier_id          uuid REFERENCES suppliers(id),
  unit_cost_cents      bigint CHECK (unit_cost_cents IS NULL OR unit_cost_cents >= 0),
  shipping_cost_cents  bigint CHECK (shipping_cost_cents IS NULL OR shipping_cost_cents >= 0),
  price_cents          bigint CHECK (price_cents IS NULL OR price_cents >= 0),  -- espelho da Shopify, nunca escrito pelo Alfred
  regulated            boolean NOT NULL DEFAULT false,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  -- Espelho da Shopify (só o sincronizador escreve daqui para baixo)
  shopify_status       text CHECK (shopify_status IN ('ACTIVE','DRAFT','ARCHIVED')),
  product_type         text,
  vendor               text,
  tags                 text[] NOT NULL DEFAULT '{}',
  seo_title            text,
  seo_description      text,
  has_text             boolean NOT NULL DEFAULT false,   -- `description` (texto puro) não vazio
  has_html             boolean NOT NULL DEFAULT false,   -- `descriptionHtml` não vazio
  media_count          integer NOT NULL DEFAULT 0 CHECK (media_count >= 0),
  content_hash         text,                             -- SHA-256 do produto normalizado: detecta mudança sem comparar campo a campo
  shopify_created_at   timestamptz,
  shopify_updated_at   timestamptz,
  synced_at            timestamptz,
  removed_at           timestamptz                       -- sumiu da Shopify; nunca apagamos (INV-006)
);
CREATE INDEX products_stage_idx ON products (stage) WHERE removed_at IS NULL;
CREATE INDEX products_created_idx ON products (created_at, id);

CREATE TABLE product_variants (
  shopify_gid         text PRIMARY KEY,
  product_id          uuid NOT NULL REFERENCES products(id),
  sku                 text,
  title               text,
  price_cents         bigint CHECK (price_cents IS NULL OR price_cents >= 0),
  inventory_qty       integer,
  inventory_item_gid  text UNIQUE,                       -- liga os webhooks de estoque à variante
  synced_at           timestamptz NOT NULL,
  removed_at          timestamptz
);
CREATE INDEX product_variants_product_idx ON product_variants (product_id);

CREATE TABLE shopify_snapshots (
  id            uuid PRIMARY KEY,
  product_id    uuid NOT NULL REFERENCES products(id),
  taken_at      timestamptz NOT NULL DEFAULT now(),
  reason        text NOT NULL CHECK (reason IN ('pre_write','nightly','initial')),
  payload       jsonb NOT NULL,
  content_hash  text NOT NULL
);
CREATE INDEX shopify_snapshots_product_idx ON shopify_snapshots (product_id, taken_at DESC);
CREATE TRIGGER shopify_snapshots_immutable
  BEFORE UPDATE OR DELETE ON shopify_snapshots
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER shopify_snapshots_no_truncate
  BEFORE TRUNCATE ON shopify_snapshots
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();

CREATE TABLE catalog_syncs (
  id              uuid PRIMARY KEY,
  kind            text NOT NULL CHECK (kind IN ('full','reconcile')),
  status          text NOT NULL CHECK (status IN ('running','succeeded','failed')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  products_seen   integer CHECK (products_seen IS NULL OR products_seen >= 0),
  created         integer CHECK (created IS NULL OR created >= 0),
  updated         integer CHECK (updated IS NULL OR updated >= 0),
  removed         integer CHECK (removed IS NULL OR removed >= 0),
  error           text,
  correlation_id  uuid NOT NULL
);
CREATE INDEX catalog_syncs_started_idx ON catalog_syncs (started_at DESC);

CREATE TABLE scheduled_runs (
  name         text NOT NULL,
  due_at       timestamptz NOT NULL,                     -- o instante (UTC) em que a execução vence
  claimed_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (name, due_at)
);
