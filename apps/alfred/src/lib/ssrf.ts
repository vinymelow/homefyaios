/**
 * Defesa contra SSRF, compartilhada por tudo o que baixa algo de uma URL que veio de FORA (INV-004): a página de um fornecedor (agentes) e
 * o vídeo que o provedor devolve (X5). O processo roda numa rede com o banco e outros serviços: uma URL que o modelo, a página ou o
 * provedor ofereça NUNCA pode chegar a eles. O endereço é conferido NA CONEXÃO (`guardedLookup`), então reapontar o DNS entre a conferência
 * e a conexão (DNS rebinding) não funciona.
 */
import dns from 'node:dns';
import net from 'node:net';

export class SsrfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SsrfError';
  }
}

// --- Endereços ---------------------------------------------------------------------------------------------

const v4 = (ip: string): number[] => ip.split('.').map(Number);

function privateV4(ip: string): boolean {
  const [a, b] = v4(ip) as [number, number, number, number];
  return (
    a === 0 || // "esta rede"
    a === 10 ||
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local e metadado de nuvem
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) || // protocolo IETF e documentação
    (a === 198 && (b === 18 || b === 19)) || // teste de desempenho
    a >= 224 // multicast, reservado e broadcast
  );
}

/** É um endereço que nunca deve ser alcançado a partir de uma URL vinda de fora? */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  const kind = net.isIP(ip);
  if (kind === 4) return privateV4(ip);
  if (kind !== 6) return true; // não é endereço: na dúvida, recusa
  // IPv6 mapeado em IPv4 (::ffff:10.0.0.1 ou ::ffff:a00:1): vale o endereço IPv4 de dentro.
  const mapped = /^(?:0{0,4}:){0,5}ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (mapped) return privateV4(mapped[1] as string);
  const hex = /^(?:0{0,4}:){0,5}ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
  if (hex) {
    const hi = parseInt(hex[1] as string, 16);
    const lo = parseInt(hex[2] as string, 16);
    return privateV4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  const groups = ip.split(':');
  const first = parseInt(groups[0] || '0', 16);
  return (
    ip === '::' ||
    ip === '::1' ||
    (first & 0xfe00) === 0xfc00 || // fc00::/7 (única local)
    (first & 0xffc0) === 0xfe80 || // fe80::/10 (link-local)
    (first & 0xff00) === 0xff00 || // ff00::/8 (multicast)
    ip.startsWith('2001:db8') || // documentação
    ip.startsWith('64:ff9b') // NAT64 (alcança IPv4 de dentro)
  );
}

/** A URL em si: esquema, porta, credencial e endereço literal. O nome de domínio é conferido na conexão. */
export function assertPublicUrl(raw: string, options: { allowPrivate?: boolean } = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfError('URL inválida');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SsrfError(`esquema ${url.protocol} não é permitido (só http e https)`);
  }
  if (url.username !== '' || url.password !== '')
    throw new SsrfError('URL com usuário ou senha não é permitida');
  if (!options.allowPrivate) {
    const port = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port;
    if (port !== '80' && port !== '443')
      throw new SsrfError(`porta ${port} não é permitida (só 80 e 443)`);
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) !== 0 && isPrivateAddress(host))
      throw new SsrfError(`endereço ${host} é de rede interna`);
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.internal') ||
      host.endsWith('.local')
    ) {
      throw new SsrfError(`o nome ${host} é de rede interna`);
    }
  }
  return url;
}

/**
 * A função `lookup` da conexão: resolve o nome AQUI e recusa o que resolver para endereço de rede interna. `allowPrivate` existe SÓ para
 * servidor local de teste e para os serviços falsos (INV-013): nenhum ponto de entrada de produção o liga.
 */
export function guardedLookup(allowPrivate: boolean): net.LookupFunction {
  return (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error, '', 4);
      const list = addresses as dns.LookupAddress[];
      const bad = allowPrivate ? undefined : list.find((a) => isPrivateAddress(a.address));
      if (bad)
        return callback(
          new SsrfError(`${hostname} resolve para ${bad.address}, de rede interna`),
          '',
          4,
        );
      if (options.all) return callback(null, list as never, undefined as never);
      const first = list[0] as dns.LookupAddress;
      return callback(null, first.address, first.family);
    });
  };
}
