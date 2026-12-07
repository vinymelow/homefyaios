/**
 * O HTML do e-mail montado por código (T-729; ADR-071; email-design.md): determinístico, com a marca, o rodapé obrigatório uma vez só, o texto do
 * modelo escapado (INV-004) e o link do botão só para variável do Klaviyo ou a loja.
 */
import type { RetentionEmail } from '@homefy/contracts/agents';
import { describe, expect, it } from 'vitest';
import { escapeKeepingMarks, renderRetentionEmail, safeHref } from '../../src/retention/email-html';

const email: RetentionEmail = {
  position: 1,
  name: 'Campaign',
  wait_hours: 0,
  send_condition: 'x',
  subject: 'Your fridge, finally organized',
  preview: 'Stackable boxes that fit the door shelf.',
  body_blocks: [
    { type: 'hero', content: 'Make clutter disappear' },
    {
      type: 'text',
      content: 'Hi {{ first_name|default:"there" }},\n\nOne <script>alert(1)</script> line.',
    },
    { type: 'button', content: 'Shop storage' },
    { type: 'footer', content: '{% unsubscribe %}\n{{ organization.full_address }}' },
  ],
  cta: { label: 'Shop storage', url_placeholder: 'https://evil.example/x' },
  plain_text: 'Hi there.',
};

describe('renderRetentionEmail', () => {
  it('é determinístico e completo (doctype até </html>), com a prévia escondida no topo', () => {
    const a = renderRetentionEmail(email);
    expect(renderRetentionEmail(email)).toEqual(a);
    expect(a.html.startsWith('<!doctype html>')).toBe(true);
    expect(a.html.endsWith('</html>')).toBe(true);
    expect(a.html).toContain('Stackable boxes that fit the door shelf.');
    expect(a.text).toBe('Hi there.');
  });

  it('escapa o texto do modelo e mantém as marcas do Klaviyo', () => {
    const { html } = renderRetentionEmail(email);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('{{ first_name|default:"there" }}');
  });

  it('o rodapé é o do código, uma vez só (descadastro, preferências, endereço, motivo)', () => {
    const { html } = renderRetentionEmail(email);
    expect(html.match(/\{% unsubscribe/g)).toHaveLength(1);
    expect(html).toContain('{% manage_preferences');
    expect(html.match(/organization\.full_address/g)).toHaveLength(1);
    expect(html).toContain('signed up at homefyshop.online');
  });

  it('um botão verde com texto escuro; link de fora vira a loja', () => {
    const { html } = renderRetentionEmail(email);
    expect(html.match(/background:#66BF01/g)).toHaveLength(1);
    expect(html).toContain('href="https://homefyshop.online"');
    expect(html).not.toContain('evil.example');
  });
});

describe('safeHref e escapeKeepingMarks', () => {
  it('aceita variável do Klaviyo e endereço da loja; o resto vira a loja', () => {
    expect(safeHref('{{ event.extra.checkout_url }}')).toBe('{{ event.extra.checkout_url }}');
    expect(safeHref('https://homefyshop.online/collections/all')).toBe(
      'https://homefyshop.online/collections/all',
    );
    expect(safeHref('javascript:alert(1)')).toBe('https://homefyshop.online');
    expect(safeHref('{{ x }}" onclick="y')).toBe('https://homefyshop.online');
  });

  it('dentro da marca do Klaviyo, < e > viram entidade', () => {
    expect(escapeKeepingMarks('{{ a|default:"<b>" }}')).toBe('{{ a|default:"&lt;b&gt;" }}');
  });
});
