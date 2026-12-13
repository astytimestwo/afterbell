import { Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell";
import { SessionProvider } from "./lib/session";
import About from "./pages/About";
import Audit from "./pages/Audit";
import Command from "./pages/Command";
import History from "./pages/History";
import HostelPage from "./pages/Hostel";
import IncidentPage from "./pages/Incident";
import Placeholder from "./pages/Placeholder";
import Presentation from "./pages/Presentation";
import Readiness from "./pages/Readiness";
import Replay from "./pages/Replay";
import Report from "./pages/Report";

// "/" is the presentation for first-time visitors; the tool itself starts at /command.
export default function App() {
  return (
    <SessionProvider>
      <Routes>
        <Route path="/" element={<Presentation />} />
        <Route
          path="*"
          element={
            <Shell>
              <Routes>
                <Route path="/command" element={<Command />} />
                <Route path="/incidents/:id" element={<IncidentPage />} />
                <Route path="/replay" element={<Replay />} />
                <Route path="/readiness" element={<Readiness />} />
                <Route path="/history" element={<History />} />
                <Route path="/report" element={<Report />} />
                <Route path="/hostels/:key" element={<HostelPage />} />
                <Route path="/audit" element={<Audit />} />
                <Route path="/about" element={<About />} />
                <Route path="*" element={<Placeholder title="Page not found" />} />
              </Routes>
            </Shell>
          }
        />
      </Routes>
    </SessionProvider>
  );
}
