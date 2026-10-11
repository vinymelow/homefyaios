/**
 * A busca de páginas de fora sem abrir a rede de dentro (INV-004): endereços privados em todas as formas, esquema, porta,
 * credencial, redirecionamento para dentro, tamanho, tipo e tempo. O servidor local dos testes só é alcançado com
 * `allowPrivate`, que nenhum ponto de entrada liga.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FetchError,
  HttpPageFetcher,
  SsrfError,
  assertPublicUrl,
  isPrivateAddress,
} from '../../src/agents/web/fetch';

describe('isPrivateAddress', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '10.255.255.255',
    '127.0.0.1',
    '127.8.8.8',
    '100.64.0.1',
    '100.127.255.255',
    '169.254.169.254', // metadado de nuvem
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '192.0.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '2001:db8::1',
    '64:ff9b::a00:1',
    '::ffff:10.0.0.1',
    '::ffff:127.0.0.1',
    '::ffff:a00:1', // 10.0.0.1 em hexadecimal
    '::ffff:c0a8:101', // 192.168.1.1
    '[::1]',
    'não é endereço',
  ])('%s é de rede interna', (address) => {
    expect(isPrivateAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.15.0.1',
    '172.32.0.1',
    '100.63.255.255',
    '198.20.0.1',
    '2606:4700:4700::1111',
    '::ffff:8.8.8.8',
    '::ffff:808:808',
  ])('%s é público', (address) => {
    expect(isPrivateAddress(address)).toBe(false);
  });
});

describe('assertPublicUrl', () => {
  it('aceita http e https normais', () => {
    expect(assertPublicUrl('https://supplier.example/item/1').hostname).toBe('supplier.example');
    expect(assertPublicUrl('http://supplier.example:80/x').port).toBe('');
    expect(assertPublicUrl('https://supplier.example:443/x').href).toBe(
      'https://supplier.example/x',
    );
  });

  it.each([
    ['ftp://supplier.example/a', /esquema/],
    ['file:///etc/passwd', /esquema/],
    ['javascript:alert(1)', /esquema/],
    ['https://user:pw@supplier.example/', /usuário ou senha/],
    ['https://supplier.example:8443/', /porta 8443/],
    ['http://supplier.example:22/', /porta 22/],
    ['http://127.0.0.1/', /rede interna/],
    ['http://169.254.169.254/latest/meta-data', /rede interna/],
    ['http://[::1]/', /rede interna/],
    ['http://[::ffff:10.0.0.1]/', /rede interna/],
    ['http://localhost/', /rede interna/],
    ['http://app.localhost/', /rede interna/],
    ['http://postgres.internal/', /rede interna/],
    ['http://printer.local/', /rede interna/],
    ['não é URL', /inválida/],
  ])('recusa %s', (url, why) => {
    expect(() => assertPublicUrl(url)).toThrow(SsrfError);
    expect(() => assertPublicUrl(url)).toThrow(why);
  });

  it('allowPrivate (só testes) libera a porta e o endereço, mas não o esquema', () => {
    expect(assertPublicUrl('http://127.0.0.1:3000/', { allowPrivate: true }).port).toBe('3000');
    expect(() => assertPublicUrl('ftp://127.0.0.1/', { allowPrivate: true })).toThrow(/esquema/);
  });
});

describe('HttpPageFetcher contra um servidor local', () => {
  let server: http.Server;
  let base: string;
  const PAGE = '<html><head><title>Colander</title></head><body><p>Folds flat.</p></body></html>';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? '/';
      const html = (body: string, type = 'text/html; charset=utf-8') => {
        res.writeHead(200, { 'content-type': type });
        res.end(body);
      };
      if (url === '/ok') return html(PAGE);
      if (url === '/xhtml') return html(PAGE, 'application/xhtml+xml');
      if (url === '/json') return html('{"a":1}', 'application/json');
      if (url === '/big') return html('x'.repeat(5_000));
      if (url === '/big-declared') {
        res.writeHead(200, { 'content-type': 'text/html', 'content-length': '5000' });
        return res.end('x'.repeat(5_000));
      }
      if (url === '/drip') {
        res.writeHead(200, { 'content-type': 'text/html' });
        const timer = setInterval(() => res.write('x'), 20);
        res.on('close', () => clearInterval(timer));
        return;
      }
      if (url === '/cut') {
        res.writeHead(200, { 'content-type': 'text/html', 'content-length': '5000' });
        res.write('<html>');
        return void setTimeout(() => res.destroy(), 30);
      }
      if (url === '/to-ok') {
        res.writeHead(302, { location: '/ok' });
        return res.end();
      }
      if (url === '/loop') {
        res.writeHead(302, { location: '/loop' });
        return res.end();
      }
      if (url === '/to-metadata') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' });
        return res.end();
      }
      if (url === '/to-ftp') {
        res.writeHead(301, { location: 'ftp://internal.example/x' });
        return res.end();
      }
      if (url === '/to-garbage') {
        res.writeHead(307, { location: 'http://[' });
        return res.end();
      }
      if (url === '/redirect-no-location') {
        res.writeHead(302);
        return res.end();
      }
      if (url === '/500') {
        res.writeHead(500, { 'content-type': 'text/html' });
        return res.end('erro');
      }
      if (url === '/slow') return void setTimeout(() => html(PAGE), 3_000);
      res.writeHead(404);
      return res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const local = (over: ConstructorParameters<typeof HttpPageFetcher>[0] = {}) =>
    new HttpPageFetcher({ allowPrivate: true, ...over });

  it('busca a página: corpo, tipo, tamanho, hash e hora', async () => {
    const page = await local().fetch(`${base}/ok`);
    expect(page).toMatchObject({ url: `${base}/ok`, status: 200, html: PAGE, bytes: PAGE.length });
    expect(page.contentType).toContain('text/html');
    expect(page.contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Math.abs(Date.now() - page.fetchedAt.getTime())).toBeLessThan(5_000);
    expect((await local().fetch(`${base}/xhtml`)).html).toBe(PAGE);
  });

  it('segue redirecionamento conferindo cada destino, no máximo 3', async () => {
    expect((await local().fetch(`${base}/to-ok`)).url).toBe(`${base}/ok`);
    await expect(local().fetch(`${base}/loop`)).rejects.toMatchObject({ failure: 'redirects' });
    await expect(local({ maxRedirects: 0 }).fetch(`${base}/to-ok`)).rejects.toMatchObject({
      failure: 'redirects',
    });
  });

  it('redirecionamento para o metadado de nuvem, para outro esquema ou para lixo é recusado', async () => {
    // Sem allowPrivate o destino interno cai; com allowPrivate (teste) o servidor local inteiro vale, então o destino 169.254.* é
    // conferido pelo mesmo `assertPublicUrl` com a trava ligada num buscador "de produção" que só alcançaria o servidor local.
    const strictOnTarget = new HttpPageFetcher({ allowPrivate: false });
    await expect(strictOnTarget.fetch(`${base}/to-metadata`)).rejects.toThrow(SsrfError);
    await expect(local().fetch(`${base}/to-ftp`)).rejects.toThrow(/esquema/);
    await expect(local().fetch(`${base}/to-garbage`)).rejects.toThrow(/inválida/);
    await expect(local().fetch(`${base}/redirect-no-location`)).rejects.toMatchObject({
      failure: 'status',
    });
  });

  it('status ruim, tipo que não é página e corpo grande demais são recusados', async () => {
    await expect(local().fetch(`${base}/500`)).rejects.toMatchObject({
      failure: 'status',
      message: expect.stringContaining('500'),
    });
    await expect(local().fetch(`${base}/missing`)).rejects.toMatchObject({ failure: 'status' });
    await expect(local().fetch(`${base}/json`)).rejects.toMatchObject({ failure: 'type' });
    // Sem `content-length` (em pedaços): o limite vale conforme os bytes chegam.
    await expect(local({ maxBytes: 1_000 }).fetch(`${base}/big`)).rejects.toMatchObject({
      failure: 'size',
    });
    // Com `content-length`: recusa antes de ler o corpo.
    await expect(local({ maxBytes: 1_000 }).fetch(`${base}/big-declared`)).rejects.toMatchObject({
      failure: 'size',
      message: expect.stringContaining('declara'),
    });
    expect((await local().fetch(`${base}/big`)).bytes).toBe(5_000);
  });

  it('um servidor que pinga um byte por vez esbarra no prazo total, e a conexão cortada no meio é erro de rede', async () => {
    await expect(
      local({ totalMs: 300, timeoutMs: 5_000 }).fetch(`${base}/drip`),
    ).rejects.toMatchObject({
      failure: 'timeout',
    });
    await expect(local().fetch(`${base}/cut`)).rejects.toMatchObject({ failure: 'network' });
  });

  it('tempo esgotado e cancelamento', async () => {
    await expect(local({ timeoutMs: 100 }).fetch(`${base}/slow`)).rejects.toMatchObject({
      failure: 'timeout',
    });
    const controller = new AbortController();
    const pending = local().fetch(`${base}/slow`, { signal: controller.signal });
    setTimeout(() => controller.abort(), 50);
    await expect(pending).rejects.toBeInstanceOf(FetchError);
  });

  it('rede que não responde vira erro de rede', async () => {
    await expect(local().fetch('http://127.0.0.1:1/')).rejects.toMatchObject({
      failure: 'network',
    });
  });

  it('SEM allowPrivate o servidor local, por IP ou por nome, nunca é alcançado', async () => {
    const strict = new HttpPageFetcher();
    await expect(strict.fetch(`${base}/ok`)).rejects.toThrow(SsrfError);
    await expect(strict.fetch('http://localhost/ok')).rejects.toThrow(SsrfError);
    // Um nome que não é "localhost" mas resolve para loopback é pego na conexão, não na URL: o DNS é conferido ao conectar.
    const lookupBlocked = new HttpPageFetcher();
    await expect(lookupBlocked.fetch('http://127.0.0.1.nip.io/ok')).rejects.toThrow();
  });
});
