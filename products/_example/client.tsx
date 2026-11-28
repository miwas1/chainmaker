import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import config from "./product.config";

type Health = "checking" | "ok" | "unreachable";

function App() {
  const [health, setHealth] = useState<Health>("checking");

  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json() as Promise<{ ok?: boolean }>)
      .then((body) => setHealth(body.ok ? "ok" : "unreachable"))
      .catch(() => setHealth("unreachable"));
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", margin: "4rem auto", maxWidth: 640 }}>
      <h1>Hello from {config.name}</h1>
      <p>
        API health: <strong data-testid="health">{health}</strong>
      </p>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
