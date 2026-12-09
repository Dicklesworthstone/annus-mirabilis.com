"use client";

import { useEffect, useRef, useState } from "react";
import { type LabTapeBinding, sameAcceptedTapeState, tapeSessionState } from "./sessionTape.ts";
import {
  captureSynchronousScientificTape,
  type SynchronousScientificCapture,
  type SynchronousScientificSession,
} from "./synchronousScientificTape.ts";
import type { TapeV2 } from "./types.ts";

type CaptureOwner = Readonly<{
  binding: LabTapeBinding;
  session: SynchronousScientificSession;
  state: ReturnType<typeof tapeSessionState>;
}>;

/** The lab already subscribes to this owner. A rejected draft can keep its last accepted result. */
export function useSynchronousTapeCapture(
  binding: LabTapeBinding,
  session: SynchronousScientificSession,
  enabled: boolean,
): Readonly<{ tape: TapeV2 | null; notice: string }> {
  const state = tapeSessionState(session);
  const identity = useRef<CaptureOwner>({ binding, session, state });
  if (
    identity.current.binding !== binding ||
    identity.current.session !== session ||
    !sameAcceptedTapeState(identity.current.state, state)
  )
    identity.current = { binding, session, state };
  const owner = identity.current;
  const view = session.getSnapshot();
  const ready =
    enabled &&
    (view.status === "accepted" || view.status === "refused") &&
    !view.pending &&
    view.accepted?.final === true;
  const [saved, setSaved] = useState<Readonly<{
    owner: CaptureOwner;
    result: SynchronousScientificCapture;
  }> | null>(null);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    void captureSynchronousScientificTape(binding, session).then((result) => {
      if (active && sameAcceptedTapeState(owner.state, tapeSessionState(session)))
        setSaved((prior) =>
          prior?.owner === owner && prior.result.kind === "captured" ? prior : { owner, result },
        );
    });
    return () => {
      active = false;
    };
  }, [binding, session, owner, ready]);

  if (!enabled) return { tape: null, notice: "" };
  const capture = saved?.owner === owner ? saved.result : null;
  if (capture?.kind === "captured")
    return { tape: capture.tape, notice: "The accepted calculation is ready to save or share." };
  if (capture?.kind === "unavailable") return { tape: null, notice: capture.notice };
  return {
    tape: null,
    notice: ready
      ? "Preparing this calculation's scientific checkpoint…"
      : "Apply valid settings to record a scientific checkpoint.",
  };
}
