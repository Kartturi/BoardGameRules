import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { ErrorBanner } from "../components/ErrorBanner";
import { LoadingSpinner } from "../components/LoadingSpinner";
import { useAuth } from "./authState";

export interface ProtectedRouteProps {
  readonly children: ReactNode;
  readonly requireAdmin?: boolean;
}

export function ProtectedRoute({ children, requireAdmin = false }: ProtectedRouteProps) {
  const { status, user, bootError, retryBootstrap } = useAuth();
  const location = useLocation();

  if (status === "booting") {
    return <LoadingSpinner label="Checking session..." fullScreen />;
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

  if (status !== "authenticated" || user === null) {
    const returnPath = `${location.pathname}${location.search}`;
    return <Navigate to="/login" state={{ from: returnPath }} replace />;
  }

  if (requireAdmin && !user.is_admin) {
    return <Navigate to="/games" replace />;
  }

  return <>{children}</>;
}
