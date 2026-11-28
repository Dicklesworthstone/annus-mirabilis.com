import { AvogadroLab } from "../../components/lab/avogadro/AvogadroLab.tsx";
import labDigests from "../../generated/lab-source-digests.json";
import type { ExperimentViewProps } from "../dispatch.tsx";
import "./clarificationLabStyles.ts";

/** The comparison's real owner, scoped to the passage rather than the paper's query string. */
export default function AvogadroClarificationView({ instanceId }: ExperimentViewProps) {
  return (
    <AvogadroLab
      sourceDigest={labDigests["avogadro-lab"]}
      instanceId={instanceId}
      restoreFromLocation={false}
    />
  );
}
