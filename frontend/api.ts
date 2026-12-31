export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch('/api' + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Studio-Request': '1', ...init.headers },
  });
  if (!response.ok) {
    let message = response.statusText;
    try {
      const value = await response.json();
      message = typeof value.detail === 'string' ? value.detail : JSON.stringify(value.detail);
    } catch {
      /* HTTP status fallback */
    }
    throw new Error(message || `Request failed (${response.status})`);
  }
  return response.json();
}
export function json(method: string, body: unknown): RequestInit {
  return { method, body: JSON.stringify(body) };
}
