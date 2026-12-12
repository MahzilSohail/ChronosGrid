import { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Clock,
  KeyRound,
  LogOut,
  ShieldAlert,
  BookOpen,
} from 'lucide-react';
import logo from '../assets/logo.svg';
import { getStoredUser, logout } from '../services/authService';

export function Layout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const user = getStoredUser();

  const navItems = [
    { to: '/', label: 'Jobs', icon: Clock },
    { to: '/metrics', label: 'Live Metrics', icon: Activity },
    { to: '/workspace', label: 'Usage & API Keys', icon: KeyRound },
    ...(user?.role === 'Admin'
      ? [{ to: '/admin', label: 'Admin & DLQ', icon: ShieldAlert }]
      : []),
  ];

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="flex w-64 flex-col border-r border-slate-800/80 bg-slate-900/60">
        <div className="flex items-center gap-3 border-b border-slate-800/80 px-5 py-4">
          <img src={logo} alt="ChronosGrid" className="h-8 w-8" />
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">ChronosGrid</div>
            <div className="text-xs text-slate-400">Distributed Scheduler</div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active =
              item.to === '/'
                ? location.pathname === '/' || location.pathname.startsWith('/jobs/')
                : location.pathname.startsWith(item.to);
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                  active
                    ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </Link>
            );
          })}

          <a
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-400 transition hover:bg-slate-800/60 hover:text-slate-200"
          >
            <BookOpen className="h-4 w-4" />
            API Docs (Swagger)
          </a>
        </nav>

        <div className="border-t border-slate-800/80 p-4">
          <div className="mb-3">
            <div className="truncate text-sm font-medium text-slate-200">{user?.name}</div>
            <div className="truncate text-xs text-slate-400">
              {user?.email} · <span className="text-indigo-400">{user?.role}</span>
            </div>
          </div>
          <button
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-7xl px-6 py-6">{children}</div>
      </main>
    </div>
  );
}
