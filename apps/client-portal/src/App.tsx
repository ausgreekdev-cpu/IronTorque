import { useEffect, useState } from "react";
import type { ClientPortalJobDto } from "@irontorque/core";

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; data: ClientPortalJobDto }
  | { kind: "error"; message: string };

const aud = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
});

export function App() {
  const [state, setState] = useState<LoadState>({ kind: "idle" });

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      setState({ kind: "idle" });
      return;
    }
    let cancelled = false;
    setState({ kind: "loading" });
    fetch(`/.netlify/functions/portal-job?token=${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("invalid");
        return (await res.json()) as ClientPortalJobDto;
      })
      .then((data) => {
        if (!cancelled) setState({ kind: "ready", data });
      })
      .catch(() => {
        if (!cancelled) {
          setState({
            kind: "error",
            message: "This link is invalid or has expired. Please contact the workshop for a new link.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="shell">
      <h1>Your job status</h1>
      {state.kind === "idle" && (
        <p>
          Open the secure link from your IronTorque workshop email or SMS to view
          this job, its quote and any invoices.
        </p>
      )}
      {state.kind === "loading" && <p>Loading your job…</p>}
      {state.kind === "error" && <p role="alert">{state.message}</p>}
      {state.kind === "ready" && (
        <section>
          <h2>{state.data.job.title}</h2>
          <p>Status: {state.data.job.status}</p>
          {state.data.job.scheduled_at && (
            <p>Scheduled: {new Date(state.data.job.scheduled_at).toLocaleString("en-AU")}</p>
          )}
          <h3>Quotes</h3>
          {state.data.quotes.length === 0 ? (
            <p>No quotes yet.</p>
          ) : (
            <ul>
              {state.data.quotes.map((q) => (
                <li key={q.id}>
                  {q.status} — {aud.format(q.total_cents / 100)}
                </li>
              ))}
            </ul>
          )}
          <h3>Invoices</h3>
          {state.data.invoices.length === 0 ? (
            <p>No invoices yet.</p>
          ) : (
            <ul>
              {state.data.invoices.map((i) => (
                <li key={i.id}>
                  {i.status} — {aud.format(i.total_cents / 100)}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
