// --- CORE IMPORTS ---
import React from 'react';
import { Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';

// --- CONTEXT IMPORTS ---
import { AuthProvider, useAuth } from './components/AuthContext/AuthContext.jsx'; // Make sure this path is correct
import { InventoryProvider, useInventory } from './components/InventoryContext/InventoryProvider.jsx';
import { FinanceProvider } from './components/FinanceContext/FinanceProvider.jsx';
import { ThemeProvider, useTheme } from './contexts/ThemeContext';

// --- COMPONENT IMPORTS (Your Original Files) ---
import AdminPage from './admin/admin.jsx';
import Header from './components/Header/Header.jsx';
import Sidebar from './components/Sidebar/Sidebar.jsx';
import WorkinProgress from './components/WorkinProgress/WorkinProgress.jsx';
import Homepage from './Homepage/Homepage.jsx';
import Order from './components/Order/order.jsx';
import TrackOrder from './components/TrackOrder/TrackOrder.jsx';
import OrderHub from './components/OrderHub/OrderHub.jsx';
import CommerceHub from './components/CommerceHub/CommerceHub.jsx';
import Announcement from './components/Announcement.jsx';
import ClassUpload from './components/ClassUpload.jsx';
import DeathAid from './components/DeathAid.jsx';
import SectionsAndContributions from './components/SectionsAndContributions/SectionsAndContributions.jsx';
import Login from './components/Login/Login.jsx';
import ProtectedRoute from './components/ProtectedRoute/ProtectedRoute.jsx';
import { ROUTE_ALLOWED_ROLES } from './utils/permissions.js';
import FinanceDashboard from './components/Finance/FinanceDashboard.jsx';
import IgpProjectManager from './components/Finance/IgpProjectManager.jsx';
import InventoryManagement from './components/InventoryDashboard/InventoryManagement.jsx';
import DocumentDashboard from './components/Document/DocumentDashboard.jsx';
import AccessDenied from './components/AccessDenied/AccessDenied.jsx';
import UserManagement from './components/UserManagement/UserManagement.jsx';
import AuditTrail from './components/AuditTrail/AuditTrail.jsx';
import CampusMap from './components/CampusMap/CampusMap.jsx';
import { FEATURE_FLAGS } from './utils/featureFlags.js';
// --- STYLES ---
import './styles/themes.css';

import styles from './App.module.css';



const DashboardLayout = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const location = useLocation();
  const { theme } = useTheme();
  const isClassic = theme === 'dark';

  // Always auto-collapse the sidebar when navigating between sections/routes
  React.useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  React.useEffect(() => {
    if (isClassic) {
      document.body.style.backgroundColor = '#140305';
      document.documentElement.style.backgroundColor = '#140305';
    } else {
      document.body.style.backgroundColor = '';
      document.documentElement.style.backgroundColor = '';
    }
    return () => {
      document.body.style.backgroundColor = '';
      document.documentElement.style.backgroundColor = '';
    };
  }, [isClassic]);

  const toggleSidebar = React.useCallback(() => {
    setSidebarOpen((prev) => !prev);
  }, []);

  return (
    <div className={`${styles.app} ${isClassic ? styles.appClassicHomepage : ''}`}>
      <Header sidebarOpen={sidebarOpen} toggleSidebar={toggleSidebar} />
      <div className={styles.mainContent}>
        <Sidebar isOpen={sidebarOpen} toggleSidebar={toggleSidebar} />
        <div className={`${styles.contentWrapper} ${!sidebarOpen ? styles.contentWrapperSidebarClosed : ''}`}>
          {React.cloneElement(children, { toggleSidebar, sidebarOpen })}
        </div>
      </div>
    </div>
  );
};

const IgpRoleWorkspace = () => {
  const { userRole } = useAuth();
  const navigate = useNavigate();
  const roleMode =
    userRole === 'representative'
      ? 'vending'
      : userRole === 'governor'
        ? 'lockers'
        : 'full';
  const heading =
    roleMode === 'vending'
      ? 'Vendo Machine Collections'
      : roleMode === 'lockers'
        ? 'Campus Lockers Management'
        : 'IGP Projects & Lockers';

  return (
    <div style={{ padding: '1.5rem', maxWidth: '1400px', margin: '0 auto' }}>
      <h1 style={{ fontFamily: "'Cinzel', Georgia, serif", color: '#ffea9f', margin: '0 0 1rem', fontSize: '1.6rem' }}>
        {heading}
      </h1>
      <IgpProjectManager
        roleMode={roleMode}
        onNavigateToMap={FEATURE_FLAGS.CAMPUS_MAP_ENABLED ? (buildingId) => navigate('/campus-map', { state: { selectedBuildingId: buildingId } }) : null}
      />
    </div>
  );
};

function App() {
  return (
    // NOTE: Removed <BrowserRouter> and <CardProvider> here as they are now in main.jsx
    <ThemeProvider>
      <AuthProvider>
        <InventoryProvider>
          <FinanceProvider>
            <Routes>
              {/* ========================================
            PUBLIC ROUTES (No Sidebar/Header)
            ======================================== */}
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Login initialMode="register" />} />

              {/* ========================================
            DASHBOARD ROUTES (Wrapped in Layout)
            ======================================== */}

              {/* 1. Public Dashboard Pages */}
              <Route path="/" element={
                <DashboardLayout>
                  <Homepage />
                </DashboardLayout>
              } />

              {/* 1.1 ORDER PLACEMENT (UNIFIED PLACE & TRACK ORDER) */}
              <Route path="/order" element={
                <ProtectedRoute
                  allowGuest
                  allowedRoles={ROUTE_ALLOWED_ROLES['/order']}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need to be signed in to access order placement."
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <OrderHub />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 1.2 ORDER TRACKING (DEEP-LINK COMPATIBILITY -> ORDER HUB) */}
              <Route path="/track-order" element={
                <ProtectedRoute
                  allowGuest
                  allowedRoles={ROUTE_ALLOWED_ROLES['/track-order']}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need to be signed in to track orders."
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <OrderHub />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 2. ADMIN ONLY ROUTES */}
              <Route path="/admin" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/admin']}
                  requiredPermissions={['canManageUsers']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="Administrator access is required to view the admin dashboard."
                        requiredRole="admin"
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <AdminPage />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 2.1 ADMIN USER MANAGEMENT */}
              <Route path="/admin/users" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/admin/users']}
                  requiredPermissions={['canManageUsers']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need user management permissions to access this page."
                        requiredPermissions={['canManageUsers']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <UserManagement />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 2.2 ADMIN AUDIT TRAIL */}
              <Route path="/admin/audit" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/admin/audit']}
                  requiredPermissions={['canManageUsers', 'canViewFinance']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need audit or finance oversight permissions to view the System Trail."
                        requiredPermissions={['canManageUsers', 'canViewFinance']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <AuditTrail />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 3. FINANCE DASHBOARD */}
              <Route path="/finance" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/finance']}
                  requiredPermissions={['canViewFinance']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need finance viewing permissions to access the finance dashboard."
                        requiredPermissions={['canViewFinance']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <FinanceDashboard />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 3.1 STANDALONE IGP PROJECTS (Representatives -> Vendo Machine, Governors -> Campus Lockers) */}
              <Route path="/igp-projects" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/igp-projects']}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="Only Representatives, Governors, or Finance Officers can access IGP Projects & Lockers."
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <IgpRoleWorkspace />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 4. INVENTORY MANAGEMENT */}
              <Route path="/inventory" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/inventory']}
                  requiredPermissions={['canManageProducts']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need merchandise management permissions to access inventory."
                        requiredPermissions={['canManageProducts']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <InventoryManagement />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 5. COMMERCE HUB */}
              <Route path="/commerce" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/commerce']}
                  requiredPermissions={['canManageOrders']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need order management permissions to access the commerce hub."
                        requiredPermissions={['canManageOrders']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <CommerceHub />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 6. DOCUMENTS */}
              <Route path="/documents" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/documents']}
                  requiredPermissions={['canExportData']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need data export permissions to access documents."
                        requiredPermissions={['canExportData']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <DocumentDashboard />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 6.9 SECTIONS & CONTRIBUTIONS (UNIFIED CLASS ROSTER & DEATH AID — AUTHENTICATED NON-GUEST ONLY) */}
              <Route path="/sections-contributions" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/sections-contributions']}
                  requiredPermissions={['canSubmitRoster']}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="Sign in with a verified student or officer account to access Sections and Contributions. Guest access is restricted."
                        requiredPermissions={['canSubmitRoster']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <SectionsAndContributions />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 7. REPORTS / ROSTER REGISTRY */}
              <Route path="/reports" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/reports']}
                  requiredPermissions={['canSubmitRoster']}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="Sign in with a verified student or officer account to submit a class roster. Guest access is restricted."
                        requiredPermissions={['canSubmitRoster']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <ClassUpload />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 7b. DEATH AID COLLECTION & REMITTANCE */}
              <Route path="/death-aid" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/death-aid']}
                  requiredPermissions={['canSubmitRoster']}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="Sign in with a verified student or officer account to access Death Aid contributions. Guest access is restricted."
                        requiredPermissions={['canSubmitRoster']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <DeathAid />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 8. ANNOUNCEMENTS */}
              <Route path="/announcement" element={
                <ProtectedRoute
                  allowedRoles={ROUTE_ALLOWED_ROLES['/announcement']}
                  requiredPermissions={['canSendNotifications']}
                  anyPermission={true}
                  customAccessDenied={
                    <DashboardLayout>
                      <AccessDenied
                        message="You need notification sending permissions to access announcements."
                        requiredPermissions={['canSendNotifications']}
                        showUserInfo={true}
                      />
                    </DashboardLayout>
                  }
                >
                  <DashboardLayout>
                    <Announcement />
                  </DashboardLayout>
                </ProtectedRoute>
              } />

              {/* 9. CAMPUS INTERACTIVE 2D EAGLE-EYE MAP (Standby while CAMPUS_MAP_ENABLED is false) */}
              <Route path="/campus-map" element={
                FEATURE_FLAGS.CAMPUS_MAP_ENABLED ? (
                  <DashboardLayout>
                    <CampusMap />
                  </DashboardLayout>
                ) : (
                  <Navigate to="/" replace />
                )
              } />

              {/* 4. CATCH ALL */}
              <Route path="*" element={<div>404 - Page Not Found</div>} />

            </Routes>
          </FinanceProvider>
        </InventoryProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;