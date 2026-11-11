-- Desfaz 0043. Só sai a guarda: nenhum dado é tocado, e os produtos já ligados continuam com o endereço que têm.
DROP TRIGGER IF EXISTS products_gid_guard ON products;
DROP FUNCTION IF EXISTS products_gid_guard();
