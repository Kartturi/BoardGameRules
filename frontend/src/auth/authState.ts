import { createContext, useContext } from "react";

import type { ApiClient } from "../api/client";
import type { AuthConfigResponse, UserProfileResponse } from "../api/types";

export type AuthStatus = "booting" | "boot_error" | "unauthenticated" | "authenticated";

export interface AuthContextValue {
  readonly status: AuthStatus;
  readonly authConfig: AuthConfigResponse | null;
  readonly user: UserProfileResponse | null;
  readonly apiClient: ApiClient;
  readonly sessionNotice: string | null;
  readonly bootError: string | null;
  readonly retryBootstrap: () => void;
  readonly signInWithGoogle: (idToken: string) => Promise<void>;
  readonly signInDevLocal: (email: string, displayName: string) => Promise<void>;
  readonly signOut: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (context === null) {
    throw new Error("useAuth must be used inside an AuthProvider.");
  }
  return context;
}
