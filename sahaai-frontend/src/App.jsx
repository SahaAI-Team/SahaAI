import { useEffect } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { isNativeApp } from "./lib/pwa";
import { setupNativeShell } from "./lib/native";

import Landing from "./pages/Landing";
import Login from "./pages/Login";
import Register from "./pages/Register";
import AppLayout from "./pages/AppLayout";
import NotFound from "./pages/NotFound";
import { ProtectedRoute, RoleRoute } from "./components/ProtectedRoute";

import BrowseWorkers from "./pages/household/BrowseWorkers";
import WorkerProfileView from "./pages/household/WorkerProfileView";
import HouseholdComplaints from "./pages/household/HouseholdComplaints";

import MyWorkerProfile from "./pages/worker/MyWorkerProfile";
import MyReviews from "./pages/worker/MyReviews";
import WorkerComplaints from "./pages/worker/WorkerComplaints";

import MyBookings from "./pages/MyBookings";
import BookingDetail from "./pages/BookingDetail";
import Earnings from "./pages/Earnings";
import AdminComplaints from "./pages/admin/AdminComplaints";

function RoleHome() {
  const { user } = useAuth();
  if (user?.role === "worker") return <Navigate to="/app/bookings" replace />;
  if (user?.role === "admin") return <Navigate to="/app/admin/complaints" replace />;
  return <Navigate to="/app/browse" replace />;
}

function ComplaintsRouter() {
  const { user } = useAuth();
  return user?.role === "worker" ? <WorkerComplaints /> : <HouseholdComplaints />;
}

export default function App() {
  const navigate = useNavigate();
  useEffect(() => {
    let cleanup = () => {};
    setupNativeShell(navigate).then((fn) => (cleanup = fn));
    return () => cleanup();
  }, [navigate]);

  return (
    <Routes>
      {/* The Android app opens straight into the app (login if signed out); the web shows the landing page */}
      <Route path="/" element={isNativeApp() ? <Navigate to="/app" replace /> : <Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />

      <Route element={<ProtectedRoute />}>
        <Route path="/app" element={<AppLayout />}>
          <Route index element={<RoleHome />} />

          {/* Household-only */}
          <Route element={<RoleRoute roles={["household"]} />}>
            <Route path="browse" element={<BrowseWorkers />} />
            <Route path="workers/:id" element={<WorkerProfileView />} />
          </Route>

          {/* Worker-only */}
          <Route element={<RoleRoute roles={["worker"]} />}>
            <Route path="profile" element={<MyWorkerProfile />} />
            <Route path="reviews" element={<MyReviews />} />
          </Route>

          {/* Shared between household + worker (each renders its own view) */}
          <Route element={<RoleRoute roles={["household", "worker"]} />}>
            <Route path="bookings" element={<MyBookings />} />
            <Route path="bookings/:id" element={<BookingDetail />} />
            <Route path="complaints" element={<ComplaintsRouter />} />
            <Route path="earnings" element={<Earnings />} />
          </Route>

          {/* Admin-only */}
          <Route element={<RoleRoute roles={["admin"]} />}>
            <Route path="admin/complaints" element={<AdminComplaints />} />
          </Route>
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
