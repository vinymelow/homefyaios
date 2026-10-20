// Testes dos DADOS do Painel Homefy (docs/painel/*.json): cada cartão tem departamento, cada porta pertence a um só departamento e nada que não deve
// ir para o repositório (o nome do empregador do dono) aparece. Sem navegador: roda na CI com `pnpm test:painel`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const here = new URL('./', import.meta.url);
const raw = (f) => readFileSync(new URL(f, here), 'utf8');
const read = (f) => JSON.parse(raw(f));
const decisions = read('decisions.json');
const pipeline = read('pipeline.json');
const depts = pipeline.departments;
const iconNames = [...raw('src/00-core.js').matchAll(/^  ([a-z]+): \[\[/gm)].map((m) => m[1]);

test('departamentos: ids únicos, ordem 1 a n, ícone que existe e fases que existem', () => {
  assert.ok(depts.length >= 8);
  assert.equal(new Set(depts.map((d) => d.id)).size, depts.length, 'ids repetidos');
  assert.deepEqual(depts.map((d) => d.n), depts.map((_, i) => i + 1), 'a ordem é a dos sete passos, sem buraco');
  const phases = new Set(pipeline.phases.map((p) => p.n));
  for (const d of depts) {
    for (const k of ['name', 'short', 'goal']) assert.ok(typeof d[k] === 'string' && d[k].length > 3, d.id + '.' + k);
    assert.ok(iconNames.includes(d.icon), `${d.id}: o ícone "${d.icon}" não existe em src/00-core.js (${iconNames.join(', ')})`);
    assert.ok(d.phase === null || phases.has(d.phase), `${d.id}: fase ${d.phase} não existe`);
    assert.ok(Array.isArray(d.agents) && Array.isArray(d.gates));
  }
});

test('cada porta de aprovação pertence a exatamente um departamento', () => {
  for (const g of pipeline.gates) {
    const owners = depts.filter((d) => d.gates.includes(g.n));
    assert.equal(owners.length, 1, `a porta ${g.n} está em ${owners.length} departamentos`);
  }
  for (const d of depts) for (const g of d.gates) assert.ok(pipeline.gates.some((x) => x.n === g), `${d.id} cita a porta ${g}, que não existe`);
});

test('cada decisão de projeto tem departamento conhecido e os campos que o dono lê', () => {
  const ids = decisions.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length, 'ids repetidos');
  assert.deepEqual(ids, ids.map((_, i) => 'D-' + String(i + 1).padStart(2, '0')), 'a numeração é D-01, D-02, … sem buraco');
  const known = new Set(depts.map((d) => d.id));
  for (const d of decisions) {
    assert.ok(known.has(d.dept), `${d.id}: departamento "${d.dept}" não existe`);
    for (const k of ['area', 'title', 'ask', 'today', 'rec', 'fallback', 'refs', 'simple']) assert.ok(typeof d[k] === 'string' && d[k].trim().length > 3, `${d.id}.${k}`);
    if (d.answered) {
      assert.ok(['approved', 'rejected', 'adjust', 'deferred'].includes(d.answered.status), `${d.id}: estado ${d.answered.status}`);
      assert.ok(Number.isFinite(Date.parse(d.answered.at)), `${d.id}: data da resposta`);
      assert.ok(typeof d.applied === 'string' && d.applied.length > 10, `${d.id}: o que foi aplicado precisa estar escrito`);
    }
    if (d.answered && d.answered.status === 'adjust') assert.ok(d.followUp, `${d.id}: devolvida para ajuste precisa dizer o que o agente fez`);
  }
});

test('o nome do empregador do dono não vai para o repositório', () => {
  const nome = new RegExp('pira' + 'nha', 'i'); // montado em pedaços para este arquivo não casar consigo mesmo
  for (const f of readdirSync(here).filter((n) => /\.(json|md|mjs|js|py|txt)$/.test(n))) assert.doesNotMatch(raw(f), nome, f);
});
