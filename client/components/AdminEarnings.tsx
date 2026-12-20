"use client";

import { useEffect, useState } from "react";
import AdminSection from "./AdminSection";

type Period = { sales: number; spotlight: number; boost: number; gross: number; fees: number; refunds: number; kept: number };
type Data = {
  periods: Record<"today" | "week" | "month" | "all", Period>;
  disputes: number;
  account: { available: number; pending: number; payouts: { amount: number; arrival: number; status: string }[] };
};

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const LABEL = { today: "Today", week: "This week", month: "This month", all: "All time" } as const;

export default function AdminEarnings() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<keyof typeof LABEL>("month");

  useEffect(() => {
    fetch("/api/admin/earnings", { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
        setData(body);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Couldn't load earnings"));
  }, []);

  const p = data?.periods[period];

  return (
    <AdminSection
      title="Earnings"
      defaultOpen
      description="What Spotlights and Battle Boosts have earned, read from Stripe each time you open this tab. Only MOTR's own checkouts are counted, not the submission fees on musicontherox.com. Balance and payouts are for the whole Stripe account, so those do include the website's fees."
    >
      {error ? (
        <p className="text-nope text-sm">Couldn&apos;t load earnings: {error}</p>
      ) : !data || !p ? (
        <p className="text-muted text-sm">Asking Stripe...</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(LABEL) as (keyof typeof LABEL)[]).map((k) => (
              <button
                key={k}
                onClick={() => setPeriod(k)}
                className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${
                  period === k ? "bg-gold text-bg" : "border-edge text-muted hover:text-ink border"
                }`}
              >
                {LABEL[k]}
              </button>
            ))}
          </div>

          <div className="border-gold/40 bg-gold/5 mt-4 rounded-2xl border p-4 text-center">
            <p className="text-muted text-xs font-semibold uppercase tracking-widest">You kept</p>
            <p className="text-gold mt-1 text-4xl font-semibold">{money(p.kept)}</p>
            <p className="text-muted mt-1 text-sm">
              {p.sales} {p.sales === 1 ? "sale" : "sales"}: {p.spotlight} Spotlight, {p.boost} Battle Boost
            </p>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <Box label="Paid by buyers" value={money(p.gross)} />
            <Box label="Stripe's fees" value={money(p.fees)} />
            <Box label="Refunded" value={money(p.refunds)} />
          </div>
          {data.disputes > 0 && (
            <p className="text-nope mt-3 text-sm font-semibold">
              {data.disputes} {data.disputes === 1 ? "purchase is" : "purchases are"} disputed. Check Stripe.
            </p>
          )}

          <h3 className="text-muted mt-6 text-xs font-semibold uppercase tracking-widest">Whole Stripe account</h3>
          <div className="mt-2 grid grid-cols-2 gap-2 text-center">
            <Box label="Ready to pay out" value={money(data.account.available)} />
            <Box label="On its way" value={money(data.account.pending)} />
          </div>

          {data.account.payouts.length > 0 && (
            <ul className="border-edge divide-edge mt-3 divide-y rounded-xl border text-sm">
              {data.account.payouts.map((x, i) => (
                <li key={`${i}-${x.arrival}`} className="flex items-center justify-between px-3 py-2.5">
                  <span className="text-muted">
                    {new Date(x.arrival).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                    {" · "}
                    {x.status === "paid" ? "Paid to your bank" : x.status === "in_transit" ? "On its way to your bank" : x.status === "pending" ? "Scheduled" : x.status}
                  </span>
                  <span className="font-semibold">{money(x.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </AdminSection>
  );
}

function Box({ label, value }: { label: string; value: string }) {
  return (
    <div className="border-edge bg-surface rounded-xl border px-2 py-3">
      <p className="text-base font-semibold">{value}</p>
      <p className="text-muted text-[11px]">{label}</p>
    </div>
  );
}
