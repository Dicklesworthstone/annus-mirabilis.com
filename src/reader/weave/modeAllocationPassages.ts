import type {
  WeaveCondition,
  WeaveMeaning,
  WeavePredicate,
} from "../../experiments/weave/types.ts";
import type { ReaderWeaveBinding } from "./SessionResultWeave.tsx";

type Entry = Readonly<{
  id: string;
  sentenceId: string;
  title: string;
  meaning: WeaveMeaning;
  conditions: readonly WeaveCondition[];
  pointerText: string;
}>;

const entries: readonly Entry[] = [
  {
    id: "lq02-s1-equal-mean-energy",
    sentenceId: "s1-p3-s6",
    title: "The same mean energy at every frequency",
    meaning: "assumption-active",
    conditions: [{ kind: "status", quantityId: "meanResonatorEnergy", equals: "value" }],
    pointerText:
      "Collisions in the cavity give each rectilinear resonator oscillation the same mean energy at the chosen temperature. The readout uses modern SI units for the quantity Einstein writes as (R/N)T. Its independence of frequency is the premise of this classical calculation.",
  },
  {
    id: "lq02-s1-finite-range",
    sentenceId: "s1-p5-s3",
    title: "What a wider finite frequency range holds",
    meaning: "quantity-compared",
    conditions: [
      { kind: "status", quantityId: "energyUpToCutoff", equals: "value" },
      { kind: "status", quantityId: "tenfoldWidenedEnergy", equals: "value" },
    ],
    pointerText:
      "Compare the two finite energy densities at the same temperature. In this allocation the density per unit frequency grows as frequency squared, so extending the cutoff tenfold multiplies the integrated energy by a thousand. Both figures are calculated from the same model.",
  },
  {
    id: "lq02-s1-unbounded-total",
    sentenceId: "s1-p5-s2",
    title: "Why the classical allocation has no finite total",
    meaning: "outside-selected-domain",
    conditions: [
      {
        kind: "status",
        quantityId: "classicalTotal",
        equals: "outside-domain",
        outsideDomainCondition: "classical-total-diverges",
      },
    ],
    pointerText:
      "Extending the classical law to every frequency makes its integral diverge at positive temperature. This is the mathematical reason the model supplies no definite division of energy between matter and radiation. The two finite cutoff readings illustrate the growth. The passage also mentions experience, which this calculation does not measure.",
  },
];

export const LQ02_READER_WEAVE: ReaderWeaveBinding = Object.freeze({
  instrumentId: "lq-02",
  constantSetId: "modern-si-2019",
  paper: "light-quanta",
  predicates: entries.map(
    ({ id, sentenceId, meaning, conditions, pointerText }): WeavePredicate => ({
      id,
      instrumentId: "lq-02",
      meaning,
      targets: [sentenceId],
      conditions,
      pointerText,
    }),
  ),
  passages: Object.fromEntries(
    entries.map(({ id, sentenceId, title, pointerText }) => [
      id,
      { sentenceId, title, pointerText },
    ]),
  ),
  contextFields: [
    { parameterId: "T", label: "Temperature", unit: "K" },
    { parameterId: "nuCutoff", label: "Frequency cutoff", unit: "Hz" },
  ],
});
