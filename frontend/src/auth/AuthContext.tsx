import { googleLogout } from "@react-oauth/google";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  fetchAuthConfig,
  fetchCurrentProfile,
  loginDevLocal,
  loginWithGoogle,
} from "../api/authApi";
import { ApiClient, formatErrorMessage, isAbortError } from "../api/client";
import type { AuthConfigResponse, AuthSessionResponse, UserProfileResponse } from "../api/types";
import { AuthContext, type AuthContextValue, type AuthStatus } from "./authState";
import { clearSessionToken, readSessionToken, writeSessionToken } from "./tokenStorage";

const SESSION_EXPIRED_NOTICE = "Your session expired. Please sign in again.";

export interface AuthProviderProps {
  readonly children: ReactNode;
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
}

interface AuthSessionState {
  readonly status: AuthStatus;
  readonly authConfig: AuthConfigResponse | null;
  readonly user: UserProfileResponse | null;
  readonly sessionNotice: string | null;
  readonly bootError: string | null;
}

interface BootstrapOutcome {
  readonly state: AuthSessionState;
  readonly token: string | null;
  readonly clearStoredToken: boolean;
}

const INITIAL_AUTH_STATE: AuthSessionState = {
  status: "booting",
  authConfig: null,
  user: null,
  sessionNotice: null,
  bootError: null,
};

// CONCEPT: [Design Pattern] Auth State Machine & Dependency-Injected API Session
// Modeling authentication as four explicit states (booting, boot_error, unauthenticated,
// authenticated) eliminates impossible UI states like "loading forever" when the backend is
// offline or showing protected content before the saved JWT is verified.
export function AuthProvider({ children, baseUrl, fetchImpl }: AuthProviderProps) {
  const [state, setState] = useState<AuthSessionState>(INITIAL_AUTH_STATE);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const tokenRef = useRef<string | null>(readSessionToken());

  const handleSessionExpired = useCallback(() => {
    tokenRef.current = null;
    clearSessionToken();
    setState((previous) => {
      if (previous.status !== "authenticated") {
        return previous;
      }
      return {
        ...previous,
        status: "unauthenticated",
        user: null,
        sessionNotice: SESSION_EXPIRED_NOTICE,
      };
    });
  }, []);

  const apiClient = useMemo(
    () =>
      new ApiClient({
        baseUrl,
        fetchImpl,
        getToken: () => tokenRef.current ?? readSessionToken(),
        onUnauthorized: handleSessionExpired,
      }),
    [baseUrl, fetchImpl, handleSessionExpired],
  );

  useEffect(() => {
    const controller = new AbortController();
    const storedToken = readSessionToken();
    tokenRef.current = storedToken;

    void resolveBootstrapOutcome({
      apiClient,
      storedToken,
      signal: controller.signal,
    }).then((outcome) => {
      if (!outcome || controller.signal.aborted) {
        return;
      }
      if (outcome.clearStoredToken) {
        clearSessionToken();
      }
      tokenRef.current = outcome.token;
      setState(outcome.state);
    });

    return () => {
      controller.abort();
    };
  }, [apiClient, bootstrapAttempt]);

  const retryBootstrap = useCallback(() => {
    setState(INITIAL_AUTH_STATE);
    setBootstrapAttempt((count) => count + 1);
  }, []);

  const applyAuthenticatedSession = useCallback((session: AuthSessionResponse) => {
    tokenRef.current = session.access_token;
    writeSessionToken(session.access_token);
    setState((previous) => ({
      ...previous,
      status: "authenticated",
      user: session.user,
      sessionNotice: null,
      bootError: null,
    }));
  }, []);

  const signInWithGoogle = useCallback(
    async (idToken: string) => {
      const session = await loginWithGoogle(apiClient, idToken);
      applyAuthenticatedSession(session);
    },
    [apiClient, applyAuthenticatedSession],
  );

  const signInDevLocal = useCallback(
    async (email: string, displayName: string) => {
      const session = await loginDevLocal(apiClient, {
        email: email.trim(),
        display_name: displayName.trim(),
      });
      applyAuthenticatedSession(session);
    },
    [apiClient, applyAuthenticatedSession],
  );

  const signOut = useCallback(() => {
    if (state.authConfig?.auth_mode === "google") {
      googleLogout();
    }
    tokenRef.current = null;
    clearSessionToken();
    setState((previous) => ({
      ...previous,
      status: "unauthenticated",
      user: null,
      sessionNotice: null,
    }));
  }, [state.authConfig?.auth_mode]);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      authConfig: state.authConfig,
      user: state.user,
      apiClient,
      sessionNotice: state.sessionNotice,
      bootError: state.bootError,
      retryBootstrap,
      signInWithGoogle,
      signInDevLocal,
      signOut,
    }),
    [state, apiClient, retryBootstrap, signInWithGoogle, signInDevLocal, signOut],
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

interface BootstrapContext {
  readonly apiClient: ApiClient;
  readonly storedToken: string | null;
  readonly signal: AbortSignal;
}

async function resolveBootstrapOutcome(
  context: BootstrapContext,
): Promise<BootstrapOutcome | null> {
  let authConfig: AuthConfigResponse;
  try {
    authConfig = await fetchAuthConfig(context.apiClient, context.signal);
  } catch (error) {
    if (isAbortError(error)) {
      return null;
    }
    return {
      state: {
        status: "boot_error",
        authConfig: null,
        user: null,
        sessionNotice: null,
        bootError: formatErrorMessage(
          error,
          "Unable to load authentication settings from the server.",
        ),
      },
      token: context.storedToken,
      clearStoredToken: false,
    };
  }

  if (!context.storedToken) {
    return buildUnauthenticatedOutcome(authConfig, false);
  }

  return verifyStoredSession(context, authConfig);
}

async function verifyStoredSession(
  context: BootstrapContext,
  authConfig: AuthConfigResponse,
): Promise<BootstrapOutcome | null> {
  try {
    const profile = await fetchCurrentProfile(context.apiClient, {
      signal: context.signal,
      notifyOnUnauthorized: false,
    });
    return {
      state: {
        status: "authenticated",
        authConfig,
        user: profile,
        sessionNotice: null,
        bootError: null,
      },
      token: context.storedToken,
      clearStoredToken: false,
    };
  } catch (error) {
    if (isAbortError(error)) {
      return null;
    }
    return buildUnauthenticatedOutcome(authConfig, true);
  }
}

function buildUnauthenticatedOutcome(
  authConfig: AuthConfigResponse,
  clearStoredToken: boolean,
): BootstrapOutcome {
  return {
    state: {
      status: "unauthenticated",
      authConfig,
      user: null,
      sessionNotice: null,
      bootError: null,
    },
    token: null,
    clearStoredToken,
  };
}
