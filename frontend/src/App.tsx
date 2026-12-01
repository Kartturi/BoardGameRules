import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { AuthProvider } from "./auth/AuthContext";
import { LoginPage } from "./auth/LoginPage";
import { ProtectedRoute } from "./auth/ProtectedRoute";
import { AppLayout } from "./components/AppLayout";
import { PlaceholderPage } from "./pages/PlaceholderPage";

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/games" replace />} />
        <Route
          path="/games"
          element={
            <PlaceholderPage
              title="Game Library & Rule Reader"
              description="Search indexed games, resolve new rulebooks, and read full rules."
            />
          }
        />
        <Route
          path="/history"
          element={
            <PlaceholderPage
              title="Saved History"
              description="Review your saved rules, Quick Recaps, and rulebook Q&A answers."
            />
          }
        />
        <Route
          path="/admin"
          element={
            <ProtectedRoute requireAdmin>
              <PlaceholderPage
                title="Admin PDF Upload"
                description="Upload official PDF manuals into the pending ingestion queue."
              />
            </ProtectedRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/games" replace />} />
    </Routes>
  );
}
