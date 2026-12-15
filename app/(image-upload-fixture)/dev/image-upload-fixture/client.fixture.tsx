"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { LogoDrawer } from "@/components/admin/logos/logo-drawer";
import { BrandPanel } from "@/components/admin/settings/brand-panel";
import { AdminBulkImportStudio } from "@/components/admin/admin-bulk-import-studio";
import { fixtureBrandUpload, fixtureContentUpload, fixtureLogoUpload } from "./actions.fixture";
import type { FixtureResult } from "./store.fixture";

export type ImageFixtureScreen = "logo" | "brand" | "bulk";

/** the REAL logo drawer / brand panel / bulk studio, with their upload action replaced by a fixture action (stores nothing) */
export function ImageUploadFixture({ screen, results }: { screen: ImageFixtureScreen; results: FixtureResult[] }) {
  const router = useRouter();
  const [saved, setSaved] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const logo = results.find((r) => r.kind === "logo");
  const brand = results.find((r) => r.kind === "brand");
  return (
    <div className="space-y-5">
      <p className="rounded-control border border-warning-200 bg-warning-50 p-3 text-[13px] text-warning-900" role="note">
        Screenshot fixture (local only): the real admin panel; the upload runs the real server image pipeline, but nothing is stored.
      </p>
      {screen === "logo" && (
        <>
          {saved && <p className="text-[14px] font-semibold text-success-700" role="status">{saved}</p>}
          <LogoDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            mode={{ kind: "ORG", id: "11111111-1111-4111-8111-111111111111", name: "Example Recruitment Board" }}
            current={logo ? { src: logo.dataUrl, alt: "Example Recruitment Board logo" } : null}
            previewExamTitle="Example Board Exam 2027"
            canRemove={false}
            onDone={() => {
              setSaved("Saved. The logo was processed by the server pipeline (fixture: not stored).");
              setDrawerOpen(false);
              router.refresh();
            }}
            uploadAction={fixtureLogoUpload}
          />
        </>
      )}
      {screen === "brand" && <BrandPanel current={brand ? { brand_header_logo: { src: brand.dataUrl, alt: "Courage Library" } } : {}} uploadAction={fixtureBrandUpload} />}
      {screen === "bulk" && <AdminBulkImportStudio categories={[]} sections={[]} uploadImage={fixtureContentUpload} />}
      {results.length > 0 && (
        <section className="rounded-card border border-line bg-surface p-4" data-fixture-facts="" aria-label="What the server stored">
          <h2 className="text-[15px] font-bold text-fg">What the server pipeline produced (would be stored)</h2>
          <ul className="mt-2 space-y-2 text-[13px] text-fg-secondary">
            {results.map((r) => (
              <li key={r.label}>
                <span className="font-semibold text-fg">{r.label}</span> — {r.format.toUpperCase()} {r.width} × {r.height}, {(r.bytes / 1024).toFixed(1)} KB (sent {(r.inputBytes / 1024).toFixed(1)} KB
                {r.inputHadMetadata ? ", which carried EXIF / GPS" : ""}) · metadata left: <strong className="text-fg">{r.outputMetadata}</strong> · path: <code>{r.storedAt}</code>
                {r.note ? ` · ${r.note}` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
