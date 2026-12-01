/* global self, caches */
/* Service worker do app instalado (ADR-065). Faz UMA coisa: se a rede falhar ao ABRIR uma página, mostra a tela "sem conexão".
 *
 * O que ele NUNCA faz (INV-004, INV-011, IMPLEMENTATION.md §12.5):
 *  - não guarda dado da operação, resposta da API nem página (nada fica no aparelho depois de sair da conta);
 *  - não toca em `/api` nem `/auth` (o SSE, as decisões e o login passam direto pela rede);
 *  - não enfileira nem reenvia nada: uma aprovação sem conexão simplesmente não acontece.
 * Só atende navegações GET. Todo o resto passa sem o worker saber. */
const CACHE = 'jarvis-offline-v1';
const OFFLINE_URL = '/offline.html';
const SHELL = [OFFLINE_URL, '/offline.css', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) return;
  event.respondWith(
    fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) ?? Response.error()),
  );
});
