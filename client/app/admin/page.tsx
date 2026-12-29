"use client";

import { useCallback, useEffect, useState } from "react";
import AdminLogin from "@/components/AdminLogin";
import AdminDashboard from "@/components/AdminDashboard";

export default function AdminPage() {
  const [admin, setAdmin] = useState<{ id: string; email: string } | null>(null);
  const [checked, setChecked] = useState(false);

  const refresh = useCallback(async () => {
    // A dropped connection used to leave this on "Loading..." for good, so
    // keep asking quietly until there is an answer.
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const res = await fetch("/api/admin/session");
        setAdmin(res.ok ? (await res.json()).admin : null);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    setChecked(true);
  }, []);

  // Started just after the first paint, not inside it, so the loading
  // state set at the top of the loader does not force an immediate re-render.
  useEffect(() => {
    queueMicrotask(() => refresh());
  }, [refresh]);

  if (!checked) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <p className="text-zinc-500">Loading...</p>
      </main>
    );
  }

  return admin ? (
    <AdminDashboard admin={admin} onLogout={refresh} />
  ) : (
    <AdminLogin onAuthenticated={refresh} />
  );
}
