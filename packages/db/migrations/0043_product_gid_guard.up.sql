-- 0043 · O endereço de um produto na Shopify só é ligado uma vez (ADR-059; RECONCILIATION G-202).
--
-- Um produto que só existia no Alfred (descoberta ou link) ganha o GID do rascunho que o X1 criou na loja. Para isso o `scheduler_rw`
-- (o orquestrador e o sincronizador do catálogo) recebeu `UPDATE(shopify_gid)` na matriz de privilégios. Um privilégio por coluna não sabe dizer
-- "só quando está nulo": antes desta ADR o banco garantia que nenhum papel de aplicação alterava essa coluna, e sem este gatilho a regra ficaria
-- só no código. O gatilho a devolve ao banco: um papel de aplicação liga o GID de NULO para um valor, e nunca troca nem apaga um GID que já existe
-- (um GID trocado faria o X1 escrever a página de um produto em outro).
--
-- Vale para os papéis de aplicação. O administrador (migrações, restauração de cópia, reparo à mão) não é barrado, como nos outros gatilhos de
-- guarda deste esquema.
CREATE FUNCTION products_gid_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF session_user IN ('api_rw', 'agents_rw', 'executor_rw', 'scheduler_rw', 'updater_rw')
     AND OLD.shopify_gid IS NOT NULL
     AND NEW.shopify_gid IS DISTINCT FROM OLD.shopify_gid THEN
    RAISE EXCEPTION 'PRODUCT_GID_IMMUTABLE: o endereço do produto na Shopify não muda depois de ligado'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER products_gid_guard BEFORE UPDATE OF shopify_gid ON products
  FOR EACH ROW EXECUTE FUNCTION products_gid_guard();
