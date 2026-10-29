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

  constructor(private targetPort: number) {}

  /** Passa a levar as conexões NOVAS para outra Alfred (a pilha nova do T-1118); as abertas caem, como numa troca de servidor. */
  retarget(port: number): void {
    this.targetPort = port;
    for (const socket of this.#sockets) socket.destroy();
    this.#sockets.clear();
  }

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
    const target = /^\/target\/(\d{2,5})$/.exec(action ?? '');
    const work =
      action === '/sever'
        ? gate.close()
        : action === '/restore'
          ? gate.open()
          : action === '/target/default'
            ? Promise.resolve(gate.retarget(alfredPort))
            : target
              ? Promise.resolve(gate.retarget(Number(target[1])))
              : undefined;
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

async function command(action: 'sever' | 'restore' | `target/${string}`): Promise<void> {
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

/**
 * O Jarvis passa a enxergar OUTRA Alfred (a pilha nova sem credencial do T-1118, num banco novo) pela mesma porta: assim a pilha nova usa o MESMO
 * build do Jarvis. Só na pilha nativa. `null` volta para a Alfred da pilha principal.
 */
export const pointJarvisAt = (port: number | null): Promise<void> =>
  command(port === null ? 'target/default' : `target/${port}`);
