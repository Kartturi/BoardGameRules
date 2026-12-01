import { NavLink, Outlet } from "react-router-dom";

import { useAuth } from "../auth/authState";

interface NavItem {
  readonly to: string;
  readonly label: string;
}

const STANDARD_NAV_ITEMS: readonly NavItem[] = [
  { to: "/games", label: "Games" },
  { to: "/history", label: "Saved History" },
];

const ADMIN_NAV_ITEM: NavItem = { to: "/admin", label: "Admin Upload" };

export function AppLayout() {
  const { user, signOut } = useAuth();
  const navItems = user?.is_admin ? [...STANDARD_NAV_ITEMS, ADMIN_NAV_ITEM] : STANDARD_NAV_ITEMS;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <NavLink to="/games" className="text-lg font-bold tracking-tight text-indigo-700">
              BoardGameRules
            </NavLink>
            <nav aria-label="Primary navigation" className="flex items-center gap-1">
              {navItems.map((item) => (
                <NavLink key={item.to} to={item.to} className={buildNavLinkClass}>
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            {user ? (
              <div className="flex items-center gap-2 text-sm text-slate-700">
                <span className="font-medium">{user.display_name}</span>
                {user.is_admin ? (
                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-xs font-semibold text-indigo-700">
                    Admin
                  </span>
                ) : null}
              </div>
            ) : null}
            <button
              type="button"
              onClick={signOut}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}

function buildNavLinkClass({ isActive }: { isActive: boolean }): string {
  const base = "rounded-lg px-3 py-1.5 text-sm font-medium transition";
  return isActive
    ? `${base} bg-indigo-50 text-indigo-700`
    : `${base} text-slate-600 hover:bg-slate-100 hover:text-slate-900`;
}
