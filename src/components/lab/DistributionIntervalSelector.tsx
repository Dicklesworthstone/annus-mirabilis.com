"use client";

import { type KeyboardEvent, type PointerEvent, useEffect, useRef } from "react";
import { formatScaledDecimal, parseScaledDecimal } from "../../units/decimalScale.ts";
import { display } from "./presentation.ts";
import "./distributionInterval.css";

export type IntervalDraft = Readonly<{ lower: string; upper: string }>;
type Endpoint = keyof IntervalDraft;
export type DistributionIntervalSelection = Readonly<{
  draft: IntervalDraft;
  disabledReason?: string | undefined;
  onDraft(draft: IntervalDraft): void;
  onCommit(draft: IntervalDraft): void;
}>;

function bound(text: string): number | null {
  try {
    return parseScaledDecimal(text, 6);
  } catch {
    return null;
  }
}

/** Pointer precision describes a drawing, never the precision allowed by the typed fields. */
function pointerText(value: number): string {
  return formatScaledDecimal(Number(value.toPrecision(8)), 6);
}

export function DistributionIntervalHelp({
  selection,
  accepted,
  helpId,
}: {
  selection: DistributionIntervalSelection;
  accepted: Readonly<{ lower: number; upper: number }>;
  helpId: string;
}) {
  const lower = bound(selection.draft.lower);
  const upper = bound(selection.draft.upper);
  const invalid = lower === null || upper === null || lower > upper;
  return (
    <div className="distribution-interval-tools">
      <p id={helpId} className="fine">
        Drag the L or U handle to choose a signed-displacement interval; release to apply it. With a
        handle focused, arrow keys edit its endpoint, Enter applies, and Escape cancels the edit.
        Shift with an arrow moves ten times as far. The number fields above accept exact values,
        including values beyond this picture. Releasing outside the plotted horizontal range cancels
        the drag. The thin dotted lines show the draft; the shaded interval and its probability stay
        at the last accepted settings until a calculation finishes.
      </p>
      {selection.disabledReason ? <p className="fine">{selection.disabledReason}</p> : null}
      {invalid ? (
        <p className="fine" data-interval-draft-invalid="">
          Enter two numbers with the lower endpoint no greater than the upper endpoint. The accepted
          interval is unchanged; endpoints are never exchanged automatically.
        </p>
      ) : null}
      <div className="actions">
        <button
          type="button"
          disabled={Boolean(selection.disabledReason)}
          onClick={() => selection.onCommit(selection.draft)}
        >
          Apply interval
        </button>
        <button
          type="button"
          className="secondary"
          disabled={Boolean(selection.disabledReason)}
          onClick={() =>
            selection.onDraft({
              lower: formatScaledDecimal(accepted.lower, 6),
              upper: formatScaledDecimal(accepted.upper, 6),
            })
          }
        >
          Restore accepted endpoints
        </button>
      </div>
    </div>
  );
}

type Drag = {
  pointerId: number;
  target: SVGGElement;
  endpoint: Endpoint;
  original: IntervalDraft;
  latest: IntervalDraft;
  changed: boolean;
};

/** Edits only the parent's form draft. No probability, density or scientific state lives here. */
export function DistributionIntervalSelector({
  selection,
  accepted,
  domain,
  helpId,
  acceptedVersion,
}: {
  selection: DistributionIntervalSelection;
  accepted: Readonly<{ lower: number; upper: number }>;
  domain: readonly [number, number];
  helpId: string;
  acceptedVersion: number;
}) {
  const drag = useRef<Drag | null>(null);
  const keyboardOrigin = useRef<IntervalDraft | null>(null);
  const previousAcceptedVersion = useRef(acceptedVersion);
  const [left, right] = domain;
  const disabled = Boolean(selection.disabledReason);
  const validDomain = Number.isFinite(left) && Number.isFinite(right) && right > left;
  const px = (value: number) => 38 + (240 * (value - left)) / (right - left);
  const lower = bound(selection.draft.lower);
  const upper = bound(selection.draft.upper);
  const invalid = lower === null || upper === null || lower > upper;

  useEffect(() => {
    if (!disabled && acceptedVersion === previousAcceptedVersion.current) return;
    previousAcceptedVersion.current = acceptedVersion;
    const active = drag.current;
    drag.current = null;
    keyboardOrigin.current = null;
    if (active?.target.hasPointerCapture?.(active.pointerId))
      active.target.releasePointerCapture(active.pointerId);
  }, [disabled, acceptedVersion]);

  function pointerValue(event: PointerEvent<SVGGElement>): number | null {
    const bounds = event.currentTarget.ownerSVGElement?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || !validDomain) return null;
    const x = ((event.clientX - bounds.left) * 300) / bounds.width;
    // Leaving the drawing never clamps the physical interval to its edge.
    if (!Number.isFinite(x) || x < 38 || x > 278) return null;
    return left + ((x - 38) / 240) * (right - left);
  }

  function cancel(event: PointerEvent<SVGGElement> | KeyboardEvent<SVGGElement>) {
    const active = drag.current;
    if ("pointerId" in event && event.pointerId !== active?.pointerId) return;
    drag.current = null;
    const original = keyboardOrigin.current;
    keyboardOrigin.current = null;
    if (active) {
      selection.onDraft(active.original);
      if (active.target.hasPointerCapture?.(active.pointerId))
        active.target.releasePointerCapture(active.pointerId);
    } else if (original) selection.onDraft(original);
  }

  function keyDown(event: KeyboardEvent<SVGGElement>, endpoint: Endpoint) {
    if (disabled || !validDomain) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel(event);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      selection.onCommit(selection.draft);
      return;
    }
    const direction =
      event.key === "ArrowRight" || event.key === "ArrowUp"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowDown"
          ? -1
          : 0;
    if (!direction) return;
    event.preventDefault();
    keyboardOrigin.current ??= selection.draft;
    const current = bound(selection.draft[endpoint]) ?? accepted[endpoint];
    const next = current + direction * ((right - left) / 100) * (event.shiftKey ? 10 : 1);
    if (Number.isFinite(next))
      selection.onDraft({ ...selection.draft, [endpoint]: pointerText(next) });
  }

  return (
    <g className="distribution-interval-selector">
      {(["lower", "upper"] as const).map((endpoint) => {
        const draftValue = bound(selection.draft[endpoint]);
        const value = draftValue ?? accepted[endpoint];
        const micrometres = draftValue === null ? undefined : draftValue * 1e6;
        const x = validDomain ? Math.max(38, Math.min(278, px(value))) : 158;
        const y = endpoint === "lower" ? 72 : 144;
        const offscale = value < left || value > right;
        return (
          <g
            key={endpoint}
            className="distribution-interval-handle"
            role="spinbutton"
            tabIndex={disabled ? -1 : 0}
            aria-label={`${endpoint === "lower" ? "Lower" : "Upper"} interval endpoint on the plot`}
            aria-describedby={helpId}
            aria-valuenow={Number.isFinite(micrometres) ? micrometres : undefined}
            aria-valuetext={
              draftValue === null
                ? "Enter a number in the endpoint field."
                : `${display(draftValue, 1e6)} micrometres${offscale ? ", outside the plotted range" : ""}`
            }
            aria-invalid={invalid || undefined}
            aria-disabled={disabled || undefined}
            data-interval-handle={endpoint}
            data-interval-offscale={offscale ? "" : undefined}
            onFocus={() => {
              keyboardOrigin.current = selection.draft;
            }}
            onBlur={() => {
              keyboardOrigin.current = null;
            }}
            onKeyDown={(event) => keyDown(event, endpoint)}
            onPointerDown={(event) => {
              if (disabled || !validDomain || event.button !== 0 || drag.current) return;
              event.preventDefault();
              event.currentTarget.focus();
              drag.current = {
                pointerId: event.pointerId,
                target: event.currentTarget,
                endpoint,
                original: selection.draft,
                latest: selection.draft,
                changed: false,
              };
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}
            onPointerMove={(event) => {
              const active = drag.current;
              if (!active || active.pointerId !== event.pointerId || disabled) return;
              const next = pointerValue(event);
              if (next === null) return;
              active.latest = { ...active.latest, [active.endpoint]: pointerText(next) };
              active.changed = true;
              selection.onDraft(active.latest);
            }}
            onPointerUp={(event) => {
              const active = drag.current;
              if (!active || active.pointerId !== event.pointerId) return;
              if (disabled || pointerValue(event) === null) {
                cancel(event);
                return;
              }
              drag.current = null;
              if (active.target.hasPointerCapture?.(active.pointerId))
                active.target.releasePointerCapture(active.pointerId);
              if (active.changed) selection.onCommit(active.latest);
            }}
            onPointerCancel={cancel}
            onLostPointerCapture={(event) => {
              if (drag.current?.pointerId === event.pointerId) cancel(event);
            }}
          >
            <line className="distribution-interval-draft" x1={x} x2={x} y1="40" y2="210" />
            <rect
              className="distribution-interval-target"
              x={x - 32}
              y={y - 32}
              width="64"
              height="64"
            />
            <circle className="distribution-interval-knob" cx={x} cy={y} r="13" />
            <text x={x} y={y + 5} textAnchor="middle">
              {offscale ? (value < left ? "←" : "→") : endpoint === "lower" ? "L" : "U"}
            </text>
          </g>
        );
      })}
    </g>
  );
}
