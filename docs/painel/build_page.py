#!/usr/bin/env python3
"""Monta o HTML do Painel Homefy (v5) a partir do molde, do CSS, do JS e dos dados do repositório.

Nada do que a página mostra como regra é digitado à mão: os números vêm de knowledge/ops/limits.yaml e do calendário Q4, os agentes
vêm dos arquivos de .claude/agents, e as decisões e a matriz dos agentes saem das MESMAS listas que geram docs/HANDOFF-RECONCILIACAO.md.
"""
import datetime
import hashlib
import json
import pathlib
import re
import subprocess
import zoneinfo

import yaml

SP = pathlib.Path(__file__).resolve().parent
REPO = SP.parents[1]


def git(*args: str) -> str:
    return subprocess.run(['git', *args], cwd=REPO, capture_output=True, text=True, check=True).stdout.strip()


def as_js(value) -> str:
    return json.dumps(value, ensure_ascii=False, default=str).replace('</', '<\\/')


def read_json(name: str):
    return json.loads((SP / name).read_text())


def frontmatter(path: pathlib.Path) -> dict:
    text = path.read_text()
    m = re.match(r'^---\n(.*?)\n---\n', text, re.S)
    assert m, f'{path} sem frontmatter'
    return yaml.safe_load(m.group(1))


def main() -> None:
    decisions = read_json('decisions.json')
    components = read_json('components.json')
    pipeline = read_json('pipeline.json')
    demo = read_json('demo.json')
    rule_defs = read_json('rules-defs.json')
    rule_defs.pop('_nota', None)
    for g in rule_defs['groups']:
        for s in g['sections']:
            for d in s['defs']:
                ref = d.get('ref')
                if ref:  # a referência do pacote tem de existir no limits.yaml (nada digitado à mão)
                    assert isinstance(yaml.safe_load((REPO / 'knowledge/ops/limits.yaml').read_text()).get(ref[0], {}).get(ref[1]), (int, float)), f"rules-defs: {d['key']} cita {ref}, que não está no limits.yaml"
    extra = read_json('params.json')
    extra.pop('_nota', None)
    extra.pop('sources', None)

    limits_path = REPO / 'knowledge/ops/limits.yaml'
    limits = yaml.safe_load(limits_path.read_text())
    calendar = yaml.safe_load((REPO / 'knowledge/calendar/2026-q4.yaml').read_text())
    channels = yaml.safe_load((REPO / 'knowledge/ops/channels.yaml').read_text())

    comp_by_id = {}
    for c in components:
        if c['id'] and c['id'] not in comp_by_id:
            comp_by_id[c['id']] = c
    agents = []
    for a in read_json('agents.json'):
        fm = frontmatter(REPO / '.claude/agents' / a['file'])
        agents.append({
            **a,
            'name': comp_by_id[a['id']]['name'],
            'description': fm.get('description', ''),
            'model': fm.get('model', ''),
            'effort': fm.get('effort', ''),
            'skills': fm.get('skills', []) or [],
        })

    ci_file = SP / 'ci.txt'
    ci = ci_file.read_text().strip() if ci_file.exists() else 'ainda não conferi o resultado dos envios de hoje.'
    commits = int(git('rev-list', '--count', 'HEAD'))
    data = {
        'meta': {
            'date': datetime.datetime.fromisoformat(git('log', '-1', '--format=%cI')).astimezone(zoneinfo.ZoneInfo('Europe/Lisbon')).strftime('%d/%m/%Y'),
            'commit': git('rev-parse', '--short', 'HEAD'),
            'commits': f'{commits:,}'.replace(',', '.'),
            'ci': ci,
            'limitsSha': hashlib.sha256(limits_path.read_bytes()).hexdigest()[:10],
        },
        'decisions': decisions,
        'components': components,
        'agents': agents,
        'pipeline': pipeline,
        'demo': demo,
        'limits': limits,
        'channels': channels,
        'extra': extra,
        'ruleDefs': rule_defs,
        'calendar': {'phases': calendar.get('phases', [])},
    }

    rules_js = (SP / 'src/rules.js').read_text()
    app_files = sorted((SP / 'src').glob('[0-9][0-9]-*.js'))
    app_js = '\n'.join(f.read_text() for f in app_files)
    css = (SP / 'src/style.css').read_text()

    html = (SP / 'template.html').read_text()
    for key, value in {'/*__CSS__*/': css, '/*__RULES__*/': rules_js, '/*__DATA__*/null': as_js(data), '/*__APP__*/': app_js}.items():
        assert key in html, key
        html = html.replace(key, value)
    assert '</script' not in rules_js and '</script' not in app_js, 'fecha o <script> sem querer'
    leftovers = [m for m in re.findall(r'/\*__[A-Z]+__\*/', html)]
    assert not leftovers, leftovers
    (SP / 'painel.html').write_text(html)
    print('painel.html', len(html), 'bytes;', len(decisions), 'decisões;', len(components), 'componentes;', len(agents), 'agentes;', len(app_files), 'módulos')


if __name__ == '__main__':
    main()
