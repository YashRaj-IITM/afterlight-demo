/**
 * Imported first by main.tsx. If the bundle fails before React renders anything (or React throws
 * outside the error boundary), replace the static "Loading AFTERLIGHT…" text with the actual error
 * instead of leaving the page in an indefinite loading state.
 */
function showBootError(message: string) {
  const root = document.getElementById('root');
  if (!root || !root.querySelector('.boot')) return; // React already rendered; the app reports its own errors
  root.textContent = '';
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.className = 'boot-error';
  const h = document.createElement('p');
  h.textContent = `AFTERLIGHT could not start: ${message}`;
  const hint = document.createElement('p');
  hint.textContent = 'Open the browser console for details and see STAGE_2A_REPORT.md → “If the app does not load”.';
  box.append(h, hint);
  root.append(box);
}

window.addEventListener('error', (e) => showBootError(e.message || 'script error'));
window.addEventListener('unhandledrejection', (e) =>
  showBootError(e.reason instanceof Error ? e.reason.message : String(e.reason)),
);
console.info('AFTERLIGHT boot: bundle loaded');

export {};
