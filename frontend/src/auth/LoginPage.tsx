import { GoogleLogin, GoogleOAuthProvider, type CredentialResponse } from "@react-oauth/google";
import { type FormEvent, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { formatErrorMessage } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { useAuth } from "./authState";
import { resolveSafeRedirectPath } from "./tokenStorage";

const DEFAULT_DEV_EMAIL = "dev@localhost.local";
const DEFAULT_DEV_DISPLAY_NAME = "Local Developer";

interface LoginLocationState {
  readonly from?: unknown;
}

export function LoginPage() {
  const {
    status,
    authConfig,
    sessionNotice,
    bootError,
    retryBootstrap,
    signInWithGoogle,
    signInDevLocal,
  } = useAuth();
  const location = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const redirectTarget = resolveSafeRedirectPath(
    (location.state as LoginLocationState | null)?.from,
  );

  if (status === "booting") {
    return <LoadingSpinner label="Loading sign-in options..." fullScreen />;
  }

  if (status === "boot_error") {
    return (
      <ErrorBanner
        fullScreen
        title="Cannot reach BoardGameRules API"
        message={bootError ?? "Unable to load authentication settings."}
        onRetry={retryBootstrap}
        retryLabel="Retry connection"
      />
    );
  }

  if (status === "authenticated") {
    return <Navigate to={redirectTarget} replace />;
  }

  async function handleDevSubmit(email: string, displayName: string): Promise<void> {
    setError(null);
    setIsSubmitting(true);
    try {
      await signInDevLocal(email, displayName);
    } catch (submitError) {
      setError(formatErrorMessage(submitError, "Unable to sign in."));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGoogleSuccess(response: CredentialResponse): Promise<void> {
    if (!response.credential) {
      setError("Google Sign-In did not return a credential token. Please try again.");
      return;
    }
    setError(null);
    setIsSubmitting(true);
    try {
      await signInWithGoogle(response.credential);
    } catch (submitError) {
      setError(formatErrorMessage(submitError, "Google Sign-In failed."));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-slate-100 to-slate-50 px-4 py-12">
      <div className="w-full max-w-md space-y-6 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="space-y-2 text-center">
          <p className="text-xs font-semibold uppercase tracking-widest text-indigo-600">
            BoardGameRules
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Sign in to your rulebook assistant
          </h1>
          <p className="text-sm text-slate-600">
            Browse game rules, generate Quick Recaps, and ask grounded rulebook questions.
          </p>
        </div>

        {sessionNotice ? (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
          >
            {sessionNotice}
          </div>
        ) : null}

        {error ? <ErrorBanner message={error} /> : null}

        {authConfig?.auth_mode === "google" ? (
          <GoogleAuthSection
            clientId={authConfig.google_client_id}
            isSubmitting={isSubmitting}
            onSuccess={handleGoogleSuccess}
            onError={() => setError("Google Sign-In was cancelled or failed. Please try again.")}
          />
        ) : (
          <DevLocalLoginForm isSubmitting={isSubmitting} onSubmit={handleDevSubmit} />
        )}
      </div>
    </div>
  );
}

interface DevLocalLoginFormProps {
  readonly isSubmitting: boolean;
  readonly onSubmit: (email: string, displayName: string) => Promise<void>;
}

function DevLocalLoginForm({ isSubmitting, onSubmit }: DevLocalLoginFormProps) {
  const [email, setEmail] = useState(DEFAULT_DEV_EMAIL);
  const [displayName, setDisplayName] = useState(DEFAULT_DEV_DISPLAY_NAME);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (isSubmitting) {
      return;
    }
    void onSubmit(email, displayName);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="flex items-center justify-center">
        <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          Local Development Mode
        </span>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="dev-email" className="block text-sm font-medium text-slate-700">
          Email
        </label>
        <input
          id="dev-email"
          type="email"
          required
          maxLength={254}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          disabled={isSubmitting}
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="dev-display-name" className="block text-sm font-medium text-slate-700">
          Display name
        </label>
        <input
          id="dev-display-name"
          type="text"
          required
          maxLength={120}
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          disabled={isSubmitting}
          className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:bg-slate-100"
        />
      </div>

      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {isSubmitting ? "Signing in..." : "Sign in (Local Dev)"}
      </button>
    </form>
  );
}

interface GoogleAuthSectionProps {
  readonly clientId: string | null;
  readonly isSubmitting: boolean;
  readonly onSuccess: (response: CredentialResponse) => Promise<void>;
  readonly onError: () => void;
}

function GoogleAuthSection({ clientId, isSubmitting, onSuccess, onError }: GoogleAuthSectionProps) {
  if (!clientId) {
    return (
      <ErrorBanner
        title="Google Sign-In is misconfigured"
        message="The server is running in Google auth mode without a Google OAuth Client ID."
      />
    );
  }

  return (
    <GoogleOAuthProvider clientId={clientId}>
      <div className="flex flex-col items-center gap-3 py-2">
        {isSubmitting ? (
          <LoadingSpinner label="Verifying Google account..." />
        ) : (
          <GoogleLogin
            onSuccess={(credentialResponse) => {
              void onSuccess(credentialResponse);
            }}
            onError={onError}
            useOneTap={false}
          />
        )}
      </div>
    </GoogleOAuthProvider>
  );
}
