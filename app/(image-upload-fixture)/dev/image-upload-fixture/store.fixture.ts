import "server-only";

/**
 * CF-IMAGES-HEALTH screenshot fixture: the last processed image per kind, kept IN MEMORY of this one local server
 * process (nothing is written anywhere). The page shows it as the "current" image and in the facts panel.
 */
export type FixtureResult = {
  kind: "logo" | "brand" | "content";
  label: string;
  dataUrl: string;
  storedAt: string;
  format: string;
  width: number;
  height: number;
  bytes: number;
  inputBytes: number;
  inputHadMetadata: boolean;
  outputMetadata: string;
  note?: string;
};

const g: typeof globalThis & { __clImageUploadFixture?: Map<string, FixtureResult> } = globalThis;
export const fixtureResults: Map<string, FixtureResult> = (g.__clImageUploadFixture ??= new Map());
