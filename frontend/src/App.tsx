import { Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell";
import { SessionProvider } from "./lib/session";
import Command from "./pages/Command";
import Placeholder from "./pages/Placeholder";

export default function App() {
  return (
    <SessionProvider>
      <Shell>
        <Routes>
          <Route path="/" element={<Command />} />
          <Route path="/incidents/:id" element={<Placeholder title="Incident" />} />
          <Route path="/replay" element={<Placeholder title="Simulia replay" />} />
          <Route path="/readiness" element={<Placeholder title="Readiness" />} />
          <Route path="/history" element={<Placeholder title="History" />} />
          <Route path="/report" element={<Placeholder title="Report intake" />} />
          <Route path="/hostels/:key" element={<Placeholder title="Hostel" />} />
          <Route path="/audit" element={<Placeholder title="Audit" />} />
          <Route path="/about" element={<Placeholder title="About the data" />} />
          <Route path="*" element={<Placeholder title="Page not found" />} />
        </Routes>
      </Shell>
    </SessionProvider>
  );
}
