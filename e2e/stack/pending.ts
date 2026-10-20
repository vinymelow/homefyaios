/**
 * Páginas pendentes que o Auditor aprova, para o spec que precisa de um lote delas. Os marcos anteriores, na mesma execução, já usaram as
 * da fixture: o dono tira a tag de exagero de mais alguns produtos pendentes no admin da loja, como a frase do G-74 manda; a loja avisa
 * pelo webhook assinado e o espelho os mostra sem a tag. Um spec que roda sozinho encontra todas as que precisa e não edita nada.
 */
import { HYPE_TAG, productsForRewrite, type PendingProduct } from './db';
import { editAsOwner, numericIdOf, storeProduct } from './fake-shopify';
import { waitUntil } from './processes';

export async function pendingProductsForRewrite(count: number): Promise<PendingProduct[]> {
  const pending = await productsForRewrite(count);
  if (pending.length >= count) return pending;

  const missing = count - pending.length;
  const donors = await productsForRewrite(missing, { hype: true });
  if (donors.length < missing) {
    throw new Error(
      `faltam produtos pendentes: preciso de ${count}, achei ${pending.length} sem a tag de exagero e ${donors.length} com ela`,
    );
  }
  for (const donor of donors) {
    const numericId = numericIdOf(donor.gid);
    const live = await storeProduct(numericId);
    await editAsOwner(numericId, { tags: live.tags.filter((tag) => tag !== HYPE_TAG) });
  }
  await waitUntil(
    'o espelho mostrar as tags corrigidas no admin da loja',
    async () => (await productsForRewrite(count)).length >= count,
    90_000,
  );
  return productsForRewrite(count);
}
