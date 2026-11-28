import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { PublicFrame } from "./components/PublicFrame";
import { RequireAuth } from "./components/RequireAuth";
import { WorkspaceShell } from "./components/WorkspaceShell";
import { CandidatePage } from "./pages/CandidatePage";
import { ChaosPage } from "./pages/ChaosPage";
import { LoginPage } from "./pages/LoginPage";
import { OfficerPage } from "./pages/OfficerPage";
import { TrainingCentrePage } from "./pages/TrainingCentrePage";
import { VerifyPage } from "./pages/VerifyPage";

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LoginPage />} />
          <Route element={<PublicFrame />}>
            <Route path="/verify" element={<VerifyPage />} />
            <Route path="/verify/:certNo" element={<VerifyPage />} />
          </Route>
          <Route element={<RequireAuth />}>
            <Route element={<WorkspaceShell />}>
              <Route path="/centre" element={<TrainingCentrePage />} />
              <Route path="/officer" element={<OfficerPage />} />
              <Route path="/candidate" element={<CandidatePage />} />
            </Route>
          </Route>
          <Route path="/chaos" element={<ChaosPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
