/**
 * LQ-03 session: evaluates the real radiation owner (src/physics/reference/radiation.ts,
 * am-ref-radiation-15c) and assembles an accepted snapshot. Synchronous, closed-form host
 * physics: no worker, matching src/experiments/bm03/session.ts's pattern for the same reason.
 */
import { getConstantSet } from "../../physics/reference/constants.ts";
import {
  planckBandEnergyDensity,
  planckFrequencyEnergyDensity,
  planckPeakFrequency,
  planckPeakLogInterval,
  planckPeakWavelength,
  planckWavelengthBandEnergyDensity,
  planckWavelengthEnergyDensity,
  type RadiationResult,
  type RegimeReport,
  rayleighJeansFrequencyEnergyDensity,
  rayleighJeansWavelengthEnergyDensity,
  regimeRelativeErrors,
  spectralDensityCoordinateTransform,
  wienFrequencyEnergyDensity,
  wienWavelengthEnergyDensity,
} from "../../physics/reference/radiation.ts";
import { spectralConstantsSI } from "../../physics/reference/radiation/spectralConstants.ts";
import type {
  AcceptedSnapshot,
  ExperimentView,
  PublishedResult,
  RequestToken,
} from "../store/instanceStore.ts";
import { synchronousCheckpoint } from "../store/synchronousCheckpoint.ts";
import { LQ03_DEFAULTS, type Lq03Parameters } from "./definition.ts";
import { validateLq03Parameters } from "./parameters.ts";

export type Lq03LawDensity = Readonly<{
  frequency: RadiationResult<number>;
  wavelength: RadiationResult<number>;
}>;

export type Lq03Evaluation = Readonly<{
  probeX: number;
  planck: Lq03LawDensity;
  wien: Lq03LawDensity;
  classical: Lq03LawDensity;
  /** The correct Jacobian-transformed wavelength density from the frequency density at the
   * probe point, and the naive substitution that omits the Jacobian -- the adversarial fixture
   * this bead names: relabeling the axis does not preserve density. */
  coordinateTransform: Readonly<{
    lambdaAtProbe: number;
    jacobian: number;
    /** Null means the positive density needs the logarithmic representation in `planck`. */
    correctWavelengthDensity: number | null;
    naiveWavelengthDensity: number | null;
  }>;
  bandEnergyFromFrequency: RadiationResult<number>;
  bandEnergyFromWavelength: RadiationResult<number>;
  peakFrequency: RadiationResult<number>;
  peakWavelength: RadiationResult<number>;
  peakLogInterval: Readonly<{ x: number; peakFrequency: number; peakWavelength: number }>;
  /** c / lambda_peak, shown beside peakFrequency so the mismatch is visible rather than implied. */
  frequencyFromPeakWavelength: number | null;
  regime: RegimeReport;
}>;

export function evaluateLq03(p: Lq03Parameters): Lq03Evaluation {
  const set = getConstantSet(p.constantSetId ?? "modern-si-2019");
  const { B, c } = spectralConstantsSI(set);
  const lambdaAtProbe = c / p.probeNu;

  const planckAtProbe = planckFrequencyEnergyDensity(p.probeNu, p.T, set);
  const planckAtWavelength = planckWavelengthEnergyDensity(lambdaAtProbe, p.T, set);
  const naiveWavelengthDensity =
    planckAtProbe.status === "value" && planckAtProbe.linearRepresentable
      ? planckAtProbe.value
      : null;
  const transform =
    planckAtProbe.status === "value" && planckAtProbe.linearRepresentable
      ? spectralDensityCoordinateTransform(planckAtProbe.value, p.probeNu, set)
      : null;

  const peakFrequency = planckPeakFrequency(p.T, set);
  const peakWavelength = planckPeakWavelength(p.T, set);
  const peakLogInterval = planckPeakLogInterval(p.T, set);

  return Object.freeze({
    probeX: (B * p.probeNu) / p.T,
    planck: Object.freeze({
      frequency: planckAtProbe,
      wavelength: planckAtWavelength,
    }),
    wien: Object.freeze({
      frequency: wienFrequencyEnergyDensity(p.probeNu, p.T, set),
      wavelength: wienWavelengthEnergyDensity(lambdaAtProbe, p.T, set),
    }),
    classical: Object.freeze({
      frequency: rayleighJeansFrequencyEnergyDensity(p.probeNu, p.T, set),
      wavelength: rayleighJeansWavelengthEnergyDensity(lambdaAtProbe, p.T, set),
    }),
    coordinateTransform: Object.freeze({
      lambdaAtProbe,
      jacobian: transform?.jacobian ?? (p.probeNu * p.probeNu) / c,
      // The Jacobian can bring a wavelength density into range even when the frequency density
      // is too small to store. The owner's direct wavelength calculation retains that case.
      correctWavelengthDensity:
        planckAtWavelength.status === "value" && planckAtWavelength.linearRepresentable
          ? (transform?.uLambda ?? planckAtWavelength.value)
          : null,
      naiveWavelengthDensity,
    }),
    bandEnergyFromFrequency: planckBandEnergyDensity(p.nu1, p.nu2, p.T, set),
    bandEnergyFromWavelength: planckWavelengthBandEnergyDensity(c / p.nu2, c / p.nu1, p.T, set),
    peakFrequency,
    peakWavelength,
    peakLogInterval,
    frequencyFromPeakWavelength:
      peakWavelength.status === "value" ? c / peakWavelength.value : null,
    regime: regimeRelativeErrors(p.probeNu, p.T, set, {
      epsilonW: p.epsilon,
      epsilonRJ: p.epsilon,
    }),
  });
}

export type PreparedLq03Example = Readonly<{
  parameters: Lq03Parameters;
  evaluation: Lq03Evaluation;
  sourceDigest: string;
}>;

function toPublished(
  id: string,
  unit: string,
  semanticKind: string,
  ownerId: string,
  result: RadiationResult<number>,
): PublishedResult {
  if (result.status === "value") {
    // A logarithm is a representation of this density, not a density in the same units.
    // At 500 K and 10^16 Hz the old fallback published a negative log as J/(m^3 Hz).
    // Keep the positive power-of-ten display in the evaluation, and explicitly distinguish
    // the unavailable linear value for tapes, comparisons and every other snapshot consumer.
    if (!result.linearRepresentable || !Number.isFinite(result.value)) {
      return {
        quantityId: id,
        unit,
        semanticKind,
        ownerId,
        status: "outside-domain",
        condition: "linear-representation-unavailable",
        domainKind: "numerical",
        reason:
          "This positive density is outside the range of an ordinary numeric value. Read its power-of-ten representation in the spectrum table.",
        boundary: { alternativeModel: "Use the logarithmic density representation." },
      };
    }
    return {
      quantityId: id,
      unit,
      semanticKind,
      ownerId,
      status: "value",
      value: result.value,
    };
  }
  return {
    quantityId: id,
    unit,
    semanticKind,
    ownerId,
    status: "outside-domain",
    condition: result.status === "outside-domain" ? result.condition : "unavailable",
    domainKind: result.status === "outside-domain" ? result.domainKind : "numerical",
    reason:
      result.status === "outside-domain" ? result.reason : "This result is not a finite value.",
    boundary: (result.status === "outside-domain" && result.boundary) || {
      alternativeModel: "Choose inputs within the stated domain.",
    },
  };
}

export function buildLq03Snapshot(
  instanceId: string,
  runId: string,
  parameters: Lq03Parameters,
  inputRevision = 1,
  actionIndex = 0,
  parentRunId: string | null = null,
): AcceptedSnapshot {
  const evaluation = evaluateLq03(parameters);
  const outputs: PublishedResult[] = [
    toPublished(
      "frequencyEnergyDensity",
      "J/(m^3 Hz)",
      "spectral-energy-density-frequency",
      "radiation.spectra",
      evaluation.planck.frequency,
    ),
    toPublished(
      "bandEnergy",
      "J/m^3",
      "band-radiant-energy-density",
      "radiation.bandIntegration",
      evaluation.bandEnergyFromFrequency,
    ),
    toPublished(
      "peakFrequency",
      "Hz",
      "spectral-peak-frequency",
      "radiation.spectra",
      evaluation.peakFrequency,
    ),
    toPublished(
      "peakWavelength",
      "m",
      "spectral-peak-wavelength",
      "radiation.spectra",
      evaluation.peakWavelength,
    ),
    // Publish the owner's classifications as finite scalar flags. Snapshot consumers cannot
    // borrow a mutable form or rerun the laws to infer the accepted probe's regime. A spectrum
    // too small for a linear density can still have a valid, logarithmically evaluated regime.
    {
      quantityId: "wienRegimeAdmitted",
      unit: "1",
      semanticKind: "wien-regime-membership",
      ownerId: "radiation.spectra",
      status: "value",
      value: Number(evaluation.regime.wienAdmitted),
    },
    {
      quantityId: "classicalRegimeAdmitted",
      unit: "1",
      semanticKind: "classical-regime-membership",
      ownerId: "radiation.spectra",
      status: "value",
      value: Number(evaluation.regime.rayleighJeansAdmitted),
    },
  ];
  return Object.freeze({
    experimentId: "lq-03",
    instanceId,
    runId,
    parentRunId,
    actionIndex,
    revisions: { input: inputRevision, observer: 0, measurement: 0, estimator: 0 },
    parameters: Object.freeze({ ...parameters }),
    stepIndex: 0,
    simulationTime: 0,
    final: true,
    snapshotVersion: inputRevision,
    outputs: Object.freeze(outputs),
  });
}

export function createLq03Session(
  instanceId = "lq03-default",
  initialParameters: Lq03Parameters = LQ03_DEFAULTS,
) {
  let currentParams = { ...initialParameters };
  let currentRunId = `${instanceId}/run/1`;
  let parentRunId: string | null = null;
  let inputRevision = 1;
  let actionIndex = 1;
  let snapshotVersion = 1;
  let startedAtActionIndex = 1;
  let acceptedSnapshot = buildLq03Snapshot(
    instanceId,
    currentRunId,
    currentParams,
    inputRevision,
    actionIndex,
    parentRunId,
  );

  const listeners = new Set<() => void>();
  function notify() {
    for (const listener of listeners) listener();
  }

  let view: ExperimentView = {
    status: "accepted",
    pending: false,
    requested: {
      experimentId: "lq-03",
      instanceId,
      runId: currentRunId,
      parentRunId,
      actionIndex,
      revisions: { input: inputRevision, observer: 0, measurement: 0, estimator: 0 },
      parameters: currentParams,
    } as RequestToken,
    accepted: acceptedSnapshot,
    refusal: null,
    outcome: null,
  };

  const serverView = view;
  const checkpoint = synchronousCheckpoint({
    experimentId: "lq-03",
    instanceId,
    getSnapshot: () => view,
    getRun: () => ({
      runId: currentRunId,
      parentRunId,
      forkedAtSimulatedTime: parentRunId === null ? null : 0,
      startedAtActionIndex,
    }),
    recompute(parameters) {
      const validated = validateLq03Parameters(parameters);
      return validated.kind === "accepted"
        ? buildLq03Snapshot(instanceId, `${instanceId}/run/1`, validated.data, 1, 1)
        : null;
    },
    commit(accepted, run) {
      currentParams = { ...(accepted.parameters as Lq03Parameters) };
      currentRunId = accepted.runId;
      parentRunId = accepted.parentRunId;
      inputRevision = accepted.revisions.input;
      actionIndex = accepted.actionIndex;
      snapshotVersion = accepted.snapshotVersion;
      startedAtActionIndex = run.startedAtActionIndex;
      acceptedSnapshot = accepted;
      view = {
        status: "accepted",
        pending: false,
        requested: {
          experimentId: "lq-03",
          instanceId,
          runId: currentRunId,
          parentRunId,
          actionIndex,
          revisions: accepted.revisions,
          parameters: accepted.parameters,
        },
        accepted,
        refusal: null,
        outcome: null,
      };
      notify();
    },
  });
  function apply(parameters: unknown, newRun = false) {
    const validated = validateLq03Parameters(parameters);
    if (validated.kind !== "accepted") {
      if (validated.kind === "refused") {
        view = { ...view, status: "refused", refusal: validated.refusal };
        notify();
      }
      return validated;
    }
    actionIndex++;
    snapshotVersion++;
    const isSetupChange =
      currentParams.T !== validated.data.T ||
      (currentParams.constantSetId ?? "modern-si-2019") !==
        (validated.data.constantSetId ?? "modern-si-2019");
    if (newRun || isSetupChange) {
      parentRunId = currentRunId;
      inputRevision++;
      currentRunId = `${instanceId}/run/${inputRevision}`;
      startedAtActionIndex = actionIndex;
    }
    currentParams = { ...validated.data };
    acceptedSnapshot = buildLq03Snapshot(
      instanceId,
      currentRunId,
      currentParams,
      inputRevision,
      actionIndex,
      parentRunId,
    );
    acceptedSnapshot = Object.freeze({ ...acceptedSnapshot, snapshotVersion });
    view = {
      status: "accepted",
      pending: false,
      requested: {
        experimentId: "lq-03",
        instanceId,
        runId: currentRunId,
        parentRunId,
        actionIndex,
        revisions: { input: inputRevision, observer: 0, measurement: 0, estimator: 0 },
        parameters: currentParams,
      } as RequestToken,
      accepted: acceptedSnapshot,
      refusal: null,
      outcome: null,
    };
    notify();
    return { kind: "accepted" as const, data: currentParams };
  }

  return {
    ...checkpoint,
    subscribe(callback: () => void) {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    getSnapshot(): ExperimentView {
      return view;
    },
    // The view the page was built with, frozen, as React's server snapshot must be. It returned
    // the live view, so the lab's "is this still the build's example" identity test held for every
    // accepted run and the label stayed "Static worked example" over the reader's own results
    // (BM-03's session had the same fault, measured on live).
    getServerSnapshot(): ExperimentView {
      return serverView;
    },
    acceptedParameters(): Lq03Parameters {
      return currentParams;
    },
    evaluate(params: Lq03Parameters) {
      return evaluateLq03(params);
    },
    apply: (input: unknown) => apply(input),
    startNewRun: (input: unknown) => apply(input, true),
    stop() {
      // Synchronous calculation, no-op.
    },
    disconnect() {
      listeners.clear();
    },
    defaults: LQ03_DEFAULTS,
  };
}

export type Lq03SpectrumLaw = "planck" | "wien" | "classical";

export type Lq03Spectrum = Readonly<{
  coordinate: Lq03Parameters["coordinate"];
  convention: Lq03Parameters["convention"];
  axisScale: Lq03Parameters["axisScale"];
  /** Base-10 logarithms of the horizontal coordinate and of each law's density in the convention. */
  points: readonly Readonly<{
    log10X: number;
    log10Density: Readonly<Record<Lq03SpectrumLaw, number | null>>;
  }>[];
  /** The drawn window: coordinate values (Hz or m) for x; for y, base-10 logs on a logarithmic
   * scale and densities on a linear one. */
  xRange: readonly [number, number];
  yRange: readonly [number, number];
  xDecades: readonly number[];
  xLinearTicks: readonly number[];
  yDecades: readonly number[];
  probeLog10X: number;
  bandLog10X: readonly [number, number];
  /** Planck's maximum in THIS convention, from the owner's peak functions, not the sampled grid. */
  peak: Readonly<{ log10X: number; log10Density: number }> | null;
  temperature: number;
}>;

const SPECTRUM_SAMPLES = 161;
const SPECTRUM_LOG10_NU: readonly [number, number] = [11, 16];

function log10Of(result: RadiationResult<number>): number | null {
  if (result.status !== "value") return null;
  const logged = result.log10FrequencyEnergyDensity ?? result.log10WavelengthEnergyDensity;
  if (logged !== undefined && Number.isFinite(logged)) return logged;
  return result.value > 0 ? Math.log10(result.value) : null;
}

/**
 * The spectrum lq-03 draws: each law's energy density in the chosen convention, sampled from the
 * radiation owner at 161 frequencies, log-spaced over the admitted 10^11 to 10^16 Hz, and placed on
 * the chosen coordinate. The per-log and per-decade densities are ν u_ν and ln 10 · ν u_ν, a change
 * of representation of the owner's u_ν rather than new physics; the per-m density is the owner's
 * own u_λ at λ = c/ν, so the Jacobian is the owner's, never a relabelled axis.
 */
export function evaluateLq03Spectrum(p: Lq03Parameters): Lq03Spectrum {
  const set = getConstantSet(p.constantSetId ?? "modern-si-2019");
  const { c } = spectralConstantsSI(set);
  const frequencyDensity = {
    planck: planckFrequencyEnergyDensity,
    wien: wienFrequencyEnergyDensity,
    classical: rayleighJeansFrequencyEnergyDensity,
  } as const;
  const wavelengthDensity = {
    planck: planckWavelengthEnergyDensity,
    wien: wienWavelengthEnergyDensity,
    classical: rayleighJeansWavelengthEnergyDensity,
  } as const;
  const inConvention = (law: Lq03SpectrumLaw, nu: number): number | null => {
    if (p.convention === "per-m") return log10Of(wavelengthDensity[law](c / nu, p.T, set));
    const perHz = log10Of(frequencyDensity[law](nu, p.T, set));
    if (perHz === null) return null;
    if (p.convention === "per-hz") return perHz;
    const perLog = perHz + Math.log10(nu);
    return p.convention === "per-log" ? perLog : perLog + Math.log10(Math.LN10);
  };
  const toLog10X = (nu: number) =>
    p.coordinate === "frequency" ? Math.log10(nu) : Math.log10(c / nu);

  const points = Array.from({ length: SPECTRUM_SAMPLES }, (_, i) => {
    const nu =
      10 **
      (SPECTRUM_LOG10_NU[0] +
        ((SPECTRUM_LOG10_NU[1] - SPECTRUM_LOG10_NU[0]) * i) / (SPECTRUM_SAMPLES - 1));
    return Object.freeze({
      log10X: toLog10X(nu),
      log10Density: Object.freeze({
        planck: inConvention("planck", nu),
        wien: inConvention("wien", nu),
        classical: inConvention("classical", nu),
      }),
    });
  });

  // Where Planck's curve peaks depends on the convention, not on the axis it is drawn against.
  const peakWavelength = planckPeakWavelength(p.T, set);
  const peakFrequency = planckPeakFrequency(p.T, set);
  const peakNu =
    p.convention === "per-m"
      ? peakWavelength.status === "value"
        ? c / peakWavelength.value
        : null
      : p.convention === "per-hz"
        ? peakFrequency.status === "value"
          ? peakFrequency.value
          : null
        : planckPeakLogInterval(p.T, set).peakFrequency;
  const peakDensity = peakNu === null ? null : inConvention("planck", peakNu);
  const peak =
    peakNu !== null && peakDensity !== null
      ? Object.freeze({ log10X: toLog10X(peakNu), log10Density: peakDensity })
      : null;

  const log10Extent = SPECTRUM_LOG10_NU.map((e) => toLog10X(10 ** e)).sort((a, b) => a - b) as [
    number,
    number,
  ];
  const logScale = p.axisScale === "logarithmic";
  const xRange: [number, number] = logScale
    ? [10 ** log10Extent[0], 10 ** log10Extent[1]]
    : [0, 4 * 10 ** (peak?.log10X ?? log10Extent[1])];
  const top =
    peak?.log10Density ?? Math.max(...points.map((pt) => pt.log10Density.planck ?? -Infinity));
  const yRange: [number, number] = logScale ? [top - 6, top + 1] : [0, 1.25 * 10 ** top];
  const decades = (lo: number, hi: number) => {
    const out: number[] = [];
    for (let e = Math.ceil(lo); e <= Math.floor(hi); e++) out.push(e);
    return out;
  };
  // Quarter marks inside the frame; the right edge itself carries no label to overhang it.
  const xLinearTicks = [1, 2, 3].map((k) => (k * xRange[1]) / 4);
  return Object.freeze({
    coordinate: p.coordinate,
    convention: p.convention,
    axisScale: p.axisScale,
    points: Object.freeze(points),
    xRange,
    yRange,
    xDecades: logScale ? decades(log10Extent[0], log10Extent[1]) : [],
    xLinearTicks: logScale ? [] : xLinearTicks,
    yDecades: logScale ? decades(yRange[0], yRange[1]) : [],
    probeLog10X: toLog10X(p.probeNu),
    bandLog10X: [toLog10X(p.nu1), toLog10X(p.nu2)] as const,
    peak,
    temperature: p.T,
  });
}
