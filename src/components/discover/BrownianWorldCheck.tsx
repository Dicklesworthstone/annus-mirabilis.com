"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { WorldCheck as WorldCheckType } from "../../content/schemas/journey.ts";
import { EINSTEIN_TRACER_INPUTS } from "../../discovery/brownian/journeyII.ts";
import { KnowledgeCardView } from "../../discovery/cards/KnowledgeCard.tsx";
import type { KnowledgeCard } from "../../discovery/cards/types.ts";
import {
  InvestigationLabLink,
  useInvestigationWitness,
} from "../../discovery/investigation/context.tsx";
import { JourneyRecordingReturn } from "../../discovery/JourneyRecordingReturn.tsx";
import { WorldCheck } from "../../discovery/WorldCheck.tsx";
import { createBm01BrowserChannel } from "../../experiments/bm01/browser.ts";
import type { Bm01Parameters } from "../../experiments/bm01/definition.ts";
import { PERRIN_TRACER_INPUTS, type PerrinRecord } from "../../experiments/bm01/perrin.ts";
import { createBm01Session, type PreparedBm01Example } from "../../experiments/bm01/session.ts";
import type { AcceptedSnapshot } from "../../experiments/store/instanceStore.ts";
import { useInstrumentView } from "../../experiments/store/useExperimentSnapshot.ts";
import type { WorkerChannel } from "../../workers/scheduler/hostScheduler.ts";
import { fixed, result, sentenceNumber } from "../lab/presentation.ts";
import { TracerLab } from "../lab/TracerLab.tsx";
import { PerrinComparison } from "./PerrinComparison.tsx";

/** One output of the accepted snapshot, in micrometres, to the precision the model supports. */
function micrometres(snapshot: AcceptedSnapshot, id: string): string {
  const output = result(snapshot, id);
  return output.status === "value" && typeof output.value === "number"
    ? `${sentenceNumber(output.value * 1e6, 2)} µm`
    : "not available at these settings";
}

/**
 * The Brownian journey's check against the world (plan §9.1 item 7): a teaching composition of
 * one BM-01 session, not a second numerical owner. The embedded tracer ensemble and the readout
 * beside it share that session, so the numbers the reader compares are the ensemble's own
 * one-second and one-minute displacements from the accepted snapshot, and they change when the
 * reader applies a new radius, temperature or viscosity. Nothing here computes a displacement.
 */
export function BrownianWorldCheck({
  example,
  check,
  laterEvidence,
  perrin,
  session: sharedSession,
  workerFactory = createBm01BrowserChannel,
}: {
  example: PreparedBm01Example;
  check: WorldCheckType;
  laterEvidence: readonly KnowledgeCard[];
  perrin: PerrinRecord;
  /** A session owned by whoever embeds the check, as TracerLab takes one. Omitted, it owns its own. */
  session?: ReturnType<typeof createBm01Session> | undefined;
  /** The same worker transport serves the visible owner and its checkpoint verification. */
  workerFactory?: (() => WorkerChannel) | undefined;
}) {
  const id = useId();
  const visibilityRegion = useRef<HTMLDivElement>(null);
  const [session] = useState(
    () => sharedSession ?? createBm01Session(`world-check-${id}`, example, workerFactory),
  );
  useInvestigationWitness("bm-01", session, example.sourceDigest ?? "");
  const view = useInstrumentView(session);
  const snapshot = view.accepted ?? session.getServerSnapshot().accepted;
  // Refused, not guessed: without an accepted snapshot there is no prediction to compare, and a
  // readout of zeros or of the inputs would be a number the instrument never produced.
  if (!snapshot) throw new Error("world-check-snapshot-missing", { cause: session });
  const p = snapshot.parameters as Bm01Parameters;
  const [ready, setReady] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => setReady(true), []);

  function applyEinsteinInputs() {
    const outcome = session.apply({ ...p, ...EINSTEIN_TRACER_INPUTS });
    setNote(
      outcome.kind === "accepted"
        ? ""
        : "The tracer ensemble did not accept Einstein's inputs. Its settings are unchanged.",
    );
  }

  function applyPerrinInputs() {
    const outcome = session.apply({ ...p, ...PERRIN_TRACER_INPUTS });
    setNote(
      outcome.kind === "accepted"
        ? ""
        : "The tracer ensemble did not accept Perrin's source conditions. Its settings are unchanged.",
    );
  }

  const live = (
    <div data-world-check-live>
      <p className="eyebrow">From the tracer ensemble above, as it now stands</p>
      <p>
        At {fixed(p.T - 273.15, 2)} °C, a viscosity of {sentenceNumber(p.eta * 1e3, 3)} mPa·s and a
        radius of {sentenceNumber(p.a * 1e6, 3)} µm, a particle typically gets:
      </p>
      <dl>
        <div>
          <dt>In one second</dt>
          <dd data-world-check-quantity="lambdaX1s">{micrometres(snapshot, "lambdaX1s")}</dd>
        </div>
        <div>
          <dt>In one minute</dt>
          <dd data-world-check-quantity="lambdaX60s">{micrometres(snapshot, "lambdaX60s")}</dd>
        </div>
      </dl>
      <p className="fine">
        An ideal model computed here, with today’s constants. Change the radius in the ensemble and
        apply it, and these numbers follow.
      </p>
      {ready && (
        <p>
          <button type="button" className="secondary" onClick={applyEinsteinInputs}>
            Use Einstein’s inputs: 17 °C, 1.35 mPa·s, particles 0.001 mm across
          </button>
        </p>
      )}
      {note && <p role="status">{note}</p>}
    </div>
  );

  return (
    <>
      <InvestigationLabLink experimentId="bm-01" />
      <JourneyRecordingReturn />
      <div ref={visibilityRegion}>
        <TracerLab
          example={example}
          session={session}
          workerFactory={workerFactory}
          journeyRecording
          visibilityRegion={visibilityRegion}
          title="The tracer ensemble, for the check"
          equationScope="world-check"
          equationScopeLabel="check against the world"
        />
        <WorldCheck check={check} live={live} />
      </div>
      <section data-world-check-later aria-labelledby={`${id}-later`}>
        <h3 id={`${id}-later`}>Later evidence, not on the 1904 shelf</h3>
        <PerrinComparison
          record={perrin}
          snapshot={snapshot}
          view={view}
          onUseSourceConditions={ready ? applyPerrinInputs : undefined}
        />
        {laterEvidence.map((card) => (
          <KnowledgeCardView key={card.id} card={card} />
        ))}
      </section>
    </>
  );
}
