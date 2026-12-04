/**
 * Public lab targets and notebook capabilities; importing this table never opens device storage
 * or loads numerical owners. A recording keeps the original tape. Its laboratory's existing
 * binding, not this navigation catalogue, checks compatibility and the checkpoint on Restore.
 */
function paperLaboratory<
  Id extends string,
  Paper extends "brownian-motion" | "light-quanta" | "special-relativity" | "mass-energy",
>(experimentId: Id, paper: Paper, anchor: string, title: string) {
  return Object.freeze({
    experimentId,
    paper,
    anchor,
    title,
    href: `/lab/${experimentId}/`,
    // These recorders may keep settings-only stops as well as scientific checkpoints. Opening
    // either is inert; the live target retains its own form/session/worker replay semantics.
    requiresScientificCheckpoint: false,
  } as const);
}

const laboratories = Object.freeze({
  "avogadro-lab": paperLaboratory(
    "avogadro-lab",
    "brownian-motion",
    "arg-bm-inference",
    "Three routes toward a molecular number",
  ),
  "light-thread": paperLaboratory(
    "light-thread",
    "light-quanta",
    "arg-lq-entropy-correspondence",
    "One pulse, three questions",
  ),
  "bm-01": Object.freeze({
    experimentId: "bm-01",
    paper: "brownian-motion",
    anchor: "arg-bm-observable",
    title: "Brownian tracer",
    href: "/lab/bm-01/",
    requiresScientificCheckpoint: false,
  } as const),
  "bm-02": paperLaboratory(
    "bm-02",
    "brownian-motion",
    "arg-bm-osmotic-suspended",
    "The osmotic partition",
  ),
  "bm-03": paperLaboratory(
    "bm-03",
    "brownian-motion",
    "arg-bm-kinetic-justification",
    "Configuration integral",
  ),
  "bm-04": paperLaboratory(
    "bm-04",
    "brownian-motion",
    "arg-bm-diffusivity",
    "Drift-diffusion balance",
  ),
  "bm-05": Object.freeze({
    experimentId: "bm-05",
    paper: "brownian-motion",
    anchor: "arg-bm-independent-steps",
    title: "Random walks",
    href: "/lab/bm-05/",
    requiresScientificCheckpoint: false,
  } as const),
  "bm-06": Object.freeze({
    experimentId: "bm-06",
    paper: "brownian-motion",
    anchor: "arg-bm-gaussian",
    title: "Spreading probability",
    href: "/lab/bm-06/",
    requiresScientificCheckpoint: true,
  } as const),
  "bm-07": Object.freeze({
    experimentId: "bm-07",
    paper: "brownian-motion",
    anchor: "arg-bm-inference",
    title: "Molecular-number inference",
    href: "/lab/bm-07/",
    requiresScientificCheckpoint: true,
  } as const),
  "bm-08": Object.freeze({
    experimentId: "bm-08",
    paper: "brownian-motion",
    anchor: "arg-bm-inference",
    title: "Particle and camera",
    href: "/lab/bm-08/",
    requiresScientificCheckpoint: true,
  } as const),
  "lq-01": paperLaboratory(
    "lq-01",
    "light-quanta",
    "arg-lq-wave-and-transfer",
    "Wave description and energy spreading",
  ),
  "lq-02": paperLaboratory(
    "lq-02",
    "light-quanta",
    "arg-lq-classical-allocation",
    "Classical mode-energy allocation",
  ),
  "lq-03": paperLaboratory("lq-03", "light-quanta", "arg-lq-planck-constants", "Radiation spectra"),
  "lq-04": paperLaboratory(
    "lq-04",
    "light-quanta",
    "arg-lq-entropy-temperature",
    "Radiation entropy",
  ),
  "lq-05": paperLaboratory(
    "lq-05",
    "light-quanta",
    "arg-lq-independent-configurations",
    "Independent configurations",
  ),
  "lq-06": paperLaboratory(
    "lq-06",
    "light-quanta",
    "arg-lq-entropy-correspondence",
    "Matching entropy coefficients",
  ),
  "lq-07": paperLaboratory(
    "lq-07",
    "light-quanta",
    "arg-lq-fluorescence-budget",
    "Fluorescence energy budget",
  ),
  "lq-08": paperLaboratory(
    "lq-08",
    "light-quanta",
    "arg-lq-photoelectric-energy",
    "Photoelectric apparatus",
  ),
  "lq-09": paperLaboratory(
    "lq-09",
    "light-quanta",
    "arg-lq-ionization-and-counts",
    "Gas ionization",
  ),
  "sr-01": paperLaboratory(
    "sr-01",
    "special-relativity",
    "arg-sr-synchronization",
    "Clock synchronization",
  ),
  "sr-02": paperLaboratory(
    "sr-02",
    "special-relativity",
    "arg-sr-magnet-conductor",
    "Magnet and conductor",
  ),
  "sr-03": paperLaboratory(
    "sr-03",
    "special-relativity",
    "arg-sr-rod-events",
    "Rod measurement and simultaneity",
  ),
  "sr-04": paperLaboratory(
    "sr-04",
    "special-relativity",
    "arg-sr-lorentz-map",
    "Constructing the Lorentz map",
  ),
  "sr-05": paperLaboratory(
    "sr-05",
    "special-relativity",
    "arg-sr-clock-and-length",
    "Moving clocks",
  ),
  "sr-06": paperLaboratory(
    "sr-06",
    "special-relativity",
    "arg-sr-velocity-composition",
    "Velocity composition",
  ),
  "sr-07": paperLaboratory(
    "sr-07",
    "special-relativity",
    "arg-sr-field-derivatives",
    "Transforming field equations",
  ),
  "sr-08": paperLaboratory(
    "sr-08",
    "special-relativity",
    "arg-sr-field-components",
    "Electric and magnetic fields",
  ),
  "sr-09": paperLaboratory(
    "sr-09",
    "special-relativity",
    "arg-sr-doppler-aberration",
    "Doppler shift and aberration",
  ),
  "sr-10": paperLaboratory(
    "sr-10",
    "special-relativity",
    "arg-sr-light-complex",
    "The finite light complex",
  ),
  "sr-11": paperLaboratory(
    "sr-11",
    "special-relativity",
    "arg-sr-moving-mirror",
    "Moving mirror reflection",
  ),
  "sr-12": paperLaboratory(
    "sr-12",
    "special-relativity",
    "arg-sr-charge-current",
    "Charge and current density",
  ),
  "sr-13": paperLaboratory(
    "sr-13",
    "special-relativity",
    "arg-sr-electron-work",
    "Electron dynamics",
  ),
  "me-01": paperLaboratory(
    "me-01",
    "mass-energy",
    "arg-me-two-ledgers",
    "Opposite pulses and two energy ledgers",
  ),
  "me-02": paperLaboratory(
    "me-02",
    "mass-energy",
    "arg-me-small-speed",
    "Inertia from the small-speed coefficient",
  ),
  "me-03": paperLaboratory("me-03", "mass-energy", "arg-me-scope", "System-boundary energy ledger"),
  // These are contextual shelf comparisons, not premises attributed to the 1905 paper. Their
  // existing bindings retain the original mode and constant set when a recording is restored.
  "shelf-michelson-morley": paperLaboratory(
    "shelf-michelson-morley",
    "special-relativity",
    "arg-sr-magnet-conductor",
    "Michelson–Morley comparison",
  ),
  "shelf-fizeau": paperLaboratory(
    "shelf-fizeau",
    "special-relativity",
    "arg-sr-velocity-composition",
    "Fizeau drag hypotheses",
  ),
  "shelf-maxwell-galilean": paperLaboratory(
    "shelf-maxwell-galilean",
    "special-relativity",
    "arg-sr-field-derivatives",
    "Galilean and Lorentz wave equations",
  ),
});

export type NotebookRecordingExperiment = keyof typeof laboratories;
export function recordingLaboratory(experimentId: string) {
  return Object.hasOwn(laboratories, experimentId)
    ? laboratories[experimentId as NotebookRecordingExperiment]
    : null;
}
