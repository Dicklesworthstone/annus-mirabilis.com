/**
 * The one namespace registry for browser storage (AGENTS.md privacy: no accounts, no cookies;
 * "local reading progress, tours, notes, and predictions stay in localStorage, exportable and
 * clearable"). Every key or key prefix this site writes has exactly one owner here, so a
 * pre-paint script can never spell a key differently from the module that reads it later, and
 * two features can never collide on one namespace.
 */

export type StorageKind = "setting" | "document";

interface BaseRegistration {
  readonly key: string;
  readonly ownerBeadId: string;
  readonly exportable: boolean;
  readonly clearable: boolean;
  readonly maxBytes: number;
  readonly schemaVersion: number;
  readonly label: string;
}

/** One short string under `am:settings:v1:`, read before first paint when `prePaint` is true. */
export interface SettingRegistration extends BaseRegistration {
  readonly kind: "setting";
  readonly prePaint: boolean;
  readonly allowedValues: readonly string[];
  readonly defaultValue: string;
}

/** One JSON document with its own `schemaVersion`, migrated forward on read. */
export interface DocumentRegistration extends BaseRegistration {
  readonly kind: "document";
}

export type KeyRegistration = SettingRegistration | DocumentRegistration;

export const SETTINGS_KEY_PREFIX = "am:settings:v1:";

const NOTEBOOK_ORIGINAL_MAX_BYTES = 1_048_576;
// An older notebook may hold 500 capstones. Each empty-drawing migration adds 41 ASCII
// characters, counted as 82 bytes by browser storage. Keep that exact migration reserve.
const NOTEBOOK_DRAWING_MIGRATION_RESERVE_BYTES = 41_000;

export class DuplicateKeyRegistrationError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`Storage key "${key}" is registered more than once.`);
    this.name = "DuplicateKeyRegistrationError";
    this.key = key;
  }
}

export class InvalidKeyRegistrationError extends Error {
  readonly key: string;
  constructor(key: string, reason: string) {
    super(`Storage key "${key}" is invalid: ${reason}`);
    this.name = "InvalidKeyRegistrationError";
    this.key = key;
  }
}

function validateEntry(entry: KeyRegistration): void {
  if (!entry.key.trim())
    throw new InvalidKeyRegistrationError(entry.key, "the key must be non-empty.");
  if (entry.kind === "setting") {
    if (!entry.key.startsWith(SETTINGS_KEY_PREFIX)) {
      throw new InvalidKeyRegistrationError(
        entry.key,
        `every setting key must use the "${SETTINGS_KEY_PREFIX}" prefix.`,
      );
    }
    if (entry.allowedValues.length === 0)
      throw new InvalidKeyRegistrationError(
        entry.key,
        "a setting must declare at least one allowed value.",
      );
    if (!entry.allowedValues.includes(entry.defaultValue)) {
      throw new InvalidKeyRegistrationError(
        entry.key,
        `the default value "${entry.defaultValue}" is not among its allowed values.`,
      );
    }
  }
  if (entry.maxBytes <= 0 || !Number.isFinite(entry.maxBytes)) {
    throw new InvalidKeyRegistrationError(entry.key, "maxBytes must be a positive finite number.");
  }
  if (!Number.isInteger(entry.schemaVersion) || entry.schemaVersion < 1) {
    throw new InvalidKeyRegistrationError(entry.key, "schemaVersion must be a positive integer.");
  }
  if (!entry.ownerBeadId.trim())
    throw new InvalidKeyRegistrationError(entry.key, "ownerBeadId is required.");
  if (!entry.label.trim()) throw new InvalidKeyRegistrationError(entry.key, "label is required.");
}

export interface KeyRegistry {
  get(key: string): KeyRegistration | undefined;
  has(key: string): boolean;
  all(): readonly KeyRegistration[];
  settings(): readonly SettingRegistration[];
  documents(): readonly DocumentRegistration[];
  /** The exact set the build-time pre-paint injection emits: every setting with `prePaint: true`. */
  prePaintSettings(): readonly SettingRegistration[];
}

/**
 * Builds a registry from a flat entry list, validating every entry and rejecting a duplicate
 * key. Exposed as a factory (rather than only a singleton) so both the real seed list and a
 * fixture list with a planted duplicate can be constructed and tested the same way.
 */
export function createKeyRegistry(entries: readonly KeyRegistration[]): KeyRegistry {
  const byKey = new Map<string, KeyRegistration>();
  for (const entry of entries) {
    validateEntry(entry);
    if (byKey.has(entry.key)) throw new DuplicateKeyRegistrationError(entry.key);
    byKey.set(entry.key, entry);
  }
  const frozen = Object.freeze([...entries]);
  return Object.freeze({
    get: (key: string) => byKey.get(key),
    has: (key: string) => byKey.has(key),
    all: () => frozen,
    settings: () => frozen.filter((e): e is SettingRegistration => e.kind === "setting"),
    documents: () => frozen.filter((e): e is DocumentRegistration => e.kind === "document"),
    prePaintSettings: () =>
      frozen.filter((e): e is SettingRegistration => e.kind === "setting" && e.prePaint),
  });
}

function setting(
  suffix: string,
  ownerBeadId: string,
  prePaint: boolean,
  allowedValues: readonly string[],
  defaultValue: string,
  label: string,
  options: { exportable?: boolean; clearable?: boolean; maxBytes?: number } = {},
): SettingRegistration {
  return {
    key: `${SETTINGS_KEY_PREFIX}${suffix}`,
    kind: "setting",
    ownerBeadId,
    prePaint,
    allowedValues,
    defaultValue,
    label,
    exportable: options.exportable ?? true,
    clearable: options.clearable ?? true,
    maxBytes: options.maxBytes ?? 256,
    schemaVersion: 1,
  };
}

function document_(
  key: string,
  ownerBeadId: string,
  schemaVersion: number,
  label: string,
  options: { exportable?: boolean; clearable?: boolean; maxBytes?: number } = {},
): DocumentRegistration {
  return {
    key,
    kind: "document",
    ownerBeadId,
    schemaVersion,
    label,
    exportable: options.exportable ?? true,
    clearable: options.clearable ?? true,
    maxBytes: options.maxBytes ?? 64_000,
  };
}

/**
 * Seed registrations. `allowedValues`/`defaultValue` for theme, perspective, notation, and units
 * remain provisional until those owning beads land. The five `am-a11y-reading-only-6wwd` keys
 * (`readingOnly`, `measure`, `typeScale`, `contrast`, `paragraphSpacing`) carry that bead's
 * tested value sets. `prePaint` and `ownerBeadId` for every setting, and the full
 * `predictEntry`/`glossReasoningWords` value sets, are load-bearing.
 *
 * `detail`'s three values (`am-read-detail-axis-sfc`, landed) are load-bearing too, not a
 * placeholder: AGENTS.md's Detail axis has four readings, R0–R3, but R3 ("Historian's margin")
 * annotates R1 rather than replacing it (`html[data-lens="modern"] [data-reading="3"]` in
 * `src/reader/reader.css`) and is gated by the separate `perspective`/lens setting, not by
 * `detail`. `data-detail` itself, set by `src/reader/detail/prepaint.ts`'s `READER_PREPAINT`,
 * only ever takes "0" | "1" | "2".
 */
export const DISCOVERY_NOTE_KEYS = Object.freeze({
  "light-quanta": "am:discovery-notes:v1:light-quanta",
  "brownian-motion": "am:discovery-notes:v1:brownian-motion",
  "special-relativity": "am:discovery-notes:v1:special-relativity",
  "mass-energy": "am:discovery-notes:v1:mass-energy",
});
/** Editable capstone drafts, independently exportable and clearable in /your-data/. */
export const CAPSTONE_WORKSHEET_KEYS = Object.freeze({
  "light-quanta": "am:capstone-worksheet:v1:light-quanta",
  "brownian-motion": "am:capstone-worksheet:v1:brownian-motion",
  "special-relativity": "am:capstone-worksheet:v1:special-relativity",
  "mass-energy": "am:capstone-worksheet:v1:mass-energy",
});
/**
 * One discovery investigation per paper: the reader's pinned prediction, the laboratory readings
 * they captured beside it, and their explanation.
 *
 * NOT `am:journeys:v1`, for two reasons that are both arithmetic rather than taste. That key is
 * registered at 64,000 bytes and `INVESTIGATION_LIMITS.bytes` bounds ONE investigation at 262,144,
 * so it cannot hold one; and it is owned by `am-disc-journey-framework-umbg` for fork and stage
 * choices, and a key has one owner here. `specs.ts` publishes exactly one investigation per paper,
 * so the shape that fits is the one the two families above already use.
 */
export const INVESTIGATION_KEYS = Object.freeze({
  "light-quanta": "am:investigations:v1:light-quanta",
  "brownian-motion": "am:investigations:v1:brownian-motion",
  "special-relativity": "am:investigations:v1:special-relativity",
  "mass-energy": "am:investigations:v1:mass-energy",
});
/** Chapter tasks have separate slots, so another task never replaces a journey's saved work. */
export const CHAPTER_INVESTIGATION_KEYS = Object.freeze({
  "ppe-brownian-motion-s0-s3": "am:investigations:v1:ppe-brownian-motion-s0-s3",
  "ppe-special-relativity-s6": "am:investigations:v1:ppe-special-relativity-s6",
  "ppe-special-relativity-s9-s10": "am:investigations:v1:ppe-special-relativity-s9-s10",
});
const CHAPTER_INVESTIGATION_NAMES: Readonly<
  Record<keyof typeof CHAPTER_INVESTIGATION_KEYS, string>
> = {
  "ppe-brownian-motion-s0-s3": "Brownian motion: molecular kicks and a concentration gradient",
  "ppe-special-relativity-s6": "Special relativity: magnet and conductor",
  "ppe-special-relativity-s9-s10": "Special relativity: two transverse masses",
};
/** Each paper by the name the rest of the site uses, for the label /your-data/ shows. */
const DISCOVERY_PAPER_NAMES: Readonly<Record<keyof typeof DISCOVERY_NOTE_KEYS, string>> = {
  "light-quanta": "Light quanta",
  "brownian-motion": "Brownian motion",
  "special-relativity": "Special relativity",
  "mass-energy": "Mass and energy",
};

export const SEED_ENTRIES: readonly KeyRegistration[] = [
  // Pre-paint settings (data attributes on <html> before first paint).
  setting(
    "theme",
    "am-design-themes-typography-288q",
    true,
    ["annalen", "kramgasse-night"],
    "annalen",
    "Reading theme",
  ),
  setting(
    "detail",
    "am-read-detail-axis-sfc",
    true,
    ["0", "1", "2"],
    "1",
    "Detail (reading depth)",
  ),
  setting(
    "perspective",
    "am-read-perspective-toggle-abd",
    true,
    ["paper", "modern"],
    "paper",
    "Perspective (paper or modern lens)",
  ),
  setting(
    "notation",
    "am-read-perspective-toggle-abd",
    true,
    ["printed", "modern"],
    "printed",
    "Notation (printed or modern symbols)",
  ),
  setting(
    "units",
    "am-read-perspective-toggle-abd",
    true,
    ["historical", "modern"],
    "historical",
    "Units (historical or modern constants)",
  ),
  setting(
    "readingOnly",
    "am-a11y-reading-only-6wwd",
    true,
    ["off", "on"],
    "off",
    "Reading-only mode",
  ),
  setting(
    "measure",
    "am-a11y-reading-only-6wwd",
    true,
    ["narrow", "default", "wide"],
    "default",
    "Line length",
  ),
  setting(
    "typeScale",
    "am-a11y-reading-only-6wwd",
    true,
    ["100", "112", "125", "150"],
    "100",
    "Type size",
  ),
  setting(
    "contrast",
    "am-a11y-reading-only-6wwd",
    true,
    ["default", "high"],
    "default",
    "Contrast",
  ),
  setting(
    "paragraphSpacing",
    "am-a11y-reading-only-6wwd",
    true,
    ["default", "relaxed"],
    "default",
    "Paragraph spacing",
  ),
  // Settings that never join the pre-paint injection: neither changes the first painted frame.
  setting(
    "predictEntry",
    "am-inst-predict-mode-ti7m",
    false,
    ["predict-first", "worked-example-first", "explore-directly"],
    "predict-first",
    "How an instrument opens: predict first, an example first, or explore",
  ),
  setting(
    "glossReasoningWords",
    "am-read-gloss-face-lp2",
    false,
    ["on", "off"],
    "off",
    "Gloss reasoning-words toggle",
  ),

  // Separate documents: discovery drafts never overwrite the general notebook or predictions.
  ...(Object.keys(DISCOVERY_NOTE_KEYS) as (keyof typeof DISCOVERY_NOTE_KEYS)[]).map((paper) =>
    document_(
      DISCOVERY_NOTE_KEYS[paper],
      "am-read-notebook-tde",
      1,
      `Discovery notes: ${DISCOVERY_PAPER_NAMES[paper]}`,
      {
        maxBytes: 128_000,
      },
    ),
  ),

  ...(Object.keys(CAPSTONE_WORKSHEET_KEYS) as (keyof typeof CAPSTONE_WORKSHEET_KEYS)[]).map(
    (paper) =>
      document_(
        CAPSTONE_WORKSHEET_KEYS[paper],
        "am-disc-capstones-infra-3352",
        2,
        `Capstone worksheet: ${DISCOVERY_PAPER_NAMES[paper]}`,
        { maxBytes: 300_000 },
      ),
  ),

  ...(Object.keys(INVESTIGATION_KEYS) as (keyof typeof INVESTIGATION_KEYS)[]).map((paper) =>
    document_(
      INVESTIGATION_KEYS[paper],
      "am-rc1001-bridge-plan-pcjk.27",
      1,
      `Discovery investigation: ${DISCOVERY_PAPER_NAMES[paper]}`,
      { maxBytes: 300_000 },
    ),
  ),

  ...(Object.keys(CHAPTER_INVESTIGATION_KEYS) as (keyof typeof CHAPTER_INVESTIGATION_KEYS)[]).map(
    (prompt) =>
      document_(
        CHAPTER_INVESTIGATION_KEYS[prompt],
        "am-rc1001-bridge-plan-pcjk.27",
        1,
        `Chapter investigation: ${CHAPTER_INVESTIGATION_NAMES[prompt]}`,
        { maxBytes: 300_000 },
      ),
  ),

  // Documents.
  document_(
    "am:quarantine:v1",
    "am-plat-local-storage-km8f",
    1,
    "Saved data this site could not read, kept aside",
    {
      exportable: true,
      clearable: true,
      maxBytes: 128_000,
    },
  ),
  document_("am:notebook:v1", "am-read-notebook-tde", 5, "Notebook", {
    maxBytes: NOTEBOOK_ORIGINAL_MAX_BYTES + NOTEBOOK_DRAWING_MIGRATION_RESERVE_BYTES,
  }),
  // Which saved place the reader dismissed "Continue where you left off" for (reader/notebook/browser.ts).
  document_(
    "am:notebook-recap:v1",
    "am-read-notebook-tde",
    1,
    "The “continue where you left off” line you dismissed",
    {
      maxBytes: 1_024,
    },
  ),
  document_("am:tours:v1", "am-tours-infra-g518", 1, "Progress on guided reading paths"),
  document_("am:predictions:v1", "am-inst-predict-mode-ti7m", 1, "Saved predictions"),
  document_(
    "am:journeys:v1",
    "am-disc-journey-framework-umbg",
    1,
    "Your choices and progress in Discover",
    {
      exportable: true,
      clearable: true,
      maxBytes: 64_000,
    },
  ),
  // Kept only when the reader presses "Keep these observations on this device" (kitchen mode).
  document_(
    "am:kitchen:v1",
    "am-bm-07-kitchen-mode-mays",
    2,
    "Kitchen sessions you chose to keep: observations and analysis choices, never video",
    {
      exportable: true,
      clearable: true,
      maxBytes: 2_200_000,
    },
  ),
  document_("am:clarity:v1", "am-plat-clarity-signal-nlwr", 1, "Your “this was clear” answers"),
];

export const storageKeyRegistry: KeyRegistry = createKeyRegistry(SEED_ENTRIES);

/**
 * Ephemeral per-tab transfers use the same registration and storage primitives, but are not
 * persistent notebook documents and never appear as empty rows in /your-data/. They contain
 * pointers only, are consumed once, expire, and disappear when the tab closes.
 */
export const NOTEBOOK_RECORDING_LAUNCH_KEY = "am:notebook-recording-launch:v1";
export const sessionStorageKeyRegistry: KeyRegistry = createKeyRegistry([
  document_(
    NOTEBOOK_RECORDING_LAUNCH_KEY,
    "am-read-notebook-tde",
    1,
    "Pending saved-experiment preview in this tab",
    { exportable: false, clearable: true, maxBytes: 1024 },
  ),
]);
