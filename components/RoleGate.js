import { useAuth } from '../context/AuthContext';
import { useRouter } from 'next/router';
import { useEffect } from 'react';

/**
 * RoleGate Component
 * 
 * Protects children components/pages based on:
 * 1. Static role checks (allowedRoles) — basic role-type gating
 * 2. Dynamic menu permission checks (requiredMenu) — checks if the user's
 *    assigned menus (set by Super Admin via Roles) include the required menu.
 * 
 * Usage:
 *   <RoleGate allowedRoles={['ADMIN', 'MANAGER']} requiredMenu="Product Management">
 *     ...
 *   </RoleGate>
 * 
 * SUPER_ADMIN always bypasses the dynamic menu check to prevent lockouts.
 */
export default function RoleGate({ children, allowedRoles, requiredMenu }) {
  const { userRole, isAuthenticated, loading, assignedMenus, menusLoading } = useAuth();
  const router = useRouter();

  // Normalize role for comparison (handle both "SUPER_ADMIN" and "ROLE_SUPER_ADMIN")
  const isSuperAdmin = userRole === 'SUPER_ADMIN' || userRole === 'ROLE_SUPER_ADMIN';

  // Check if the user has the required menu assigned to their role
  const hasMenuAccess = (() => {
    // No menu requirement specified — pass through
    if (!requiredMenu) return true;
    // Super Admins always have access (they configure the menus, so they must not be locked out)
    if (isSuperAdmin) return true;
    // If menus haven't loaded yet, we wait (handled by the loading guard below)
    if (menusLoading) return true;
    // Check if any assigned parent menu matches the required menu name
    return assignedMenus.some(m => {
      // Match by menu name (case-insensitive for robustness)
      const menuName = (m.name || '').toLowerCase();
      const required = requiredMenu.toLowerCase();
      if (menuName === required) return true;
      if (required === 'credit settlements' && (menuName === 'credit customers' || menuName === 'credit sales')) return true;
      if (required === 'credit customers' && menuName === 'credit settlements') return true;
      return false;
    });
  })();

  const isWaiting = loading || (requiredMenu && menusLoading && !isSuperAdmin);

  useEffect(() => {
    console.log('[RoleGate] Check:', { isWaiting, isAuthenticated, userRole, allowedRoles, hasMenuAccess, requiredMenu, path: router.pathname });
    if (!isWaiting) {
      if (!isAuthenticated) {
        console.warn('[RoleGate] Not authenticated -> Redirecting to /login from', router.pathname);
        router.replace('/login').catch(() => {
          if (typeof window !== 'undefined') window.location.href = '/login';
        });
      } else if (allowedRoles && !allowedRoles.includes(userRole)) {
        console.warn(`[RoleGate] Role "${userRole}" not allowed for route -> Redirecting to /owner/main-menu from`, router.pathname);
        router.replace('/owner/main-menu').catch(() => {
          if (typeof window !== 'undefined') window.location.href = '/owner/main-menu';
        });
      } else if (!hasMenuAccess) {
        console.warn(`[RoleGate] Access denied: user role "${userRole}" does not have menu "${requiredMenu}" assigned -> Redirecting to /owner/main-menu from`, router.pathname);
        router.replace('/owner/main-menu').catch(() => {
          if (typeof window !== 'undefined') window.location.href = '/owner/main-menu';
        });
      } else {
        console.log('[RoleGate] Access GRANTED for path:', router.pathname);
      }
    }
  }, [isWaiting, isAuthenticated, userRole, allowedRoles, hasMenuAccess, requiredMenu, router]);

  if (isWaiting) {
    return (
      <div className="gate-loading">
        <style jsx>{`
          .gate-loading {
            min-height: 100vh;
            min-height: 100dvh;
            display: flex;
            align-items: center;
            justify-content: center;
            background: #0f172a;
            font-family: 'Plus Jakarta Sans', sans-serif;
            color: #94a3b8;
          }
        `}</style>
        <p>Verifying permissions...</p>
      </div>
    );
  }

  if (!isAuthenticated || (allowedRoles && !allowedRoles.includes(userRole)) || !hasMenuAccess) {
    return (
      <div className="gate-loading">
        <style jsx>{`
          .gate-loading {
            min-height: 100vh;
            min-height: 100dvh;
            display: flex;
            align-items: center;
            justify-content: center;
            background: #0f172a;
            font-family: 'Plus Jakarta Sans', sans-serif;
            color: #94a3b8;
          }
        `}</style>
        <p>Redirecting...</p>
      </div>
    );
  }

  return children;
}
