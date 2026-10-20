-- Desfaz o estágio NEEDS_DATA (0016). O Postgres não remove um valor de enum, então o tipo é recriado sem ele.
-- Seguro numa reversão: o estágio acabou de ser adicionado, então nenhum produto o usa (o USING abaixo falharia se usasse).
-- A única coluna do tipo é products.stage (nenhuma função, view ou trigger o referencia); o runner roda tudo numa transação.
ALTER TYPE product_stage RENAME TO product_stage__old;

CREATE TYPE product_stage AS ENUM (
  'SUBMITTED','INTAKE','INTELLIGENCE','RESEARCH','STRATEGY','COPY','PAGE_BUILD','AUDIT',
  'REWORK','BLOCKED','STAGED','PUBLISHED','CREATIVE_BRIEF','CREATIVES','CREATIVE_REVIEW',
  'AD_TEST_READY','TESTING','LEARN','SCALING','FATIGUE','PAUSED_STOCK','KILLED','ARCHIVED'
);

ALTER TABLE products
  ALTER COLUMN stage TYPE product_stage USING stage::text::product_stage;

DROP TYPE product_stage__old;
