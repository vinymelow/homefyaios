/* ============================================================================================================
 * Partida: lê o que a pessoa lembrou (só conveniências), abre a tela do #token, liga o banco e desenha.
 * ========================================================================================================== */
(function boot() {
  loadPrefs();
  const fromHash = viewFromHash();
  if (fromHash) S.view = fromHash;
  window.addEventListener('hashchange', () => {
    const v = viewFromHash();
    if (v && v !== S.view) openView(v);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSheet();
  });
  $('sheet').addEventListener('click', (e) => {
    if (e.target === $('sheet')) closeSheet();
  });
  renderAll();
  connect();
  // o relógio anda: prazos e "volta em" precisam se atualizar sem ninguém tocar na página
  setInterval(() => {
    if (!document.hidden) scheduleRender();
  }, 60000);
})();
