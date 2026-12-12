import { Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell";
import { SessionProvider } from "./lib/session";
import Command from "./pages/Command";
import History from "./pages/History";
import HostelPage from "./pages/Hostel";
import IncidentPage from "./pages/Incident";
import Placeholder from "./pages/Placeholder";
import Replay from "./pages/Replay";
import Report from "./pages/Report";

export default function App() {
  return (
    <SessionProvider>
      <Shell>
        <Routes>
          <Route path="/" element={<Command />} />
          <Route path="/incidents/:id" element={<IncidentPage />} />
          <Route path="/replay" element={<Replay />} />
          <Route path="/readiness" element={<Placeholder title="Readiness" />} />
          <Route path="/history" element={<History />} />
          <Route path="/report" element={<Report />} />
          <Route path="/hostels/:key" element={<HostelPage />} />
          <Route path="/audit" element={<Placeholder title="Audit" />} />
          <Route path="/about" element={<Placeholder title="About the data" />} />
          <Route path="*" element={<Placeholder title="Page not found" />} />
        </Routes>
      </Shell>
    </SessionProvider>
  );
}
