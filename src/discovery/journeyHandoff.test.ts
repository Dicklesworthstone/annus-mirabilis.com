import { describe, expect, test } from "bun:test";
import { BM01_DEFAULTS } from "../experiments/bm01/definition.ts";
import { decodeBm01Settings, encodeBm01Settings } from "../experiments/bm01/permalink.ts";
import { BM03_DEFAULTS } from "../experiments/bm03/definition.ts";
import { decodeBm03Settings, encodeBm03Settings } from "../experiments/bm03/permalink.ts";
import { BM04_DEFAULTS } from "../experiments/bm04/definition.ts";
import { decodeBm04Settings, encodeBm04Settings } from "../experiments/bm04/permalink.ts";
import { BM05_DEFAULTS } from "../experiments/bm05/definition.ts";
import { decodeBm05Settings, encodeBm05Settings } from "../experiments/bm05/permalink.ts";
import { BM06_DEFAULTS } from "../experiments/bm06/definition.ts";
import { decodeBm06Settings, encodeBm06Settings } from "../experiments/bm06/permalink.ts";
import { BM07_DEFAULTS } from "../experiments/bm07/definition.ts";
import { decodeBm07Settings, encodeBm07Settings } from "../experiments/bm07/permalink.ts";
import { LQ01_DEFAULTS } from "../experiments/lq01/definition.ts";
import { decodeLq01Settings, encodeLq01Settings } from "../experiments/lq01/permalink.ts";
import { LQ05_DEFAULTS } from "../experiments/lq05/definition.ts";
import { decodeLq05Settings, encodeLq05Settings } from "../experiments/lq05/permalink.ts";
import { LQ06_DEFAULTS } from "../experiments/lq06/definition.ts";
import { decodeLq06Settings, encodeLq06Settings } from "../experiments/lq06/permalink.ts";
import { LQ07_DEFAULTS } from "../experiments/lq07/definition.ts";
import { decodeLq07Settings, encodeLq07Settings } from "../experiments/lq07/permalink.ts";
import { LQ09_DEFAULTS } from "../experiments/lq09/definition.ts";
import { decodeLq09Settings, encodeLq09Settings } from "../experiments/lq09/permalink.ts";
import { ME01_DEFAULTS } from "../experiments/me01/definition.ts";
import { decodeMe01Settings, encodeMe01Settings } from "../experiments/me01/permalink.ts";
import { ME02_DEFAULTS } from "../experiments/me02/definition.ts";
import { decodeMe02Settings, encodeMe02Settings } from "../experiments/me02/permalink.ts";
import { settingsQuery } from "../experiments/permalinkSettings.ts";
import { SR03_DEFAULTS } from "../experiments/sr03/definition.ts";
import { decodeSr03Settings, encodeSr03Settings } from "../experiments/sr03/permalink.ts";
import { decodeSr07Settings } from "../experiments/sr07/permalink.ts";
import { withoutJourneyHandoff } from "./journeyHandoff.ts";

const handoff = "journey=brownian-motion&journey-step=step-04";
function withHandoff(search: string): string {
  return `?${new URLSearchParams(search)}&${handoff}`;
}

function settingsCase<P>(
  name: string,
  defaults: P,
  encode: (parameters: P) => string,
  decode: (search: string) => Readonly<{ kind: string }>,
  absent: string,
) {
  return { name, encoded: encode(defaults), decode, absent };
}

// Use the real decoders and their valid authored settings. Navigation must be orthogonal to
// both a full settings record and the ordinary worked example shown on a bare lab route.
const cases = [
  settingsCase("bm-01", BM01_DEFAULTS, encodeBm01Settings, decodeBm01Settings, "absent"),
  settingsCase("bm-03", BM03_DEFAULTS, encodeBm03Settings, decodeBm03Settings, "absent"),
  settingsCase("bm-04", BM04_DEFAULTS, encodeBm04Settings, decodeBm04Settings, "absent"),
  settingsCase("bm-05", BM05_DEFAULTS, encodeBm05Settings, decodeBm05Settings, "absent"),
  settingsCase("bm-06", BM06_DEFAULTS, encodeBm06Settings, decodeBm06Settings, "absent"),
  settingsCase("bm-07", BM07_DEFAULTS, encodeBm07Settings, decodeBm07Settings, "absent"),
  settingsCase("lq-01", LQ01_DEFAULTS, encodeLq01Settings, decodeLq01Settings, "absent"),
  settingsCase("lq-05", LQ05_DEFAULTS, encodeLq05Settings, decodeLq05Settings, "empty"),
  settingsCase("lq-06", LQ06_DEFAULTS, encodeLq06Settings, decodeLq06Settings, "absent"),
  settingsCase("lq-07", LQ07_DEFAULTS, encodeLq07Settings, decodeLq07Settings, "empty"),
  settingsCase("lq-09", LQ09_DEFAULTS, encodeLq09Settings, decodeLq09Settings, "empty"),
  settingsCase("sr-03", SR03_DEFAULTS, encodeSr03Settings, decodeSr03Settings, "absent"),
  settingsCase(
    "me-01",
    { ...ME01_DEFAULTS, step: "two-balances" as const },
    encodeMe01Settings,
    decodeMe01Settings,
    "none",
  ),
  settingsCase("me-02", ME02_DEFAULTS, encodeMe02Settings, decodeMe02Settings, "none"),
];

describe("journey metadata never becomes laboratory input", () => {
  for (const { name, encoded, decode, absent } of cases) {
    test(`${name}: a journey-only address keeps the worked example`, () => {
      expect(decode(`?${handoff}`)).toEqual({ kind: absent });
    });

    test(`${name}: a settings address carries precisely the same scientific state`, () => {
      const baseline = decode(encoded);
      expect(baseline.kind).toBe("settings");
      expect(decode(withHandoff(encoded))).toEqual(baseline);
    });

    test(`${name}: navigation does not turn malformed settings into a valid experiment`, () => {
      const broken = new URLSearchParams(encoded);
      const key = [...broken.keys()][0];
      if (key === undefined) throw new Error("The real settings encoder produced no parameters.");
      broken.set(key, "not-a-setting");
      expect(decode(`?${broken}`).kind).toBe("invalid");
      expect(decode(withHandoff(broken.toString())).kind).toBe("invalid");
    });

    test(`${name}: the original length limit applies before navigation is removed`, () => {
      expect(decode(`?journey=${"x".repeat(5000)}&journey-step=step-04`).kind).toBe("invalid");
    });
  }

  test("scientific step controls keep their own namespace", () => {
    expect(decodeMe01Settings(`?step=two-balances&${handoff}`)).toEqual(
      decodeMe01Settings("?step=two-balances"),
    );
    expect(decodeSr07Settings(`?step=2&${handoff}`)).toEqual(decodeSr07Settings("?step=2"));
    expect(decodeSr07Settings(`?${handoff}`)).toEqual({ kind: "none" });
  });

  test("only the two reserved navigation keys are excluded", () => {
    const query = withoutJourneyHandoff(`?${handoff}&step=2&step=3&note=private&tape=abc%2Bdef`);
    expect([...query]).toEqual([
      ["step", "2"],
      ["step", "3"],
      ["note", "private"],
      ["tape", "abc+def"],
    ]);
    expect(() => settingsQuery(`?${handoff}&unknown=1`, ["step"])).toThrow("Unknown setting");
    expect(() => settingsQuery(`?${handoff}&step=2&step=3`, ["step"])).toThrow("Repeated setting");
    expect(settingsQuery(`?${handoff}&tape=owner-handles-this`, ["step"])).toBeNull();
  });

  test("a malformed return address is navigation's concern and cannot replace valid controls", () => {
    const settings = encodeBm05Settings(BM05_DEFAULTS);
    expect(
      decodeBm05Settings(`${settings}&journey=unknown&journey-step=bad&journey-step=duplicate`),
    ).toEqual(decodeBm05Settings(settings));
  });
});
