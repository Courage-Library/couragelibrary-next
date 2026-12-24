import React from "react";
import { FAQ, FREE_VS_PRO } from "@/config/pro-plans";

/**
 * PAY-1 P1 (owner 24 Dec 2026, ROUTE-JS-BUDGET): the static parts of the Pro pricing view — the Free-vs-Pro table and the
 * FAQ — are a SERVER component, so they ship no client JS. page.tsx passes them to PricingClient as `staticSections`.
 */
export function PricingStatic() {
  return (
    <>
      <section aria-labelledby="free-vs-pro" className="flex flex-col gap-4">
        <h2 id="free-vs-pro" className="text-h2 font-semibold text-fg">
          Free and Pro, side by side
        </h2>
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-line text-left text-caption text-fg-secondary">
                <th className="p-3 font-semibold">What you get</th>
                <th className="p-3 text-center font-semibold">Free</th>
                <th className="p-3 text-center font-semibold">Pro</th>
              </tr>
            </thead>
            <tbody>
              {FREE_VS_PRO.map((r) => (
                <tr key={r.label} className="border-b border-line last:border-0">
                  <td className="p-3 text-fg">{r.label}</td>
                  <Cell v={r.free} />
                  <Cell v={r.pro} />
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="pro-faq" className="flex flex-col gap-4">
        <h2 id="pro-faq" className="text-h2 font-semibold text-fg">
          Questions
        </h2>
        <div className="grid gap-4 md:grid-cols-2">
          {FAQ.map((f) => (
            <div key={f.q} className="rounded-card border border-line bg-surface p-4 text-body-sm">
              <p className="font-semibold text-fg">{f.q}</p>
              <p className="text-fg-secondary">{f.a}</p>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function Cell({ v }: { v: string | true | null }) {
  if (v === true)
    return (
      <td className="p-3 text-center font-semibold text-success-800">
        <span aria-label="Included">✓</span>
      </td>
    );
  if (v === null)
    return (
      <td className="p-3 text-center text-fg-secondary">
        <span aria-label="Not included">—</span>
      </td>
    );
  return <td className="p-3 text-center text-fg">{v}</td>;
}
