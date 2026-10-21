/**
 * O contrato fixado do conector da Meta (M6; ADR-047 ponto 3; INV-007): o `tools.lock.json` versionado é exatamente o que o catálogo de
 * ferramentas do código produz (mudar uma ferramenta sem regenerar o lock falha aqui), e ferramenta mudada, removida ou com esquema novo
 * desliga o lado afetado. O falso fala o MCP de verdade, então o mesmo cliente roda contra ele.
 */
import { describe, expect, it } from 'vitest';
import { FakeMeta, inProcessMetaFetch } from '../../src/connectors/meta/fake/server';
import { LockGate, TOOL_LOCK } from '../../src/connectors/meta/lock';
import { McpClient, type FetchApi } from '../../src/connectors/meta/mcp';
import {
  META_TOOL_LIST,
  canonicalJson,
  checkLock,
  expectedLock,
  schemaHash,
} from '../../src/connectors/meta/tools';
import { META_MCP_PROTOCOL_VERSION } from '../../src/connectors/meta/version';
import { FAKE_META_READER_TOKEN, FAKE_META_WRITER_TOKEN } from '../../src/connectors/meta/version';

const clientFor = (fake: FakeMeta, token: string = FAKE_META_WRITER_TOKEN) =>
  new McpClient({
    baseUrl: 'http://fake-meta.internal',
    token,
    fetch: inProcessMetaFetch(fake) as FetchApi,
  });

describe('tools.lock.json', () => {
  it('é igual ao que o catálogo de ferramentas produz, mantendo `verified` e `source` do arquivo', () => {
    const expected = expectedLock({
      verified: TOOL_LOCK.verified,
      source: TOOL_LOCK.source,
      protocolVersion: META_MCP_PROTOCOL_VERSION,
    });
    expect(TOOL_LOCK).toEqual(expected);
  });

  it('nasce NÃO verificado: nunca foi conferido contra a Meta de verdade (portão P1)', () => {
    expect(TOOL_LOCK.verified).toBe(false);
    expect(TOOL_LOCK.source).toBe('docs');
  });

  it('cobre as 8 ferramentas: 3 de leitura e 5 de escrita, e nenhuma ferramenta de criação aceita outro estado que PAUSED', () => {
    const access = Object.values(TOOL_LOCK.tools).map((t) => t.access);
    expect(access.filter((a) => a === 'read')).toHaveLength(3);
    expect(access.filter((a) => a === 'write')).toHaveLength(5);
    for (const name of ['create_campaign', 'create_ad_set', 'create_ad']) {
      const spec = META_TOOL_LIST.find((t) => t.name === name)!;
      expect(spec.inputSchema.properties.status).toEqual({ type: 'string', enum: ['PAUSED'] });
      expect(spec.inputSchema.required).toContain('status');
    }
  });

  it('o hash não depende da ordem das chaves do esquema', () => {
    expect(schemaHash({ a: 1, b: { c: 2, d: 3 } })).toBe(schemaHash({ b: { d: 3, c: 2 }, a: 1 }));
    expect(canonicalJson({ b: 1, a: [2, { z: 1, y: 2 }] })).toBe('{"a":[2,{"y":2,"z":1}],"b":1}');
  });
});

describe('checkLock', () => {
  const listed = META_TOOL_LIST.map((t) => ({ name: t.name, inputSchema: t.inputSchema }));

  it('bate com o que o servidor lista', () => {
    expect(checkLock(TOOL_LOCK, listed, 'read')).toEqual({ ok: true, problems: [] });
    expect(checkLock(TOOL_LOCK, listed, 'write')).toEqual({ ok: true, problems: [] });
  });

  it('esquema mudado ou ferramenta sumida: diz qual, só do lado pedido', () => {
    const changed = listed.map((t) =>
      t.name === 'create_ad' ? { ...t, inputSchema: { type: 'object', properties: {} } } : t,
    );
    expect(checkLock(TOOL_LOCK, changed, 'write').problems).toEqual([
      'o esquema da ferramenta create_ad mudou',
    ]);
    expect(checkLock(TOOL_LOCK, changed, 'read').ok).toBe(true);
    const missing = listed.filter((t) => t.name !== 'get_insights');
    expect(checkLock(TOOL_LOCK, missing, 'read').problems).toEqual([
      'a ferramenta get_insights sumiu do servidor',
    ]);
  });

  it('ferramenta a mais no servidor não é problema', () => {
    expect(checkLock(TOOL_LOCK, [...listed, { name: 'nova', inputSchema: {} }], 'write').ok).toBe(
      true,
    );
  });
});

describe('LockGate contra o falso', () => {
  it('passa quando o falso lista o que o lock espera', async () => {
    const fake = new FakeMeta();
    const gate = new LockGate({ client: clientFor(fake), access: 'write', mode: 'fake' });
    await expect(gate.ensure()).resolves.toBeUndefined();
  });

  it('esquema de ferramenta mudado: desliga com tool_drift e avisa uma vez (onDrift)', async () => {
    const fake = new FakeMeta();
    fake.driftTool('create_campaign', {
      type: 'object',
      properties: {},
      additionalProperties: true,
    });
    let now = 0;
    const gate = new LockGate({
      client: clientFor(fake),
      access: 'write',
      mode: 'fake',
      now: () => now,
    });
    const drifts: string[][] = [];
    gate.onDrift = (p) => drifts.push(p);
    await expect(gate.ensure()).rejects.toMatchObject({ reason: 'tool_drift' });
    await expect(gate.ensure()).rejects.toMatchObject({ reason: 'tool_drift' });
    expect(drifts).toEqual([['o esquema da ferramenta create_campaign mudou']]);
    // Depois do prazo a trava reconfere e, corrigido o servidor, volta a abrir.
    fake.driftTool(
      'create_campaign',
      META_TOOL_LIST.find((t) => t.name === 'create_campaign')!.inputSchema,
    );
    now += 61_000;
    await expect(gate.ensure()).resolves.toBeUndefined();
  });

  it('ferramenta de ESCRITA mudada não desliga a LEITURA, e o contrário também', async () => {
    const fake = new FakeMeta();
    fake.driftTool('create_ad', null);
    const reader = new LockGate({
      client: clientFor(fake, FAKE_META_READER_TOKEN),
      access: 'read',
      mode: 'fake',
    });
    await expect(reader.ensure()).resolves.toBeUndefined();
    const writer = new LockGate({ client: clientFor(fake), access: 'write', mode: 'fake' });
    await expect(writer.ensure()).rejects.toMatchObject({ reason: 'tool_drift' });
  });

  it('modo real com lock não verificado recusa as escritas (e só elas)', async () => {
    const fake = new FakeMeta();
    const write = new LockGate({ client: clientFor(fake), access: 'write', mode: 'real' });
    await expect(write.ensure()).rejects.toMatchObject({ reason: 'lock_unverified' });
    const read = new LockGate({
      client: clientFor(fake, FAKE_META_READER_TOKEN),
      access: 'read',
      mode: 'real',
    });
    await expect(read.ensure()).resolves.toBeUndefined();
    const verified = new LockGate({
      client: clientFor(fake),
      access: 'write',
      mode: 'real',
      lock: { ...TOOL_LOCK, verified: true },
    });
    await expect(verified.ensure()).resolves.toBeUndefined();
  });
});
