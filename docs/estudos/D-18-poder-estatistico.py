"""Poder estatístico de testes de anúncio com orçamento pequeno (estudo D-18). Modelo: compras ~ Poisson(gasto / CPA verdadeiro).
Só matemática: sem dados da Meta, sem nenhuma plataforma. Premissas declaradas no estudo."""
import math

def pois_sf(n, lam):  # P(N >= n)
    if n <= 0: return 1.0
    term = math.exp(-lam); cdf = term
    for k in range(1, n):
        term *= lam / k; cdf += term
    return max(0.0, 1.0 - cdf)

def p_zero(spend, cpa): return math.exp(-spend / cpa)

def best_threshold(S, c_good, c_bad, want=(0.8, 0.2)):
    """Menor S para que P(N>=n|bom)>=0.8 e P(N>=n|ruim)<=0.2 com algum n."""
    for n in range(1, 60):
        if pois_sf(n, S / c_good) >= want[0] and pois_sf(n, S / c_bad) <= want[1]:
            return n
    return None

print('== 1. Compras esperadas em um teste (CPA verdadeiro = múltiplo do equilíbrio) ==')
for BE in (15, 25, 40):
    for S in (30, 50, 75):
        row = [f'{S / (m * BE):.1f}' for m in (0.7, 1.0, 1.5, 3.0)]
        print(f'BE US$ {BE:>2}  gasto US$ {S:>2}: compras esperadas em CPA 0,7×/1×/1,5×/3× o equilíbrio = {" / ".join(row)}')

print('\n== 2. Cortar sem nenhuma compra depois de gastar k× o equilíbrio ==')
print('(só dispara se k×BE <= teto do teste; senão a regra nunca age dentro do orçamento)')
for BE in (15, 25, 40):
    for S in (30, 50, 75):
        out = []
        for k in (1.5, 2, 3, 5):
            if k * BE > S: out.append(f'k={k}: não dispara')
            else:
                good = p_zero(k * BE, 0.8 * BE); bad = p_zero(k * BE, 1.5 * BE); awful = p_zero(k * BE, 3 * BE)
                out.append(f'k={k}: mata bom {good:.0%}, ruim {bad:.0%}, péssimo {awful:.0%}')
        print(f'BE {BE:>2} teto {S:>2}: ' + ' | '.join(out))

print('\n== 3. Promover se compras >= n e CPA <= 1× o equilíbrio, ao fim do teto ==')
for BE in (15, 25, 40):
    for S in (30, 50, 75):
        for n in (1, 2, 3):
            need = max(n, math.ceil(S / BE))
            good = pois_sf(need, S / (0.8 * BE)); bad = pois_sf(need, S / (1.5 * BE)); awful = pois_sf(need, S / (3 * BE))
            print(f'BE {BE:>2} teto {S:>2} n>={n} (na prática >= {need}): promove bom (0,8×) {good:.0%} | ruim (1,5×) {bad:.0%} | péssimo (3×) {awful:.0%}')

print('\n== 4. Quanto gastar para separar um bom (0,8×BE) de um ruim (1,5×BE) com 80% de acerto e 20% de falso alarme ==')
for BE in (15, 25, 40):
    found = None
    for S in range(10, 2000, 5):
        n = best_threshold(S, 0.8 * BE, 1.5 * BE)
        if n is not None: found = (S, n); break
    print(f'BE US$ {BE}: gasto mínimo por braço ≈ US$ {found[0]} (≈ {found[1]} compras de corte) = {found[0] / BE:.1f}× o equilíbrio')

print('\n== 5. A mesma pergunta, separando bom (0,8×) de péssimo (3×) ==')
for BE in (15, 25, 40):
    found = None
    for S in range(5, 2000, 5):
        n = best_threshold(S, 0.8 * BE, 3 * BE)
        if n is not None: found = (S, n); break
    print(f'BE US$ {BE}: gasto mínimo por braço ≈ US$ {found[0]} (≈ {found[1]} compras) = {found[0] / BE:.1f}× o equilíbrio')
