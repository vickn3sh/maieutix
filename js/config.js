/* Production client configuration for Maieutix. Placeholders must be filled before any deployment.
   Planned site: https://vickn3sh.github.io/maieutix/ (OAuth JavaScript origin: https://vickn3sh.github.io).
   Suggested private server repo: maieutix-server. */
window.CS_CONFIG = {
  version: '0.1',
  mode: 'live',
  // Stays false here. Only the local tools/serve.js (MOCK=1, localhost) turns it on, in the served copy.
  mock: false,
  googleClientId: '503328106914-rg71g394r26gldu1o79tqip630orhasa.apps.googleusercontent.com',
  apiUrl: 'https://script.google.com/macros/s/AKfycbyZq3SCcbD0m_az-cUgPXJ1rBta8SWc2l4oV-B2FA1NKwKn7oBoiurNZCtpf2lXc4fVSg/exec',
};
