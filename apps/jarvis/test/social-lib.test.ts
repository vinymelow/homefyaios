/**
 * A leitura do link do post no "Ligar post" (T-1609; G-243): o Facebook traz o id no endereço; o Instagram não (usa um código curto), e o dono
 * cola o id à parte. Nada aqui chama a Meta.
 */
import { describe, expect, it } from 'vitest';
import { isLinkable, parsePostLink } from '@/lib/social';
import { productSummary } from './components/support';

describe('parsePostLink', () => {
  it('um id puro passa como está, com ou sem o _ da Página', () => {
    expect(parsePostLink(' 17895695668004550 ')).toEqual({
      platform: null,
      postId: '17895695668004550',
      url: null,
    });
    expect(parsePostLink('1234567890_9876543210').postId).toBe('1234567890_9876543210');
  });

  it('o link do Instagram diz a plataforma, mas não traz o id', () => {
    expect(parsePostLink('https://www.instagram.com/reel/C9xYz_AbCdE/?igsh=abc')).toEqual({
      platform: 'instagram',
      postId: null,
      url: 'https://www.instagram.com/reel/C9xYz_AbCdE/?igsh=abc',
    });
  });

  it.each([
    ['https://www.facebook.com/homefy/posts/1234567890123', '1234567890123'],
    ['https://www.facebook.com/reel/987654321012345', '987654321012345'],
    ['https://m.facebook.com/homefy/videos/555666777888/', '555666777888'],
    ['https://www.facebook.com/permalink.php?story_fbid=112233445566&id=99', '112233445566'],
    ['https://www.facebook.com/watch/?v=445566778899', '445566778899'],
  ])('o link do Facebook traz o id: %s', (link, id) => {
    expect(parsePostLink(link)).toMatchObject({ platform: 'facebook', postId: id });
  });

  it('o post do Facebook com id novo (pfbid) fica sem id, e o dono cola à parte', () => {
    expect(parsePostLink('https://www.facebook.com/homefy/posts/pfbid02abcDEF')).toMatchObject({
      platform: 'facebook',
      postId: null,
    });
  });

  it('o que não é da Meta, não é https ou não é link fica vazio', () => {
    const empty = { platform: null, postId: null, url: null };
    expect(parsePostLink('https://example.com/posts/123')).toEqual(empty);
    expect(parsePostLink('http://www.facebook.com/reel/123')).toEqual(empty);
    expect(parsePostLink('javascript:alert(1)')).toEqual(empty);
    expect(parsePostLink('quero')).toEqual(empty);
    expect(parsePostLink('')).toEqual(empty);
  });
});

describe('isLinkable', () => {
  it('só produto ativo na loja, com endereço e não removido', () => {
    expect(isLinkable(productSummary())).toBe(true);
    expect(isLinkable(productSummary({ shopifyStatus: 'DRAFT' }))).toBe(false);
    expect(isLinkable(productSummary({ shopifyStatus: null }))).toBe(false);
    expect(isLinkable(productSummary({ handle: null }))).toBe(false);
    expect(isLinkable(productSummary({ removed: true }))).toBe(false);
  });
});
