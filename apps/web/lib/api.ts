export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: "admin" | "operator" | "viewer";
}

export interface ApiProblem {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  [key: string]: unknown;
}

export class ApiError extends Error {
  readonly status: number;
  readonly problem: ApiProblem | null;

  constructor(
    status: number,
    problem: ApiProblem | null,
    fallbackMessage?: string,
  ) {
    super(
      problem?.detail ??
        problem?.title ??
        fallbackMessage ??
        `API request failed (${status})`,
    );
    this.name = "ApiError";
    this.status = status;
    this.problem = problem;
  }
}

export interface ApiRequestInit extends RequestInit {
  redirectOn401?: boolean;
}

function redirectToLogin(): void {
  if (typeof window !== "undefined") {
    window.location.href = "/login";
  }
}

async function readProblem(response: Response): Promise<ApiProblem | null> {
  try {
    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value))
      return null;
    return value as ApiProblem;
  } catch {
    return null;
  }
}

export async function apiFetch(
  path: string,
  init: ApiRequestInit = {},
): Promise<Response> {
  const { redirectOn401 = true, ...requestInit } = init;
  const method = (requestInit.method ?? "GET").toUpperCase();
  const cache =
    requestInit.cache ??
    (method === "GET" || method === "HEAD" ? "no-store" : undefined);
  const response = await fetch(path, {
    ...requestInit,
    cache,
  });

  if (response.status === 401) {
    if (redirectOn401) redirectToLogin();
    const problem = await readProblem(response);
    throw new ApiError(401, problem, "認証が必要です");
  }

  if (!response.ok) {
    const problem = await readProblem(response);
    throw new ApiError(
      response.status,
      problem,
      `API request failed (${response.status})`,
    );
  }

  return response;
}

export async function apiJson<T>(
  path: string,
  init: ApiRequestInit = {},
): Promise<T> {
  const response = await apiFetch(path, init);
  return (await response.json()) as T;
}

export function apiErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

export function fetchAuthUser(): Promise<AuthUser> {
  return apiJson<AuthUser>("/api/auth/me");
}
