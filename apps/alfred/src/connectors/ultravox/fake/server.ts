/**
 * A Ultravox FALSA (ADR-040 ponto 8; mesmo desenho do ADR-037): o estado e a lógica, sem rede. O `alfred-api` a usa DENTRO do
 * processo nos testes; o serviço `fake-ultravox` (`service.ts`) a põe atrás de HTTP para a pilha de ponta a ponta.
 *
 * Faz o que a Ultravox faz do ponto de vista do Alfred: confere o corpo de `POST /api/calls` contra o schema fixado (o que o
 * Alfred envia é exatamente o que está em `call-request.ts`), guarda a chamada com as definições das ferramentas e os tokens, e
 * devolve um `joinUrl` com o esquema `fake:`, que só o transporte falso do navegador entende. E faz o papel do MODELO: `invokeTool`
 * chama a ferramenta pelo endereço, pelo método e com o cabeçalho que a DEFINIÇÃO manda e o token que a chamada entregou, para
 * provar a fiação de ponta a ponta (a definição, o cabeçalho, o token, a rota).
 *
 * Só em desenvolvimento e teste (INV-013): nenhuma chave de verdade passa por aqui.
 */
import { randomUUID } from 'node:crypto';
import { UltravoxCallRequest, type UltravoxHttpTool } from '../call-request';
import type { CallOptions, CreatedCall, UltravoxClient } from '../client';
import { reasonForStatus, UltravoxError } from '../errors';
import type { FetchApi } from '../transport';

export interface FakeCall {
  callId: string;
  joinUrl: string;
  request: UltravoxCallRequest;
  createdAt: Date;
}

export interface ToolInvocation {
  /** O que o Alfred respondeu à ferramenta. */
  status: number;
  body: unknown;
  /** Para onde a Ultravox (falsa) chamou e com qual cabeçalho: o que a definição da ferramenta mandou. */
  url: string;
  authHeader: { name: string; sent: boolean };
}

/** A próxima criação de chamada falha, como a Ultravox falharia. */
export interface FakeFault {
  kind: 'http' | 'network' | 'bad_body';
  status?: number;
  times: number;
}

export class FakeUltravox implements UltravoxClient {
  readonly mode = 'fake' as const;
  readonly calls = new Map<string, FakeCall>();
  #faults: FakeFault[] = [];

  /** Programa falhas para as próximas criações (`times` vezes cada). */
  injectFault(fault: Omit<FakeFault, 'times'> & { times?: number }): void {
    this.#faults.push({ ...fault, times: fault.times ?? 1 });
  }

  reset(): void {
    this.calls.clear();
    this.#faults = [];
  }

  async createCall(request: UltravoxCallRequest, _options: CallOptions = {}): Promise<CreatedCall> {
    const fault = this.#faults[0];
    if (fault) {
      fault.times -= 1;
      if (fault.times <= 0) this.#faults.shift();
      if (fault.kind === 'network') {
        throw new UltravoxError('network', 'a Ultravox falsa derrubou a conexão', {
          retryable: true,
        });
      }
      if (fault.kind === 'http') {
        const status = fault.status ?? 503;
        const reason = reasonForStatus(status);
        throw new UltravoxError(reason, 'a Ultravox falsa respondeu com erro', {
          status,
          retryable: reason === 'unavailable',
        });
      }
      throw new UltravoxError('bad_response', 'a Ultravox falsa respondeu fora do contrato');
    }
    const parsed = UltravoxCallRequest.safeParse(request);
    if (!parsed.success) {
      throw new UltravoxError('rejected', 'a Ultravox falsa recusou o corpo da chamada', {
        status: 400,
      });
    }
    const callId = `fake-call-${randomUUID()}`;
    const call: FakeCall = {
      callId,
      joinUrl: `fake:${callId}`,
      request: parsed.data,
      createdAt: new Date(),
    };
    this.calls.set(callId, call);
    return { callId, joinUrl: call.joinUrl };
  }

  /**
   * O modelo "chamou a ferramenta": POST no endereço que a definição manda, com o cabeçalho que o requisito pede e o token que a
   * chamada entregou. `omitAuth` simula uma chamada sem o cabeçalho; `token` põe outro valor (a chamada de outra conversa).
   */
  async invokeTool(
    callId: string,
    toolName: string,
    args: unknown,
    options: { fetch: FetchApi; omitAuth?: boolean; token?: string },
  ): Promise<ToolInvocation> {
    const call = this.calls.get(callId);
    if (!call)
      throw new UltravoxError('rejected', 'chamada desconhecida na Ultravox falsa', {
        status: 404,
      });
    const selected = call.request.selectedTools.find(
      (tool): tool is UltravoxHttpTool =>
        tool.temporaryTool.modelToolName === toolName && 'http' in tool.temporaryTool,
    );
    if (!selected) {
      // Inclui as ferramentas de CLIENTE: quem as executa é o navegador, não a Ultravox.
      throw new UltravoxError('rejected', 'ferramenta de servidor desconhecida nesta chamada', {
        status: 404,
      });
    }
    const tool = selected.temporaryTool;
    const requirement = tool.requirements.httpSecurityOptions.options[0]?.requirements ?? {};
    const [requirementName, requirementDef] = Object.entries(requirement)[0] ?? [];
    const headerName = requirementDef?.headerApiKey.name ?? '';
    const token =
      options.token ?? (requirementName ? selected.authTokens[requirementName] : undefined);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const sendAuth = !options.omitAuth && headerName !== '' && token !== undefined;
    if (sendAuth) headers[headerName] = token;
    const response = await options.fetch(tool.http.baseUrlPattern, {
      method: tool.http.httpMethod,
      headers,
      body: JSON.stringify(args ?? {}),
    });
    const text = await response.text();
    let body: unknown = text;
    try {
      body = text === '' ? null : JSON.parse(text);
    } catch {
      /* texto puro */
    }
    return {
      status: response.status,
      body,
      url: tool.http.baseUrlPattern,
      authHeader: { name: headerName, sent: sendAuth },
    };
  }
}
