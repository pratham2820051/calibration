import React from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useWebSocket } from '../contexts/WebSocketContext';

const Layout: React.FC = () => {
  const { user, logout } = useAuth();
  const { connected } = useWebSocket();
  const location = useLocation();

  const navigation = [
    { name: 'Dashboard', href: '/dashboard', roles: ['admin', 'operator', 'viewer'] },
    { name: 'Gauges', href: '/gauges', roles: ['admin', 'operator', 'viewer'] },
    { name: 'Pipelines', href: '/pipelines', roles: ['admin', 'operator', 'viewer'] },
    { name: 'Alerts', href: '/alerts', roles: ['admin', 'operator', 'viewer'] },
    { name: 'Upload', href: '/upload', roles: ['admin', 'operator'] },
    { name: 'Audit', href: '/audit', roles: ['admin', 'operator', 'viewer'] },
    { name: 'Settings', href: '/settings', roles: ['admin'] },
  ];

  const filteredNavigation = navigation.filter(item => 
    user && item.roles.includes(user.role)
  );

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white shadow-sm border-b">
        <div className="max-w-screen-xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 gap-4">

            {/* Left: Logo + Title */}
            <div className="flex items-center gap-3 flex-shrink-0">
              <img
                src="/assets/dana-anand-logo.png"
                alt="DANA ANAND Logo"
                className="h-9 w-auto object-contain"
                onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
              />
              <span className="text-lg font-bold text-gray-900 whitespace-nowrap">
                Capacity Management
              </span>
            </div>

            {/* Center: Nav links */}
            <div className="flex items-center gap-1 overflow-x-auto">
              {filteredNavigation.map((item) => (
                <Link
                  key={item.name}
                  to={item.href}
                  className={`whitespace-nowrap px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                    location.pathname === item.href
                      ? 'text-blue-600 border-b-2 border-blue-500 rounded-none pb-[6px]'
                      : 'text-gray-500 hover:text-gray-800 hover:bg-gray-100'
                  }`}
                >
                  {item.name}
                </Link>
              ))}
            </div>

            {/* Right: Status + User + Logout */}
            <div className="flex items-center gap-3 flex-shrink-0">
              {/* Connection status */}
              <div className="flex items-center gap-1.5">
                <div className={`w-2 h-2 rounded-full flex-shrink-0 ${connected ? 'bg-green-500' : 'bg-red-500'}`} />
                <span className="text-xs text-gray-500 whitespace-nowrap">
                  {connected ? 'Connected' : 'Disconnected'}
                </span>
              </div>

              {/* Divider */}
              <div className="h-5 w-px bg-gray-200" />

              {/* User info */}
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-700 whitespace-nowrap">
                  {user?.first_name} {user?.last_name}
                </span>
                <span className="text-xs bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-medium whitespace-nowrap">
                  {user?.role}
                </span>
              </div>

              {/* Logout */}
              <button
                onClick={logout}
                className="text-sm font-medium text-gray-500 hover:text-red-600 transition-colors whitespace-nowrap"
              >
                Logout
              </button>
            </div>

          </div>
        </div>
      </nav>

      <main className="max-w-screen-xl mx-auto py-6 px-4 sm:px-6 lg:px-8">
        <Outlet />
      </main>
    </div>
  );
};

export default Layout;