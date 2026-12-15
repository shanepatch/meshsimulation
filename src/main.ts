// Placeholder UI entry until milestone 5 (SPEC §10). The UI never does maths.
const el = document.getElementById('version');
if (el) el.textContent = `Version ${__APP_VERSION__}${__PUBLIC_BUILD__ ? ' (public build)' : ''}`;
