/**
 * Marco M15, comentário vira DM com o link do produto, de ponta a ponta (ADR-073; ROADMAP T-1611): Chromium de verdade com passkey virtual,
 * Jarvis em build de produção, Alfred (API e executor), Postgres de verdade e a Meta das DMs FALSA de rede (`fake-meta-social`), alcançada pelo
 * adaptador HTTP de verdade do X6.
 *
 * O arquivo prova, na ordem:
 *   - o aperto de mão do webhook só responde com o token de verificação; corpo sem assinatura ou com outro segredo = 401 e nada gravado;
 *   - "Ligar post" no Jarvis abre o cartão `social.link_post` (POL-SOCIAL-001, sempre do dono); aprovado, o X6 grava a ligação;
 *   - sem o token da Página no cofre, o comentário que bate vira `credential_missing` e NADA chega à Meta (INV-011);
 *   - o dono salva o token em Conexões (passkey); o executor reinicia e o próximo "I WANT" vira UMA DM com o link certo, com a resposta pública,
 *     o Ledger e o token do cofre (só os 4 últimos caracteres chegam ao teste);
 *   - o mesmo webhook repetido não manda outra DM; um comentário que não é a palavra nada dispara;
 *   - os casos de parada: post sem ligação, comentário antigo, a Meta recusou, resposta fora do contrato, teto do dia;
 *   - a tela Social mostra os números e os motivos em português; desligar o post (POL-SOCIAL-002) para os envios seguintes;
 *   - acessibilidade e orçamento de JS da tela;
 *   - o Reel colado só pelo link (G-243): o cartão leva o código; aprovado, o X6 acha o id nas mídias da conta e liga.
 *
 * Regras do registro que este arquivo impõe de ponta a ponta:
 *   INV-001  o token que envia só o executor lê (cofre);
 *   INV-002  a ligação só existe depois da aprovação do dono;
 *   INV-003  uma DM por comentário, com `rollback_ref` e evento;
 *   INV-004  o texto do comentário não é guardado;
 *   INV-009  cada passo no Ledger;
 *   INV-011  sem token, sem ligação, fora da janela ou no teto: nada sai;
 *   INV-023  o JavaScript da primeira carga da tela cabe em 250 KB (gzip).
 */
import { randomBytes, randomInt } from 'node:crypto';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { bootstrapCode } from '../stack/cli';
import { ledgerHead, ledgerSince, withAdminDb } from '../stack/db';
import { ALFRED_URL, META_SOCIAL_VERIFY_TOKEN } from '../stack/env';
import { startExecutor, stopExecutor } from '../stack/executor';
import {
  deliverComment,
  failNextDm,
  metaSocialState,
  resetMetaSocial,
  seedMetaMedia,
} from '../stack/fake-meta-social';
import { E2E_DAILY_DM_CAP } from '../stack/resources';
import {
  expectAccessible,
  firstLoadScriptBytes,
  isSandboxedFrameNoise,
  registerNewDevice,
} from './support';

const FIRST_LOAD_BUDGET_BYTES = 250 * 1024;
/** Do webhook (ou da aprovação) ao efeito: a fila do X6 e a Meta falsa. */
const BUDGET_MS = 60_000;
const TOKEN_SLOT = 'meta_social.page_token_write';

test.describe.configure({ mode: 'serial' });

/** Ids da Meta desta execução (só dígitos, como os de verdade). */
const base = `18${randomInt(100_000_000, 999_999_999)}`;
const POST = `${base}01`;
const OTHER_POST = `${base}02`;
/** O Reel colado só pelo link (G-243): o código do link e o id que a Meta falsa devolve para ele. */
const REEL_POST = `${base}03`;
const REEL_CODE = `DE2e${randomBytes(4).toString('hex')}`;
let commentSeq = 0;
const nextComment = (): string => `${base}9${String(++commentSeq).padStart(3, '0')}`;
/** O token da Página que o dono cola em Conexões: sorteado, nada fixo no repositório (INV-008). */
const PAGE_TOKEN = `EAAe2e${randomInt(1e9, 9e9)}x${randomInt(1e9, 9e9)}tok`;

let context: BrowserContext;
let page: Page;
const problems: string[] = [];
let product: { id: string; title: string; handle: string };
let linkId = '';

const messageOf = (commentId: string) =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{
      status: string;
      skip_reason: string | null;
      mode: string | null;
      rollback_ref: string | null;
      reply_id: string | null;
    }>(
      `SELECT status, skip_reason, mode, rollback_ref, reply_id FROM social_messages
        WHERE platform = 'instagram' AND comment_id = $1`,
      [commentId],
    );
    return rows[0] ?? null;
  });

/** O comentário chega, bate (ou não) e o X6 decide: espera a linha final da DM (enviada ou pulada). */
async function settled(commentId: string) {
  await expect
    .poll(async () => (await messageOf(commentId))?.status ?? 'nenhuma', {
      timeout: BUDGET_MS,
      intervals: [500],
      message: `o X6 não decidiu o comentário ${commentId}`,
    })
    .toMatch(/^(sent|skipped)$/);
  return (await messageOf(commentId))!;
}

async function sayIWant(postId: string, text = 'I WANT!!! 😍', at?: Date): Promise<string> {
  const commentId = nextComment();
  const received = await deliverComment({ commentId, postId, text, ...(at ? { at } : {}) });
  expect(received.status, JSON.stringify(received.body)).toBe(200);
  return commentId;
}

const latestCard = (actionType: string) =>
  withAdminDb(async (db) => {
    const { rows } = await db.query<{ short_code: number | null; status: string }>(
      `SELECT a.short_code, p.status FROM proposals p LEFT JOIN approvals a ON a.proposal_id = p.id
        WHERE p.action_type = $1 ORDER BY p.created_at DESC LIMIT 1`,
      [actionType],
    );
    return rows[0] ?? null;
  });

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ reducedMotion: 'reduce' });
  page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (
      m.type() === 'error' &&
      !m.text().startsWith('Failed to load resource') &&
      !isSandboxedFrameNoise(m.text())
    ) {
      problems.push(`console: ${m.text()} [${m.location().url}]`);
    }
  });
  await registerNewDevice(context, page, bootstrapCode);
  await resetMetaSocial();
  // Um produto ATIVO, com handle, ainda na loja: o único que a tela deixa ligar.
  await expect
    .poll(
      async () =>
        withAdminDb(async (db) => {
          const { rows } = await db.query<{ id: string; title: string; handle: string }>(
            `SELECT id, title, handle FROM products
              WHERE shopify_status = 'ACTIVE' AND handle IS NOT NULL AND removed_at IS NULL
              ORDER BY title LIMIT 1`,
          );
          if (rows[0]) product = rows[0];
          return rows.length;
        }),
      { timeout: BUDGET_MS, intervals: [1_000], message: 'nenhum produto ativo espelhado' },
    )
    .toBe(1);
  // O executor sobe SEM o token da Página: ainda não há nada no cofre para ele.
  await startExecutor();
});

test.afterAll(async () => {
  await context.close();
});

test('o webhook: aperto de mão só com o token de verificação; sem assinatura ou com outro segredo = 401 e nada gravado', async () => {
  const handshake = (token: string) =>
    fetch(
      `${ALFRED_URL}/webhooks/meta/social?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=4242`,
    );
  const ok = await handshake(META_SOCIAL_VERIFY_TOKEN());
  expect(ok.status).toBe(200);
  expect(await ok.text()).toBe('4242');
  expect((await handshake('outro-token-qualquer-0000')).status).toBe(403);

  const before = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM social_comments`,
    );
    return Number(rows[0]?.n);
  });
  const forged = await deliverComment({
    commentId: nextComment(),
    postId: POST,
    text: 'i want',
    secret: randomBytes(24).toString('hex'), // outro segredo: a assinatura não confere
  });
  expect(forged.status).toBe(401);
  expect(forged.body.code).toBe('webhook.bad_signature');
  const unsigned = await deliverComment({
    commentId: nextComment(),
    postId: POST,
    text: 'i want',
    unsigned: true,
  });
  expect(unsigned.status).toBe(401);
  const after = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM social_comments`,
    );
    return Number(rows[0]?.n);
  });
  expect(after).toBe(before);
});

test('"Ligar post" no Jarvis abre o cartão do dono; nada é ligado antes da aprovação; aprovado, o X6 grava a ligação', async () => {
  const head = await ledgerHead();
  await page.goto('/social');
  await expect(page.getByRole('heading', { name: 'Social', level: 1 })).toBeVisible();
  await page.getByTestId('post-id').fill(POST);
  await page.getByTestId('product-search').fill(product.title.slice(0, 40));
  await page.getByTestId(`pick-${product.id}`).click();
  await expect(page.getByTestId('product-picked')).toContainText(product.title);
  await page.getByTestId('utm-content').fill('e2e_001');
  await page.getByTestId('link-submit').click();
  await expect(page.getByTestId('link-sent')).toContainText('Aprove em Decisões');

  // A proposta nasce `pending_policy`; o motor de políticas decide (nível 4: sempre o cartão do dono) e o cartão abre.
  await expect
    .poll(async () => (await latestCard('social.link_post'))?.status, {
      timeout: BUDGET_MS,
      intervals: [500],
      message: 'o cartão de ligar o post não abriu',
    })
    .toBe('awaiting_approval');
  const card = await latestCard('social.link_post');
  expect(card?.short_code).not.toBeNull();
  // INV-002: sem a aprovação, nenhuma ligação.
  const linksBefore = await withAdminDb(async (db) => {
    const { rows } = await db.query(`SELECT 1 FROM social_post_links WHERE post_id = $1`, [POST]);
    return rows.length;
  });
  expect(linksBefore).toBe(0);

  await page.goto(`/decisions/${card!.short_code}`);
  await expect(page.getByTestId('decision-approve')).toBeEnabled();
  await page.keyboard.press('a');
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'approved');

  await expect
    .poll(
      async () =>
        withAdminDb(async (db) => {
          const { rows } = await db.query<{ id: string; link: string }>(
            `SELECT id, link FROM social_post_links WHERE platform = 'instagram' AND post_id = $1 AND unlinked_at IS NULL`,
            [POST],
          );
          if (rows[0]) linkId = rows[0].id;
          return rows[0]?.link ?? null;
        }),
      { timeout: BUDGET_MS, intervals: [1_000], message: 'o X6 não ligou o post' },
    )
    .toBe(
      `https://homefyshop.online/products/${product.handle}?utm_source=instagram&utm_medium=organic&utm_campaign=reels_i_want&utm_content=e2e_001`,
    );
  expect((await ledgerSince(head, 'social.post.linked')).length).toBe(1);
});

test('sem o token da Página no cofre: o "I WANT" vira credential_missing e nada chega à Meta (INV-011)', async () => {
  const head = await ledgerHead();
  const commentId = await sayIWant(POST);
  const message = await settled(commentId);
  expect(message).toMatchObject({ status: 'skipped', skip_reason: 'credential_missing' });
  expect((await metaSocialState()).dms).toEqual([]);
  const skipped = await ledgerSince(head, 'social.dm.skipped');
  expect(skipped.map((e) => e.payload.reason)).toEqual(['credential_missing']);
});

test('o dono salva o token em Conexões; o executor reinicia; o "I WANT" vira UMA DM com o link, a resposta pública e o Ledger', async () => {
  await page.goto('/conexoes');
  await expect(page.getByTestId(`field-${TOKEN_SLOT}`)).toContainText('escrita');
  await page.getByTestId(`input-${TOKEN_SLOT}`).fill(PAGE_TOKEN);
  await page.getByTestId(`save-${TOKEN_SLOT}`).click();
  await expect(page.getByTestId(`saved-${TOKEN_SLOT}`)).toHaveText('Conectado: versão 1.');
  // INV-001: só o executor lê o token que envia.
  const readers = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ reader: string }>(
      `SELECT DISTINCT reader FROM credential_versions WHERE service = 'meta_social' AND field = 'page_token_write'`,
    );
    return rows.map((r) => r.reader);
  });
  expect(readers).toEqual(['executor']);
  // O vigia do cofre só avisa no teste (VAULT_ON_CHANGE=log): quem recarrega é o reinício, como o supervisor faria.
  await stopExecutor();
  await startExecutor();

  const head = await ledgerHead();
  const commentId = await sayIWant(POST);
  const message = await settled(commentId);
  expect(message).toMatchObject({ status: 'sent', skip_reason: null, mode: 'fake' });
  expect(JSON.parse(message.rollback_ref ?? '{}')).toMatchObject({ kind: 'none' });

  await expect
    .poll(async () => (await metaSocialState()).replies.length, { timeout: BUDGET_MS })
    .toBe(1);
  const state = await metaSocialState();
  expect(state.dms).toHaveLength(1);
  const dm = state.dms[0]!;
  expect(dm.commentId).toBe(commentId);
  expect(dm.text).toContain(`/products/${product.handle}?utm_source=instagram`);
  expect(dm.text).toContain('utm_content=e2e_001');
  // O token usado é o do cofre (só os 4 últimos chegam à Meta falsa; nada do valor fica no Ledger).
  expect(dm.tokenLast4).toBe(PAGE_TOKEN.slice(-4));
  expect(state.replies[0]).toMatchObject({ commentId, edge: 'replies' });

  const events = await ledgerSince(head);
  const types = events.map((e) => e.type);
  expect(types).toEqual(
    expect.arrayContaining(['social.comment.received', 'social.dm.sent', 'social.reply.posted']),
  );
  const ledgerText = JSON.stringify(events);
  expect(ledgerText).not.toContain(PAGE_TOKEN);
  // INV-004: o texto do comentário não vai a lugar nenhum.
  expect(ledgerText).not.toContain('I WANT');
});

test('o mesmo webhook repetido não manda outra DM; um comentário que não é a palavra nada dispara', async () => {
  const head = await ledgerHead();
  const sentBefore = (await metaSocialState()).dms.length;
  const last = `${base}9${String(commentSeq).padStart(3, '0')}`;
  const again = await deliverComment({ commentId: last, postId: POST, text: 'I WANT!!! 😍' });
  expect(again.status).toBe(200);
  expect(again.body.duplicates).toBe(1);

  const other = nextComment();
  const chat = await deliverComment({
    commentId: other,
    postId: POST,
    text: 'i want to know the price',
  });
  expect(chat.body).toMatchObject({ received: 1, matched: 0 });
  // Dá tempo de uma DM indevida aparecer.
  await page.waitForTimeout(3_000);
  expect((await metaSocialState()).dms.length).toBe(sentBefore);
  expect(await messageOf(other)).toBeNull();
  expect(await ledgerSince(head, 'social.dm.sent')).toEqual([]);
});

test('os casos de parada: post sem ligação, comentário antigo, a Meta recusou, resposta fora do contrato, teto do dia', async () => {
  // Post que o dono não ligou.
  expect(await settled(await sayIWant(OTHER_POST, 'want'))).toMatchObject({
    status: 'skipped',
    skip_reason: 'no_link',
  });
  // Comentário de 8 dias atrás: fora da janela de 7 (social.yaml).
  const old = new Date(Date.now() - 8 * 86_400_000);
  expect(await settled(await sayIWant(POST, 'i want', old))).toMatchObject({
    skip_reason: 'too_old',
  });
  // A Meta recusou (4xx): pulada, sem reenviar às cegas.
  await failNextDm('http', 400);
  expect(await settled(await sayIWant(POST))).toMatchObject({ skip_reason: 'meta_rejected' });
  // 200 com corpo fora do contrato (INV-007): pulada, nunca um id inventado.
  await failNextDm('bad_body');
  expect(await settled(await sayIWant(POST))).toMatchObject({ skip_reason: 'meta_unexpected' });

  // O teto do dia (E2E_DAILY_DM_CAP na cópia do social.yaml): já saiu 1; mais duas enchem, a seguinte é pulada.
  for (let i = 1; i < E2E_DAILY_DM_CAP; i++) {
    expect(await settled(await sayIWant(POST))).toMatchObject({ status: 'sent' });
  }
  expect(await settled(await sayIWant(POST))).toMatchObject({ skip_reason: 'daily_cap' });

  const state = await metaSocialState();
  expect(state.dms).toHaveLength(E2E_DAILY_DM_CAP);
  // Cada DM uma vez, cada comentário recebeu no máximo uma.
  expect(new Set(state.dms.map((d) => d.commentId)).size).toBe(E2E_DAILY_DM_CAP);
});

test('a tela Social mostra os números e os motivos em português; acessível; JS da primeira carga no orçamento', async () => {
  await page.goto('/social');
  const card = page.getByTestId(`post-${linkId}`);
  await expect(card).toBeVisible();
  await expect(page.getByTestId(`post-state-${linkId}`)).toHaveText('Ativo');
  // 1 sem token + 3 enviadas + antigo + recusa + fora do contrato + teto = 8 que pediram.
  await expect(page.getByTestId(`matched-${linkId}`)).toHaveText('8');
  await expect(page.getByTestId(`sent-${linkId}`)).toHaveText(String(E2E_DAILY_DM_CAP));
  await expect(page.getByTestId(`skipped-${linkId}`)).toHaveText('5');
  const reasons = page.getByTestId(`reasons-${linkId}`);
  for (const text of [
    'sem token de envio',
    'comentário antigo demais',
    'a Meta recusou',
    'resposta da Meta fora do contrato',
    'teto do dia atingido',
  ]) {
    await expect(reasons).toContainText(text);
  }
  await expect(page.getByTestId('social-today')).toContainText(
    `${E2E_DAILY_DM_CAP} de ${E2E_DAILY_DM_CAP}`,
  );
  await expect(page.getByTestId('social-cap-reached')).toBeVisible();
  // Nenhum inglês para o dono, nem o código do motivo.
  await expect(page.locator('main')).not.toContainText(
    /credential_missing|daily_cap|meta_rejected/,
  );

  await expectAccessible(page, 'tela Social');
  const bytes = await firstLoadScriptBytes(context, '/social', async (p) => {
    await expect(p.getByTestId(`post-${linkId}`)).toBeVisible();
  });
  expect(bytes).toBeLessThanOrEqual(FIRST_LOAD_BUDGET_BYTES);
});

test('desligar o post (POL-SOCIAL-002, sem cartão): os comentários seguintes viram "post sem ligação"', async () => {
  const head = await ledgerHead();
  await page.goto('/social');
  await page.getByTestId(`unlink-${linkId}`).click();
  await expect(page.getByTestId(`unlink-sent-${linkId}`)).toBeVisible();
  await expect
    .poll(
      async () =>
        withAdminDb(async (db) => {
          const { rows } = await db.query<{ off: boolean }>(
            `SELECT unlinked_at IS NOT NULL AS off FROM social_post_links WHERE id = $1`,
            [linkId],
          );
          return rows[0]?.off ?? false;
        }),
      { timeout: BUDGET_MS, intervals: [1_000], message: 'o X6 não desligou o post' },
    )
    .toBe(true);
  expect((await ledgerSince(head, 'social.post.unlinked')).length).toBe(1);

  expect(await settled(await sayIWant(POST))).toMatchObject({ skip_reason: 'no_link' });
  await page.goto('/social');
  await expect(page.getByTestId(`post-state-${linkId}`)).toHaveText('Desligado');
  expect((await metaSocialState()).dms).toHaveLength(E2E_DAILY_DM_CAP);
  expect(problems).toEqual([]);
});

test('o Reel colado só pelo link (G-243): o cartão leva o código; aprovado, o X6 acha o id na conta e liga', async () => {
  // A conta tem mais publicações; a do Reel não é a primeira (o X6 procura, não adivinha).
  await seedMetaMedia([
    { id: REEL_POST, shortcode: REEL_CODE },
    { id: `${base}04`, shortcode: `DOtr${randomBytes(4).toString('hex')}` },
  ]);
  const readsBefore = (await metaSocialState()).mediaReads;
  const head = await ledgerHead();
  await page.goto('/social');
  await page.getByTestId('post-link').fill(`https://www.instagram.com/reel/${REEL_CODE}/?igsh=e2e`);
  await expect(page.getByTestId('post-code-hint')).toContainText(`Reel ${REEL_CODE}`);
  await expect(page.getByTestId('post-id')).toHaveValue('');
  await page.getByTestId('product-search').fill(product.title.slice(0, 40));
  await page.getByTestId(`pick-${product.id}`).click();
  await page.getByTestId('utm-content').fill('e2e_002');
  await page.getByTestId('link-submit').click();
  await expect(page.getByTestId('link-sent')).toContainText('Aprove em Decisões');

  await expect
    .poll(async () => (await latestCard('social.link_post'))?.status, {
      timeout: BUDGET_MS,
      intervals: [500],
      message: 'o cartão do Reel não abriu',
    })
    .toBe('awaiting_approval');
  // O alvo leva o código, não um id inventado (INV-011).
  const target = await withAdminDb(async (db) => {
    const { rows } = await db.query<{ target: Record<string, unknown> }>(
      `SELECT target FROM proposals WHERE action_type = 'social.link_post' ORDER BY created_at DESC LIMIT 1`,
    );
    return rows[0]?.target ?? null;
  });
  expect(target).toEqual({ type: 'social_post', platform: 'instagram', shortcode: REEL_CODE });

  const card = await latestCard('social.link_post');
  await page.goto(`/decisions/${card!.short_code}`);
  await expect(page.getByTestId('decision-approve')).toBeEnabled();
  await page.keyboard.press('a');
  await expect(page.getByTestId('decision-confirm')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('decision-outcome')).toHaveAttribute('data-outcome', 'approved');

  await expect
    .poll(
      async () =>
        withAdminDb(async (db) => {
          const { rows } = await db.query<{ link: string }>(
            `SELECT link FROM social_post_links WHERE platform = 'instagram' AND post_id = $1 AND unlinked_at IS NULL`,
            [REEL_POST],
          );
          return rows[0]?.link ?? null;
        }),
      { timeout: BUDGET_MS, intervals: [1_000], message: 'o X6 não achou o id do Reel' },
    )
    .toContain('utm_content=e2e_002');
  expect((await metaSocialState()).mediaReads).toBeGreaterThan(readsBefore);
  const linked = await ledgerSince(head, 'social.post.linked');
  expect(linked).toHaveLength(1);
  expect(JSON.stringify(linked[0]!.payload)).toContain(REEL_POST);
  expect(problems).toEqual([]);
});
