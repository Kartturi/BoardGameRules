const SESSION_TOKEN_KEY = "bgr_session_token";
const INTERNAL_ORIGIN_BASE = "https://app.invalid";
const LOGIN_PATH_RE = /^\/login(?:[/?#]|$)/i;

// CONCEPT: [System Design] Scoped Session Token Persistence & Safe Redirect Validation
// Storing the signed session JWT in sessionStorage automatically clears credentials when the
// browser tab closes, reducing exposure on shared computers. Validating post-login redirect
// paths with the standard URL parser prevents attackers from crafting login links that bounce
// users to external phishing sites.

export function readSessionToken(): string | null {
  try {
    const token = window.sessionStorage.getItem(SESSION_TOKEN_KEY);
    return token && token.trim().length > 0 ? token : null;
  } catch {
    return null;
  }
}

export function writeSessionToken(token: string): void {
  try {
    window.sessionStorage.setItem(SESSION_TOKEN_KEY, token);
  } catch {
    // Ignore storage quota or privacy-mode errors; caller keeps in-memory state.
  }
}

export function clearSessionToken(): void {
  try {
    window.sessionStorage.removeItem(SESSION_TOKEN_KEY);
  } catch {
    // Ignore storage access errors when clearing.
  }
}

export function resolveSafeRedirectPath(candidate: unknown, fallback = "/games"): string {
  if (typeof candidate !== "string") {
    return fallback;
  }
  const trimmed = candidate.trim();
  if (!trimmed.startsWith("/") || hasControlCharOrBackslash(trimmed)) {
    return fallback;
  }

  const parsed = parseInternalUrl(trimmed);
  if (!parsed || parsed.origin !== INTERNAL_ORIGIN_BASE) {
    return fallback;
  }

  const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  if (normalized.startsWith("//") || LOGIN_PATH_RE.test(normalized)) {
    return fallback;
  }
  return normalized;
}

function hasControlCharOrBackslash(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

function parseInternalUrl(path: string): URL | null {
  try {
    return new URL(path, INTERNAL_ORIGIN_BASE);
  } catch {
    return null;
  }
}
