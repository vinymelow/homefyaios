// @vitest-environment jsdom
/**
 * O documento do `srcdoc` da pré-visualização: o HTML vem de conteúdo de fora e roda isolado. INV-004: imagens viram quadros
 * com o texto alternativo (o Jarvis não carrega conteúdo de terceiros) e links perdem o destino.
 */
import { describe, expect, it } from 'vitest';
import { PREVIEW_WIDTHS, previewDocument } from '../lib/page-preview';

const body = (doc: string) => new DOMParser().parseFromString(doc, 'text/html');

describe('previewDocument (o srcdoc da pré-visualização, §12.4)', () => {
  it('as três larguras da Especificação', () => {
    expect([...PREVIEW_WIDTHS]).toEqual([375, 768, 1280]);
  });

  it('é um documento completo com a folha de estilo da mesma origem (o srcdoc herda a CSP da página)', () => {
    const doc = body(previewDocument('<h2>Título</h2><p>Texto</p>'));
    expect(doc.documentElement.getAttribute('lang')).toBe('en');
    expect(doc.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe(
      '/page-preview.css',
    );
    expect(doc.querySelector('style')).toBeNull(); // <style> embutido seria barrado pela CSP
    expect(doc.querySelector('main.page h2')?.textContent).toBe('Título');
    expect(doc.querySelector('script')).toBeNull();
  });

  it('imagens viram um quadro com o texto alternativo: o Jarvis não carrega conteúdo de terceiros', () => {
    const doc = body(
      previewDocument(
        '<img src="https://cdn.example/a.jpg" srcset="x 2x" alt="Organizador aberto">',
      ),
    );
    expect(doc.querySelector('img')).toBeNull();
    const placeholder = doc.querySelector('.img-ph');
    expect(placeholder?.getAttribute('role')).toBe('img');
    expect(placeholder?.getAttribute('aria-label')).toBe('Organizador aberto');
    expect(placeholder?.textContent).toBe('Organizador aberto');
    expect(doc.documentElement.outerHTML).not.toContain('cdn.example');
  });

  it('imagem sem texto alternativo diz isso', () => {
    const doc = body(previewDocument('<img src="https://cdn.example/a.jpg">'));
    expect(doc.querySelector('.img-ph')?.textContent).toBe('(imagem sem texto alternativo)');
  });

  it('links perdem o destino: clicar não leva a lugar nenhum de dentro da pré-visualização', () => {
    const doc = body(
      previewDocument('<p><a href="https://evil.example" target="_blank">comprar</a></p>'),
    );
    const link = doc.querySelector('a');
    expect(link?.textContent).toBe('comprar');
    expect(link?.hasAttribute('href')).toBe(false);
    expect(link?.hasAttribute('target')).toBe(false);
  });

  it('mantém a estrutura: títulos, listas e a ordem', () => {
    const doc = body(
      previewDocument(
        '<h2>A</h2><ul><li>um</li><li>dois</li></ul><details><summary>P?</summary>R.</details>',
      ),
    );
    expect([...doc.querySelectorAll('main > *')].map((e) => e.tagName)).toEqual([
      'H2',
      'UL',
      'DETAILS',
    ]);
  });
});
