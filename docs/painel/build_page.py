#!/usr/bin/env python3
"""Monta o HTML do Painel Homefy a partir do molde e das MESMAS listas que geram docs/HANDOFF-RECONCILIACAO.md."""
import json
import pathlib
import subprocess

SP = pathlib.Path(__file__).resolve().parent
REPO = SP.parents[1]


def git(*args: str) -> str:
    return subprocess.run(['git', *args], cwd=REPO, capture_output=True, text=True, check=True).stdout.strip()


def as_js(value) -> str:
    return json.dumps(value, ensure_ascii=False).replace('</', '<\\/')


decisions = json.loads((SP / 'decisions.json').read_text())
components = json.loads((SP / 'components.json').read_text())
commits = int(git('rev-list', '--count', 'HEAD'))

ci = (SP / 'ci.txt').read_text().strip() if (SP / 'ci.txt').exists() else 'ainda não conferi o resultado dos envios de hoje.'

html = (SP / 'template.html').read_text()
for key, value in {
    '/*__DECISIONS__*/[]': as_js(decisions),
    '/*__COMPONENTS__*/[]': as_js(components),
    '__DATE__': '19/10/2026',
    '__COMMIT__': git('rev-parse', '--short', 'HEAD'),
    '__COMMITS__': f'{commits:,}'.replace(',', '.'),
    '__CI__': ci,
}.items():
    assert key in html, key
    html = html.replace(key, value)
assert '__' not in html.replace('__proto__', ''), [line for line in html.splitlines() if '__' in line][:3]
(SP / 'painel.html').write_text(html)
print('painel.html', len(html), 'bytes;', len(decisions), 'decisões;', len(components), 'componentes')
