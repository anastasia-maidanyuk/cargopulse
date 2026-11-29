export interface FieldError {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly errors: FieldError[] = []
  ) {
    super(message);
  }
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

type QueryValue = string | number | boolean | null | undefined;

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, QueryValue>;
}

const NO_REFRESH = ['/auth/login', '/auth/refresh', '/auth/logout', '/auth/2fa/verify'];
export const UNAUTHORIZED_EVENT = 'cargopulse:unauthorized';

let refreshing: Promise<boolean> | null = null;

/** One refresh request at a time, even if several API calls get 401 simultaneously. */
function refreshSession() {
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST' })
    .then((res) => res.ok)
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

function buildUrl(path: string, query?: Record<string, QueryValue>) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const qs = params.toString();
  return `/api${path}${qs ? `?${qs}` : ''}`;
}

/** Downloads a file response and saves it under the name from Content-Disposition. */
export async function downloadFile(path: string, query?: Record<string, QueryValue>, fallbackName = 'download') {
  const send = () => fetch(buildUrl(path, query));
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.message ?? 'Download failed', data?.errors ?? []);
  }
  const disposition = res.headers.get('Content-Disposition') ?? '';
  const fileName = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/** Fetches a protected file (PDF, photo) and returns a local object URL for viewing. */
export async function fetchFileUrl(path: string) {
  const send = () => fetch(buildUrl(path));
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.message ?? 'Download failed', data?.errors ?? []);
  }
  return URL.createObjectURL(await res.blob());
}

/** Opens a protected file in a new tab. The tab is opened before the request so pop-up blockers allow it. */
export async function openFile(path: string) {
  const tab = window.open('', '_blank');
  try {
    const url = await fetchFileUrl(path);
    if (tab) tab.location.href = url;
    else window.location.href = url;
  } catch (error) {
    tab?.close();
    throw error;
  }
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query } = options;
  // FormData (file uploads) is sent as multipart, the browser sets the boundary itself
  const isForm = body instanceof FormData;
  const send = () =>
    fetch(buildUrl(path, query), {
      method,
      headers: body === undefined || isForm ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });

  let res = await send();
  if (res.status === 401 && !NO_REFRESH.includes(path) && (await refreshSession())) {
    res = await send();
  }

  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && !NO_REFRESH.includes(path)) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    throw new ApiError(res.status, data?.message ?? 'Request failed', data?.errors ?? []);
  }
  return data as T;
}
