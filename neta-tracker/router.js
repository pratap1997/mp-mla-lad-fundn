// ─────────────────────────────────────────────────────────────────────────────
// Hash router.
//
// The portal is served as static files from a GitHub Pages sub-path, so a
// history router would need a server rewrite we do not control. Hash routes
// give the same thing that actually matters: every view has an address that
// can be bookmarked, shared on WhatsApp and reopened with the back button.
//
//   #/                          home
//   #/state/<state-slug>        home with a state selected
//   #/seat/<state-slug>/<id>    one member; <id> is a seat key ("ac:44") or a
//                               constituency name. <state-slug> is "lok-sabha"
//                               for an MP.
//   #/methodology               sources, definitions and caveats
//
// Unknown routes fall back to home rather than showing an error: a stale link
// should still land somewhere useful.
// ─────────────────────────────────────────────────────────────────────────────

export const LS_SLUG = 'lok-sabha';

/** "Uttar Pradesh" -> "uttar-pradesh". Stable enough to put in a URL. */
export function slugify(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Parse location.hash into a route object. */
export function parseHash(hash = window.location.hash) {
  const raw = String(hash || '').replace(/^#/, '').replace(/^\/+/, '');
  if (!raw) return { name: 'home' };
  const parts = raw.split('/').map(p => {
    try { return decodeURIComponent(p); } catch { return p; }
  });

  switch (parts[0]) {
    case 'state':
      return parts[1] ? { name: 'state', stateSlug: parts[1] } : { name: 'home' };
    case 'seat':
      // The id may itself contain a slash in theory; keep everything after the
      // state segment so "ac:44" and odd constituency names both survive.
      return parts[1] && parts[2]
        ? { name: 'seat', stateSlug: parts[1], id: parts.slice(2).join('/') }
        : { name: 'home' };
    case 'methodology':
      return { name: 'methodology' };
    default:
      return { name: 'home' };
  }
}

/** Build the hash for a route. Always starts with "#/". */
export function pathFor(route) {
  const enc = encodeURIComponent;
  switch (route?.name) {
    case 'state':
      return `#/state/${enc(route.stateSlug)}`;
    case 'seat':
      return `#/seat/${enc(route.stateSlug)}/${enc(route.id)}`;
    case 'methodology':
      return '#/methodology';
    default:
      return '#/';
  }
}

/**
 * Change route. `replace` swaps the current entry instead of pushing one, so
 * that redirects (an unknown state, say) do not trap the back button.
 */
export function navigate(route, { replace = false } = {}) {
  const next = pathFor(route);
  if (next === window.location.hash) {
    // Same address: the hashchange event will not fire, so run the handler.
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  if (replace) {
    const url = `${window.location.pathname}${window.location.search}${next}`;
    window.history.replaceState(null, '', url);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = next;
  }
}

/**
 * Start routing. `onRoute` is called once now and on every hash change, and is
 * responsible for showing the right view.
 */
export function initRouter(onRoute) {
  const run = () => onRoute(parseHash());
  window.addEventListener('hashchange', run);
  run();
  return run;
}
