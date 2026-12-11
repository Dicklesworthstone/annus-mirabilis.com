"use client";

import type { SyntheticEvent } from "react";
import type { SourceJump as SourceJumpType } from "../content/schemas/journey.ts";
import { useJourneyRecording } from "./JourneyRecordingContext.tsx";
import { buildSourceHandoffHref } from "./sourceHandoff.ts";
import "./journeySkeleton.css";

export interface SourceJumpProps {
  readonly jump: SourceJumpType;
}

/**
 * Where the paper makes the step the reader has just made (dispatch 276): a note in the margin with
 * a rule on its leading edge, what the passage does, and a link into it. The weave predicate that
 * lights the passage is the build's, carried as data and not printed.
 */
export function SourceJump({ jump }: SourceJumpProps) {
  const { id, label, paperId, section, targetAnchor, weavePredicateId, pointer } = jump;
  const recording = useJourneyRecording();

  const path = section ? `/papers/${paperId}/${section}/` : `/papers/${paperId}/`;
  const targetHref = `${path}#${targetAnchor}`;
  const declared = recording?.navigation.jumps.some(
    (candidate) =>
      candidate.id === id && candidate.path === path && candidate.anchor === targetAnchor,
  );
  const handoff =
    declared && recording?.state.kind === "ready"
      ? buildSourceHandoffHref(id, recording.state.encoded, recording.navigation)
      : null;
  const refresh = (event: SyntheticEvent<HTMLAnchorElement>) => {
    // Native copy, modified activation and new-tab actions get the same current recording.
    // Recheck the owner before React has had a chance to render a pending or refused attempt.
    const current = recording?.getCurrent();
    const href =
      declared && recording && current?.kind === "ready"
        ? buildSourceHandoffHref(id, current.encoded, recording.navigation)
        : null;
    event.currentTarget.setAttribute("href", href ?? targetHref);
  };

  return (
    <div
      id={id}
      className="source-jump"
      data-source-jump-id={id}
      data-target-anchor={targetAnchor}
      data-weave-predicate={weavePredicateId}
    >
      <p className="eyebrow">In the 1905 paper</p>
      <p>{pointer}</p>
      <p>
        <a
          href={handoff ?? targetHref}
          onPointerDown={refresh}
          onFocus={refresh}
          onContextMenu={refresh}
          onAuxClick={refresh}
          onClick={refresh}
        >
          {label} →
        </a>
      </p>
      {handoff ? (
        <p>This link keeps your current calculation for the return to the laboratory.</p>
      ) : declared && recording?.state.kind === "ready" ? (
        <p>This calculation is too large to carry. The source link will open without it.</p>
      ) : declared && recording?.state.kind === "preparing" ? (
        <p>Your calculation is being prepared. This link currently opens the source without it.</p>
      ) : declared && recording?.state.kind === "unavailable" ? (
        <p>{recording.state.notice ?? "This source link cannot carry the current calculation."}</p>
      ) : null}
    </div>
  );
}
