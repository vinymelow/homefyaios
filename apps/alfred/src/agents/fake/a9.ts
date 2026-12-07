/**
 * O roteiro do modo falso do A9, o Redator de Retenção (INV-013): chama as MESMAS ferramentas (`get_flow_spec`, `get_active_offers`,
 * `get_returns_policy`) e escreve um `RetentionDraft` determinístico com a forma que o dono pediu. O texto é de verdade (inglês simples, sem oferta,
 * sem prazo, sem urgência); o que é CERTO e repetível não depende de um modelo. Só usa uma oferta se `get_active_offers` devolver uma, e só cita a
 * devolução se `get_returns_policy` a definir.
 */
import type { RetentionDraft, RetentionEmail } from '@homefy/contracts/agents';
import { call, type FakeScript, type Json } from './common';

const FIRST = '{{ first_name|default:"there" }}';
const FOOTER =
  "You're receiving this because you signed up or shopped at Homefy.\n{% unsubscribe %}\n{{ organization.full_address }}";

interface Draft {
  name: string;
  send_condition: string;
  subject: string;
  preview: string;
  blocks: { type: RetentionEmail['body_blocks'][number]['type']; content: string }[];
  cta: { label: string; url_placeholder: string };
  plain: string;
}

function email(position: number, wait: number, d: Draft): RetentionEmail {
  return {
    position,
    name: d.name,
    wait_hours: wait,
    send_condition: d.send_condition,
    subject: d.subject,
    preview: d.preview,
    body_blocks: [...d.blocks, { type: 'footer', content: FOOTER }],
    cta: d.cta,
    plain_text: `${d.plain}\n\n${d.cta.label}: ${d.cta.url_placeholder}\n\n${FOOTER}`,
  };
}

const CART_ITEMS = [
  '{% if event.extra.Items %}',
  '{% for item in event.extra.Items %}',
  '{{ item.Name }} x {{ item.Quantity|floatformat:0 }} - {% currency_format item.LineTotal|floatformat:2 %}',
  '{% endfor %}',
  '{% endif %}',
].join('\n');

const welcome = (offerLabel: string | null): Draft[] => [
  {
    name: 'Welcome 1 - Hello',
    send_condition: 'Subscribed and has not ordered in the last 3 days',
    subject: `Welcome to Homefy, ${FIRST}`,
    preview: 'A quick hello and what to expect from us.',
    blocks: [
      { type: 'hero', content: 'Welcome to Homefy' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nThanks for joining. Homefy is a small store for everyday things that make a home tidier and a routine simpler.\n\nWe will only write when we have something worth your time.`,
      },
      { type: 'button', content: 'Take a look around' },
    ],
    cta: { label: 'Take a look around', url_placeholder: '{{ shop_url }}' },
    plain: `Hi ${FIRST},\n\nThanks for joining. Homefy is a small store for everyday things that make a home tidier and a routine simpler.\n\nWe will only write when we have something worth your time.`,
  },
  {
    name: 'Welcome 2 - What we are about',
    send_condition: 'Has not ordered since the first welcome email',
    subject: 'Small things that make home easier',
    preview: 'How we pick what goes in the store.',
    blocks: [
      { type: 'hero', content: 'Simple, useful, easy to live with' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nWe keep the range small on purpose. Each item has to be clear about what it does, what it is made of and what it costs, before it reaches the store.\n\nIf something is not right for you, reply to this email and tell us.`,
      },
      { type: 'button', content: 'See what is new' },
    ],
    cta: { label: 'See what is new', url_placeholder: '{{ shop_url }}' },
    plain: `Hi ${FIRST},\n\nWe keep the range small on purpose. Each item has to be clear about what it does, what it is made of and what it costs, before it reaches the store.\n\nIf something is not right for you, reply to this email and tell us.`,
  },
  {
    name: 'Welcome 3 - Early access invite',
    send_condition: 'Has not ordered since the first welcome email',
    subject: 'Black Friday: be first in line',
    preview: 'Join the early-access list. No spam, just a head start.',
    blocks: [
      { type: 'hero', content: 'Black Friday early access' },
      {
        type: 'text',
        content:
          offerLabel === null
            ? `Hi ${FIRST},\n\nWe are planning an early-access window for people on this list, before Black Friday opens to everyone.\n\nYou are already on it. We will email you the details as soon as they are set, and not before.`
            : `Hi ${FIRST},\n\nPeople on this list get early access before Black Friday opens to everyone: ${offerLabel}.\n\nYou are already on it.`,
      },
      { type: 'button', content: 'Visit the store' },
    ],
    cta: { label: 'Visit the store', url_placeholder: '{{ shop_url }}' },
    plain:
      offerLabel === null
        ? `Hi ${FIRST},\n\nWe are planning an early-access window for people on this list, before Black Friday opens to everyone.\n\nYou are already on it. We will email you the details as soon as they are set, and not before.`
        : `Hi ${FIRST},\n\nPeople on this list get early access before Black Friday opens to everyone: ${offerLabel}.\n\nYou are already on it.`,
  },
];

const checkout = (returnsLine: string | null): Draft[] => [
  {
    name: 'Checkout 1 - Left behind',
    send_condition: 'Started checkout and has not placed an order',
    subject: 'You left something in your cart',
    preview: 'Your items are saved. Pick up where you left off.',
    blocks: [
      { type: 'hero', content: 'Your cart is saved' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nYou started checking out and did not finish. Your items are right where you left them.`,
      },
      { type: 'product', content: CART_ITEMS },
      { type: 'button', content: 'Return to checkout' },
    ],
    cta: { label: 'Return to checkout', url_placeholder: '{{ event.extra.checkout_url }}' },
    plain: `Hi ${FIRST},\n\nYou started checking out and did not finish. Your items are right where you left them.\n\n${CART_ITEMS}`,
  },
  {
    name: 'Checkout 2 - Questions',
    send_condition: 'Has not placed an order since the first reminder',
    subject: 'Any questions about your order?',
    preview: 'We are happy to help before you decide.',
    blocks: [
      { type: 'hero', content: 'Still thinking it over?' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nIf something stopped you, such as size, fit or how it works, just reply to this email and a real person will answer.${returnsLine ? `\n\n${returnsLine}` : ''}`,
      },
      { type: 'product', content: CART_ITEMS },
      { type: 'button', content: 'Finish my order' },
    ],
    cta: { label: 'Finish my order', url_placeholder: '{{ event.extra.checkout_url }}' },
    plain: `Hi ${FIRST},\n\nIf something stopped you, such as size, fit or how it works, just reply to this email and a real person will answer.${returnsLine ? `\n\n${returnsLine}` : ''}\n\n${CART_ITEMS}`,
  },
  {
    name: 'Checkout 3 - Last reminder',
    send_condition: 'Has not placed an order since the second reminder',
    subject: 'Your cart is still here',
    preview: 'One last note about the items you picked.',
    blocks: [
      { type: 'hero', content: 'Your items are still saved' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nThis is our last note about your cart. If you are done, no action is needed. If not, your items are one tap away.`,
      },
      { type: 'product', content: CART_ITEMS },
      { type: 'button', content: 'Go to my cart' },
    ],
    cta: { label: 'Go to my cart', url_placeholder: '{{ event.extra.checkout_url }}' },
    plain: `Hi ${FIRST},\n\nThis is our last note about your cart. If you are done, no action is needed. If not, your items are one tap away.\n\n${CART_ITEMS}`,
  },
];

const postPurchase: Draft[] = [
  {
    name: 'Post-purchase 1 - Thank you',
    send_condition: 'Order was not refunded or cancelled',
    subject: `Thank you, ${FIRST}`,
    preview: 'Your order is in. Here is what happens next.',
    blocks: [
      { type: 'hero', content: 'Thank you for your order' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nThanks for shopping at Homefy. Your order {{ event.OrderId }} is confirmed.\n\nWhen it ships, you will get a separate email with tracking. If you need anything in the meantime, reply to this email.`,
      },
      { type: 'button', content: 'Keep browsing' },
    ],
    cta: { label: 'Keep browsing', url_placeholder: '{{ shop_url }}' },
    plain: `Hi ${FIRST},\n\nThanks for shopping at Homefy. Your order {{ event.OrderId }} is confirmed.\n\nWhen it ships, you will get a separate email with tracking. If you need anything in the meantime, reply to this email.`,
  },
  {
    name: 'Post-purchase 2 - Review request',
    send_condition: 'Order was not refunded or cancelled, and no review in the last 90 days',
    subject: 'How is it going?',
    preview: 'Share an honest review. It helps other shoppers.',
    blocks: [
      { type: 'hero', content: 'How is it going?' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nBy now you have had time to try your order. If you have a minute, an honest review helps other shoppers decide, and helps us see what to improve.\n\nGood or bad, we want to hear it.`,
      },
      { type: 'button', content: 'Write a review' },
    ],
    cta: { label: 'Write a review', url_placeholder: '{{ review_url }}' },
    plain: `Hi ${FIRST},\n\nBy now you have had time to try your order. If you have a minute, an honest review helps other shoppers decide, and helps us see what to improve.\n\nGood or bad, we want to hear it.`,
  },
];

const winback = (returnsLine: string | null): Draft[] => [
  {
    name: 'Winback 1 - It has been a while',
    send_condition: 'No order in the last 90 days and still subscribed',
    subject: `It has been a while, ${FIRST}`,
    preview: 'A quick hello, and a look at what is new.',
    blocks: [
      { type: 'hero', content: 'We have missed you' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nIt has been a few months since your last order, so here is a quick hello.\n\nWe have added new things since you last visited.${returnsLine ? `\n\n${returnsLine}` : ''}`,
      },
      { type: 'button', content: 'See what is new' },
    ],
    cta: { label: 'See what is new', url_placeholder: '{{ shop_url }}' },
    plain: `Hi ${FIRST},\n\nIt has been a few months since your last order, so here is a quick hello.\n\nWe have added new things since you last visited.${returnsLine ? `\n\n${returnsLine}` : ''}`,
  },
  {
    name: 'Winback 2 - Tell us what you want',
    send_condition: 'No order since the first winback email',
    subject: 'What would you like to see?',
    preview: 'Tell us what you are looking for.',
    blocks: [
      { type: 'hero', content: 'What are you looking for?' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nTell us what you would like to see in the store. Reply to this email with one thing, and we will read it.\n\nIf you would rather hear from us less often, you can change that below.`,
      },
      { type: 'button', content: 'Visit the store' },
    ],
    cta: { label: 'Visit the store', url_placeholder: '{{ shop_url }}' },
    plain: `Hi ${FIRST},\n\nTell us what you would like to see in the store. Reply to this email with one thing, and we will read it.\n\nIf you would rather hear from us less often, you can change that below.`,
  },
];

/** A campanha avulsa (T-729): UM e-mail genérico e verdadeiro; o tema do dono vai nas suposições (o roteiro falso não escreve sobre ele). */
const campaign = (returnsLine: string | null): Draft[] => [
  {
    name: 'Campaign - Make room for better',
    send_condition: 'Can receive marketing; not in the old base (X02) nor in the 120-day sunset',
    subject: 'Small things that make home easier',
    preview: 'A short note from Homefy and what is in the store.',
    blocks: [
      { type: 'hero', content: 'Make room for better' },
      {
        type: 'text',
        content: `Hi ${FIRST},\n\nA quick note from Homefy. We keep the range small: everyday things that make a home tidier and a routine simpler.${returnsLine ? `\n\n${returnsLine}` : ''}`,
      },
      { type: 'button', content: 'Take a look' },
    ],
    cta: { label: 'Take a look', url_placeholder: '{{ shop_url }}' },
    plain: `Hi ${FIRST},\n\nA quick note from Homefy. We keep the range small: everyday things that make a home tidier and a routine simpler.${returnsLine ? `\n\n${returnsLine}` : ''}`,
  },
];

const NOTES: Record<RetentionDraft['flow'], [string, string, string]> = {
  campaign: [
    'Campanha avulsa de 1 e-mail sobre o tema que você pediu.',
    'Não dispara sozinha: você escolhe a data e envia no Klaviyo.',
    'Aprove o cartão para criar o rascunho no Klaviyo; confira o público antes de enviar.',
  ],
  welcome_early_access: [
    'Boas-vindas em 3 e-mails com o convite para a lista de acesso antecipado.',
    'Dispara quando a pessoa entra na lista; sai no 1º, 3º e 5º dia.',
    'No Klaviyo: crie o fluxo, cole assunto, texto e botão, confira as variáveis e deixe em rascunho.',
  ],
  abandoned_checkout: [
    'Checkout abandonado em 3 lembretes, sem desconto nem urgência.',
    'Dispara 1 h depois de iniciar o checkout sem comprar; depois 23 h e 48 h.',
    'No Klaviyo: gatilho Checkout Started, cole os 3 e-mails e confira o botão {{ event.extra.checkout_url }}.',
  ],
  post_purchase_review: [
    'Pós-compra em 2 e-mails: agradecimento e pedido de avaliação honesta.',
    'Dispara 24 h depois do pedido; o pedido de avaliação sai 14 dias depois.',
    'No Klaviyo: troque {{ review_url }} pelo link do seu app de avaliações antes de ativar.',
  ],
  winback: [
    'Reconquista em 2 e-mails para quem não compra há 90 dias.',
    'Dispara 90 dias depois do último pedido; o 2º e-mail sai 7 dias depois.',
    'No Klaviyo: segmento "sem pedido há 90 dias" e deixe fora quem se descadastrou.',
  ],
};

export const a9: FakeScript = async (ctx) => {
  const spec = (await call(ctx, 'get_flow_spec')) as Json;
  if (!spec.ok) throw new Error(`o A9 não recebeu um fluxo para escrever: ${spec.reason}`);
  const offers = (await call(ctx, 'get_active_offers')) as Json;
  const returns = (await call(ctx, 'get_returns_policy')) as Json;
  const offer = (offers.offers as Json[])[0] as Json | undefined;
  const returnsLine =
    returns.defined && typeof returns.windowDays === 'number'
      ? `Easy returns: ${returns.windowDays} days from delivery.`
      : null;

  const flow = spec.flow as RetentionDraft['flow'];
  const drafts: Draft[] =
    flow === 'welcome_early_access'
      ? welcome(offer?.label ?? null)
      : flow === 'abandoned_checkout'
        ? checkout(returnsLine)
        : flow === 'post_purchase_review'
          ? postPurchase
          : flow === 'campaign'
            ? campaign(returnsLine)
            : winback(returnsLine);
  const waits = spec.wait_hours as number[];
  const uses = flow === 'welcome_early_access' && offer ? (offer.id as string) : null;

  const out: RetentionDraft = {
    channel: 'email',
    flow,
    flow_name: `${spec.flow_name_prefix} (EN)`,
    trigger: spec.trigger,
    markets: spec.markets,
    language: 'en',
    exclusions: spec.exclusions,
    emails: drafts.map((d, i) => email(i + 1, waits[i] ?? 0, d)),
    offer_id: uses,
    assumptions: [
      'A sintaxe das variáveis do Klaviyo foi tirada da documentação e de um modelo existente: confira no editor ao colar.',
      ...(flow === 'campaign' && typeof spec.brief === 'string'
        ? [
            `Tema pedido pelo dono: "${spec.brief.slice(0, 300)}". O texto falso é genérico: reescreva sobre o tema.`,
          ]
        : []),
      ...(flow === 'post_purchase_review'
        ? [
            '{{ review_url }} é um espaço a preencher com o link do app de avaliações; sem incentivo em troca da avaliação.',
          ]
        : []),
      ...(returnsLine === null &&
      flow !== 'welcome_early_access' &&
      flow !== 'post_purchase_review' &&
      flow !== 'campaign'
        ? [
            'A política de devolução ainda não está definida (returns_policy.md): nenhuma janela foi citada.',
          ]
        : []),
    ],
    owner_note: NOTES[flow],
  };
  return out;
};
