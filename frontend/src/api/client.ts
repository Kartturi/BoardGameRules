// CONCEPT: [Design Pattern] Centralized HTTP Gateway & Error Normalizer
// Routing every backend request through one typed ApiClient ensures Bearer authentication,
// multipart upload headers, AbortSignal cancellation, and FastAPI error shapes (both plain
// strings and 422 validation arrays) are handled consistently in a single place.

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;
  readonly isUnauthorized: boolean;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
    this.isUnauthorized = status === 401;
  }
}

export interface ApiClientConfig {
  readonly baseUrl?: string;
  readonly getToken: () => string | null;
  readonly onUnauthorized?: () => void;
  readonly fetchImpl?: typeof fetch;
}

export interface PublicRequestOptions {
  readonly method?: "GET" | "POST" | "DELETE";
  readonly body?: unknown;
  readonly signal?: AbortSignal;
}

export interface RequestOptions extends PublicRequestOptions {
  readonly notifyOnUnauthorized?: boolean;
}

interface RequestAuthPolicy {
  readonly attachBearerToken: boolean;
  readonly notifyOnUnauthorized: boolean;
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly getToken: () => string | null;
  private readonly onUnauthorized?: () => void;
  private readonly fetchImpl: typeof fetch;

  constructor(config: ApiClientConfig) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl ?? readConfiguredBaseUrl());
    this.getToken = config.getToken;
    this.onUnauthorized = config.onUnauthorized;
    this.fetchImpl =
      config.fetchImpl ?? ((input, fetchOptions) => globalThis.fetch(input, fetchOptions));
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    return this.sendRequest<T>(path, options, {
      attachBearerToken: true,
      notifyOnUnauthorized: options.notifyOnUnauthorized ?? true,
    });
  }

  async requestPublic<T>(path: string, options: PublicRequestOptions = {}): Promise<T> {
    return this.sendRequest<T>(path, options, {
      attachBearerToken: false,
      notifyOnUnauthorized: false,
    });
  }

  private async sendRequest<T>(
    path: string,
    options: PublicRequestOptions,
    authPolicy: RequestAuthPolicy,
  ): Promise<T> {
    const url = buildRequestUrl(this.baseUrl, path);
    const fetchOptions = this.buildFetchOptions(options, authPolicy.attachBearerToken);
    const response = await this.executeFetch(url, fetchOptions);

    if (!response.ok) {
      await this.handleErrorResponse(response, authPolicy.notifyOnUnauthorized);
    }

    return parseJsonResponse<T>(response);
  }

  private buildFetchOptions(
    options: PublicRequestOptions,
    attachBearerToken: boolean,
  ): RequestInit {
    const headers = this.buildRequestHeaders(attachBearerToken);
    const encodedBody = encodeRequestBody(options.body, headers);

    return {
      method: options.method ?? "GET",
      headers,
      body: encodedBody,
      signal: options.signal,
    };
  }

  private buildRequestHeaders(attachBearerToken: boolean): Headers {
    const headers = new Headers();
    if (!attachBearerToken) {
      return headers;
    }

    const token = this.getToken();
    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }
    return headers;
  }

  private async executeFetch(url: string, fetchOptions: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, fetchOptions);
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }
      throw new ApiError(
        CLIENT_ERROR_STATUS,
        "Unable to reach the server. Please check your connection.",
      );
    }
  }

  private async handleErrorResponse(
    response: Response,
    notifyOnUnauthorized: boolean,
  ): Promise<never> {
    const detail = await extractErrorDetail(response);

    if (response.status === 401 && notifyOnUnauthorized && this.onUnauthorized) {
      this.onUnauthorized();
    }

    throw new ApiError(response.status, detail);
  }
}

export function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, "");
}

export function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === "AbortError";
}

export function formatErrorMessage(error: unknown, fallback = "Something went wrong."): string {
  if (error instanceof ApiError) {
    return error.detail;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}

function readConfiguredBaseUrl(): string {
  const configuredUrl = import.meta.env.VITE_API_BASE_URL;
  return typeof configuredUrl === "string" ? configuredUrl : "";
}

function buildRequestUrl(baseUrl: string, path: string): string {
  const trimmedPath = path.trim();
  if (trimmedPath.startsWith("//") || URL_SCHEME_PREFIX_PATTERN.test(trimmedPath)) {
    throw new ApiError(CLIENT_ERROR_STATUS, "Invalid API request path.");
  }
  const normalizedPath = trimmedPath.startsWith("/") ? trimmedPath : `/${trimmedPath}`;
  return `${baseUrl}${normalizedPath}`;
}

function encodeRequestBody(body: unknown, headers: Headers): BodyInit | undefined {
  if (body === undefined || body === null) {
    return undefined;
  }
  if (body instanceof FormData) {
    // Let the browser generate the multipart/form-data Content-Type with boundary.
    return body;
  }
  headers.set("Content-Type", "application/json");
  return JSON.stringify(body);
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  if (response.status === 204 || response.status === 205) {
    return undefined as T;
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(response.status, "Server returned an unexpected response.");
  }
}

async function extractErrorDetail(response: Response): Promise<string> {
  const fallback = `Request failed with status ${response.status}.`;
  let rawText: string;

  try {
    rawText = await response.text();
  } catch {
    return fallback;
  }

  if (!rawText.trim()) {
    return fallback;
  }

  try {
    const parsed: unknown = JSON.parse(rawText);
    return parseFastApiDetail(parsed) ?? fallback;
  } catch {
    return fallback;
  }
}

function parseFastApiDetail(payload: unknown): string | null {
  if (!isRecord(payload)) {
    return null;
  }

  const { detail } = payload;
  if (typeof detail === "string" && detail.trim().length > 0) {
    return detail.trim();
  }

  if (Array.isArray(detail)) {
    const messages = detail
      .map(formatValidationIssue)
      .filter((message): message is string => message !== null);
    if (messages.length > 0) {
      return messages.join("; ");
    }
  }

  return null;
}

function formatValidationIssue(issue: unknown): string | null {
  if (!isRecord(issue) || typeof issue.msg !== "string") {
    return null;
  }

  const message = issue.msg.trim();
  if (message.length === 0) {
    return null;
  }

  const location = formatValidationLocation(issue.loc);
  return location ? `${location}: ${message}` : message;
}

function formatValidationLocation(loc: unknown): string | null {
  if (!Array.isArray(loc) || loc.length === 0) {
    return null;
  }

  // Strip FastAPI's top-level location scope (e.g., "body", "query") so users see field paths.
  const fieldParts = loc
    .slice(1)
    .map((part) => String(part))
    .filter((part) => part.length > 0);

  return fieldParts.length > 0 ? fieldParts.join(".") : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

const CLIENT_ERROR_STATUS = 0;
const URL_SCHEME_PREFIX_PATTERN = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
