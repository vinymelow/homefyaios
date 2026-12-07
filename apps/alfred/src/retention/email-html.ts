/**
 * O HTML de um e-mail do A9, montado por CÓDIGO (T-729; ADR-071; RECONCILIATION Q-34a): o modelo nunca escreve HTML (o contrato `RetentionDraft`
 * só tem texto em blocos). Cada bloco vira uma tabela de 600 px com as cores e a tipografia da marca (`knowledge/brand/email-design.md` §2-§4):
 * barra navy com o nome da loja (HB01), faixa navy-deep com o título (HB02 sem imagem), texto (HB03), botão verde com texto escuro (HB13) e o
 * rodapé (HB15) com o descadastro e o endereço. Determinístico: o mesmo rascunho dá sempre o mesmo HTML.
 *
 * Todo texto do rascunho é ESCAPADO (INV-004): só as marcas do Klaviyo (`{{ … }}`, `{% … %}`) passam, e mesmo nelas `<` e `>` viram entidade.
 * O validador do rascunho (`draft-check.ts`) já recusou variável ou etiqueta fora da lista de `retention.yaml`.
 */
import type { RetentionEmail } from '@homefy/contracts/agents';

/** Os tokens da marca (email-design.md §2). Mudar aqui é mudar a marca: a fonte é o brand book. */
export const EMAIL_TOKENS = {
  navy: '#1E2D7D',
  navyDeep: '#131C52',
  green: '#66BF01',
  ink: '#1A1A1A',
  muted: '#5E6573',
  mist: '#F3F5F6',
  white: '#FFFFFF',
  periwinkle: '#A3AFEF',
  line: '#E1E3E4',
} as const;

const FONT = 'Montserrat, Helvetica, Arial, sans-serif';
const STORE_URL = 'https://homefyshop.online';
const FOOTER_LINKS: readonly [string, string][] = [
  ['Shop', STORE_URL],
  ['Track your order', `${STORE_URL}/pages/track-your-order`],
  ['Contact us', `${STORE_URL}/pages/contact`],
];
const REASON = "You're receiving this email because you signed up at homefyshop.online.";

const KLAVIYO_MARK = /(\{\{[^{}]*\}\}|\{%[^{}]*%\})/g;

const escapeText = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Escapa o texto e deixa as marcas do Klaviyo inteiras (sem `<` nem `>` dentro delas). */
export function escapeKeepingMarks(text: string): string {
  return text
    .split(KLAVIYO_MARK)
    .map((part, i) =>
      i % 2 === 1 ? part.replace(/</g, '&lt;').replace(/>/g, '&gt;') : escapeText(part),
    )
    .join('');
}

const paragraphs = (text: string, style: string): string =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p !== '')
    .map((p) => `<p style="${style}">${escapeKeepingMarks(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

/** O link do botão: uma variável do Klaviyo ou um endereço da loja; qualquer outra coisa vira a loja (nada leva a site de fora). */
export function safeHref(placeholder: string): string {
  const value = placeholder.trim();
  if (/^\{\{\s*[a-z_][a-z0-9_.]*\s*\}\}$/i.test(value)) return value;
  if (/^https:\/\/homefyshop\.online(\/[^\s"'<>]*)?$/.test(value)) return value;
  return STORE_URL;
}

const row = (inner: string, background: string, padding: string): string =>
  `<tr><td style="background:${background};padding:${padding};">${inner}</td></tr>`;

const SPACER = `<tr><td style="font-size:0;line-height:0;"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="600" height="1" alt="" style="display:block;width:100%;max-width:600px;height:1px;border:0;"></td></tr>`;

const BODY = `margin:0 0 16px;font-family:${FONT};font-size:16px;line-height:26px;color:${EMAIL_TOKENS.ink};`;

function blockHtml(block: RetentionEmail['body_blocks'][number], email: RetentionEmail): string {
  switch (block.type) {
    case 'hero':
      return row(
        `<h1 style="margin:0;font-family:${FONT};font-size:28px;line-height:36px;font-weight:300;letter-spacing:1px;text-transform:uppercase;color:${EMAIL_TOKENS.white};">${escapeKeepingMarks(block.content)}</h1>`,
        EMAIL_TOKENS.navyDeep,
        '40px 32px',
      );
    case 'text':
    case 'faq':
      return row(paragraphs(block.content, BODY), EMAIL_TOKENS.white, '24px 32px 8px');
    case 'product':
      return row(
        paragraphs(block.content, `${BODY}font-weight:700;color:${EMAIL_TOKENS.navy};`),
        EMAIL_TOKENS.white,
        '8px 32px',
      );
    case 'button':
      // O rótulo é o do CTA do e-mail (um só botão por e-mail, email-design.md §4); o texto do bloco, se diferente, vira a linha antes dele.
      return row(
        `${block.content.trim() !== email.cta.label.trim() ? paragraphs(block.content, BODY) : ''}<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${EMAIL_TOKENS.green};border-radius:12px;"><a href="${safeHref(email.cta.url_placeholder)}" style="display:inline-block;padding:14px 28px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:600;color:${EMAIL_TOKENS.ink};text-decoration:none;">${escapeKeepingMarks(email.cta.label)}</a></td></tr></table>`,
        EMAIL_TOKENS.white,
        '8px 32px 32px',
      );
    case 'footer':
      // O rodapé é sempre o do código (HB15: links, motivo, descadastro, endereço): o do rascunho não se repete.
      return '';
  }
}

function footerHtml(): string {
  const links = FOOTER_LINKS.map(
    ([label, href]) =>
      `<a href="${href}" style="color:${EMAIL_TOKENS.navy};text-decoration:underline;">${label}</a>`,
  ).join(' &middot; ');
  return row(
    `<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:20px;color:${EMAIL_TOKENS.muted};">${links}</p>` +
      `<p style="margin:0 0 12px;font-family:${FONT};font-size:13px;line-height:20px;color:${EMAIL_TOKENS.muted};">${escapeText(REASON)}</p>` +
      `<p style="margin:0;font-family:${FONT};font-size:13px;line-height:20px;color:${EMAIL_TOKENS.muted};">{% unsubscribe 'Unsubscribe' %} &middot; {% manage_preferences 'Manage preferences' %}<br>{{ organization.full_address }}</p>`,
    EMAIL_TOKENS.mist,
    '24px 32px 32px',
  );
}

export interface RenderedEmail {
  html: string;
  text: string;
}

/** Um e-mail do rascunho → HTML de 600 px com a marca, mais o texto simples do próprio rascunho. */
export function renderRetentionEmail(email: RetentionEmail): RenderedEmail {
  const blocks = email.body_blocks.map((b) => blockHtml(b, email)).join('');
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeKeepingMarks(email.subject)}</title></head>` +
    `<body style="margin:0;padding:0;background:${EMAIL_TOKENS.mist};">` +
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeKeepingMarks(email.preview)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${EMAIL_TOKENS.mist};"><tr><td align="center" style="padding:24px 0;">` +
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:${EMAIL_TOKENS.white};">` +
    row(
      `<a href="${STORE_URL}" style="font-family:${FONT};font-size:22px;line-height:28px;font-weight:800;color:${EMAIL_TOKENS.white};text-decoration:none;">Homefy</a>`,
      EMAIL_TOKENS.navy,
      '18px 32px',
    ) +
    blocks +
    footerHtml() +
    SPACER +
    `</table></td></tr></table></body></html>`;
  return { html, text: email.plain_text };
}
