/**
 * A "porta" entre o Jarvis e a Alfred: um repassador TCP que o teste corta e religa. É a queda de rede entre as duas
 * camadas (ou a Alfred reiniciando): as conexões abertas, como o SSE, morrem na hora e as novas são recusadas, e o
 * Jarvis precisa reagir como reage em produção. O `global-setup` hospeda a porta e um controle HTTP mínimo; os
 * testes (outro processo) falam com o controle por `partition()` e `heal()`.
 */
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import net from 'node:net';
import { startApi, stopApi } from './compose';
import { COMPOSE, GATE_CONTROL_PORT, GATE_PORT } from './env';

const LOOPBACK = '127.0.0.1';

class Gate {
  #server: net.Server | null = null;
  readonly #sockets = new Set<net.Socket>();

  constructor(private readonly targetPort: number) {}

  async open(): Promise<void> {
    if (this.#server) return;
    const server = net.createServer((client) => {
      const upstream = net.connect(this.targetPort, LOOPBACK);
      this.#sockets.add(client);
      this.#sockets.add(upstream);
      const drop = (): void => {
        client.destroy();
        upstream.destroy();
        this.#sockets.delete(client);
        this.#sockets.delete(upstream);
      };
      client.pipe(upstream);
      upstream.pipe(client);
      for (const socket of [client, upstream]) socket.on('error', drop).on('close', drop);
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(GATE_PORT, LOOPBACK, resolve);
    });
    this.#server = server;
  }

  /** Corta as conexões abertas e deixa de aceitar novas (quem tentar recebe "conexão recusada"). */
  async close(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    for (const socket of this.#sockets) socket.destroy();
    this.#sockets.clear();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export interface RunningGate {
  stop(): Promise<void>;
}

/** Sobe a porta (aberta) e o controle. Chamado pelo `global-setup`, que fica vivo durante todos os testes. */
export async function startGate(alfredPort: number): Promise<RunningGate> {
  const gate = new Gate(alfredPort);
  await gate.open();
  const control: HttpServer = createHttpServer((request, response) => {
    const action = request.method === 'POST' ? request.url : undefined;
    const work =
      action === '/sever' ? gate.close() : action === '/restore' ? gate.open() : undefined;
    if (!work) {
      response.writeHead(404).end();
      return;
    }
    work.then(
      () => response.writeHead(204).end(),
      () => response.writeHead(500).end(),
    );
  });
  await new Promise<void>((resolve) => control.listen(GATE_CONTROL_PORT, LOOPBACK, resolve));
  return {
    async stop() {
      await new Promise<void>((resolve) => control.close(() => resolve()));
      await gate.close();
    },
  };
}

async function command(action: 'sever' | 'restore'): Promise<void> {
  const response = await fetch(`http://${LOOPBACK}:${GATE_CONTROL_PORT}/${action}`, {
    method: 'POST',
  });
  if (response.status !== 204) throw new Error(`o controle da porta respondeu ${response.status}`);
}

/**
 * A Alfred some do caminho do Jarvis: o fluxo ao vivo cai e novas conexões falham. Na pilha nativa é a "porta" que se
 * fecha; na pilha de imagens é o contêiner da API que para de verdade.
 */
export const partition = (): Promise<void> => (COMPOSE ? stopApi() : command('sever'));
/** A Alfred volta. */
export const heal = (): Promise<void> => (COMPOSE ? startApi() : command('restore'));
