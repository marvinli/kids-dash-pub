/**
 * How tools reach the admin API. Locally that is SigV4-signed HTTP
 * (AdminClient); in the hosted MCP Lambda it is an in-process dispatch to the
 * same route handlers (packages/api). Tools only know this interface.
 */
export type HttpMethod = "GET" | "PUT" | "POST" | "DELETE";

export interface AdminTransport {
  request<T = unknown>(
    method: HttpMethod,
    path: string,
    options?: { query?: Record<string, string | undefined>; body?: unknown },
  ): Promise<T>;
}

/** A non-2xx answer from the admin API, with its JSON error body. */
export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`Admin API answered ${status}: ${JSON.stringify(body)}`);
    this.name = "AdminApiError";
  }
}

/** Admin paths that belong to no single family: the registry, the app release, art, the signing key. */
const SHARED_PATH = /^\/admin\/(families|app|art|signing-key)(\/|$)/;

/**
 * The admin API as one family sees it: a family path such as `/admin/settings`
 * becomes `/admin/families/<id>/settings`, so tools are written once and the
 * server decides whose dashboard they manage. Shared paths pass unchanged.
 */
export class FamilyAdmin implements AdminTransport {
  constructor(
    private readonly inner: AdminTransport,
    readonly familyId: string,
  ) {}

  request<T = unknown>(
    method: HttpMethod,
    path: string,
    options?: { query?: Record<string, string | undefined>; body?: unknown },
  ): Promise<T> {
    return this.inner.request<T>(method, familyPath(path, this.familyId), options);
  }
}

export function familyPath(path: string, familyId: string): string {
  if (!path.startsWith("/admin/") || SHARED_PATH.test(path)) return path;
  return `/admin/families/${encodeURIComponent(familyId)}/${path.slice("/admin/".length)}`;
}
