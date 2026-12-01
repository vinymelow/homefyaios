/**
 * O Jarvis instalável (ADR-065): Chromium de verdade contra o Jarvis em build de produção. Prova o que o celular precisa para instalar e
 * o que o service worker faz (e não faz) sem rede. Nada aqui exige login: tudo o que o navegador busca para instalar é público.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-004/INV-008  o worker não guarda dado da operação: o único cache do aparelho tem 3 arquivos estáticos;
 *   INV-011          sem conexão nada acontece: uma chamada de aprovação falha, não é enfileirada nem reenviada.
 */
import { expect, test, type Page } from '@playwright/test';
import { JARVIS_ORIGIN } from '../stack/env';

test.describe.configure({ mode: 'serial' });

/** Espera o worker assumir a página (a primeira visita só o instala). */
async function waitForWorker(page: Page): Promise<void> {
  await page.goto('/login');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), {
      timeout: 20_000,
    })
    .toBe(true);
}

test('o manifesto e os ícones são públicos (sem cookie, sem redirecionar) e a página os anuncia', async ({
  page,
  request,
}) => {
  const res = await request.get('/manifest.webmanifest', { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/manifest\+json|application\/json/);
  const manifest = await res.json();
  expect(manifest.display).toBe('standalone');
  expect(manifest.start_url).toBe('/');
  expect(manifest.short_name).toBe('Jarvis');
  for (const icon of manifest.icons as Array<{ src: string; sizes: string }>) {
    const png = await request.get(icon.src, { maxRedirects: 0 });
    expect(png.status(), icon.src).toBe(200);
    expect(png.headers()['content-type']).toBe('image/png');
  }
  for (const file of ['/sw.js', '/offline.html', '/offline.css']) {
    expect((await request.get(file, { maxRedirects: 0 })).status(), file).toBe(200);
  }

  await page.goto('/login');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    /manifest\.webmanifest/,
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    /apple-touch-icon\.png/,
  );
  // O iPhone abre em modo "app" por esta metatag (o Next 16 escreve a padrão `mobile-web-app-capable`).
  await expect(
    page
      .locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]')
      .first(),
  ).toHaveAttribute('content', 'yes');
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', /#/);
});

test('o service worker assume a página, e o único cache é o da tela sem conexão (3 arquivos estáticos)', async ({
  page,
}) => {
  await waitForWorker(page);
  const stored = await page.evaluate(async () => {
    const out: Record<string, string[]> = {};
    for (const name of await caches.keys()) {
      out[name] = (await (await caches.open(name)).keys())
        .map((r) => new URL(r.url).pathname)
        .sort();
    }
    return out;
  });
  expect(stored).toEqual({
    'jarvis-offline-v1': ['/icons/icon-192.png', '/offline.css', '/offline.html'],
  });
});

test('sem conexão, abrir uma página mostra "Sem conexão"; com a rede de volta, abre normal', async ({
  page,
  context,
}) => {
  await waitForWorker(page);
  await context.setOffline(true);
  await page.goto('/decisions');
  await expect(page.getByRole('heading', { name: 'Sem conexão' })).toBeVisible();
  await expect(page.getByText('Nada foi aprovado nem enviado.')).toBeVisible();
  await context.setOffline(false);
  await page.getByRole('link', { name: 'Tentar de novo' }).click();
  await expect(page).toHaveURL(new RegExp(`^${JARVIS_ORIGIN}/(login|$)`));
  await expect(page.getByRole('heading', { name: 'Sem conexão' })).toHaveCount(0);
});

test('sem conexão uma aprovação NÃO é enfileirada nem reenviada quando a rede volta', async ({
  page,
  context,
}) => {
  await waitForWorker(page);
  const calls: string[] = [];
  await context.route('**/api/decisions/**', (route) => {
    calls.push(route.request().url());
    return route.abort();
  });
  await context.setOffline(true);
  const outcome = await page.evaluate(() =>
    fetch('/api/decisions/00000000-0000-0000-0000-000000000000/approve', {
      method: 'POST',
      headers: { 'x-jarvis': '1' },
    }).then(
      () => 'resolveu',
      () => 'falhou',
    ),
  );
  expect(outcome).toBe('falhou');
  await context.setOffline(false);
  await page.waitForTimeout(2_000);
  // Nada foi repetido por baixo: no máximo a tentativa original (que o próprio teste abortou).
  expect(calls.length).toBeLessThanOrEqual(1);
});
