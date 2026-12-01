import type { ApiClient } from "./client";
import type {
  AuthConfigResponse,
  AuthSessionResponse,
  DevLoginRequest,
  GoogleLoginRequest,
  UserProfileResponse,
} from "./types";

export interface FetchCurrentProfileOptions {
  readonly signal?: AbortSignal;
  readonly notifyOnUnauthorized?: boolean;
}

export function fetchAuthConfig(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<AuthConfigResponse> {
  return client.requestPublic<AuthConfigResponse>("/api/v1/auth/config", {
    method: "GET",
    signal,
  });
}

export function loginWithGoogle(client: ApiClient, idToken: string): Promise<AuthSessionResponse> {
  const body: GoogleLoginRequest = { id_token: idToken };
  return client.requestPublic<AuthSessionResponse>("/api/v1/auth/google", {
    method: "POST",
    body,
  });
}

export function loginDevLocal(
  client: ApiClient,
  body: DevLoginRequest = {},
): Promise<AuthSessionResponse> {
  return client.requestPublic<AuthSessionResponse>("/api/v1/auth/dev-login", {
    method: "POST",
    body,
  });
}

export function fetchCurrentProfile(
  client: ApiClient,
  options: FetchCurrentProfileOptions = {},
): Promise<UserProfileResponse> {
  return client.request<UserProfileResponse>("/api/v1/auth/me", {
    method: "GET",
    signal: options.signal,
    notifyOnUnauthorized: options.notifyOnUnauthorized,
  });
}
