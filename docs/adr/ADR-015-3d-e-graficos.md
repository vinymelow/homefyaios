# ADR-015 — 3D e gráficos

- **Status:** Aceita (travada)
- **Origem:** `docs/IMPLEMENTATION.md` §2
- **Data:** 2026-10-08

## Decisão

React Three Fiber 9 + drei; Recharts para séries.

## Por quê

Anel do HUD declarativo; gráficos simples.

## Alternativas rejeitadas

Three.js imperativo; D3 puro.

## Como é imposta

`HudCore` 3D completo no M4. No M0 o anel usa o fallback em CSS, que o `HudCore` mantém para celulares fracos.

Mudar esta decisão exige uma nova ADR que a substitua, não uma troca silenciosa no código.
