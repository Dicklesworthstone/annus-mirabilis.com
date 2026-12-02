/**
 * The source's moving-mirror calculation: change frame, reflect, change back, and balance work.
 * Prime counts identify both the frame and the stage of reflection. The printed frequency
 * misprint on p. 915 is retained and explained, never admitted as an equivalent corrected law.
 * Source correction receipt: docs/provenance/ap-17-891.md, err-typo-p915-1 (PDF page 25).
 */
import type { Expression } from "../ast.ts";
import type { OperationReading } from "./massEnergyOperations.ts";
import type { RelativityOperationGuide } from "./relativityOperations.ts";

type Primary = RelativityOperationGuide["primary"][string];
type Readings = Readonly<Record<string, Primary>>;
const DIMENSIONLESS = ["0", "0", "0", "0", "0", "0"];
const AMPLITUDE = ["-1/2", "1/2", "-1", "0", "0", "0"];
const FREQUENCY = ["0", "0", "-1", "0", "0", "0"];
const PRESSURE = ["-1", "1", "-2", "0", "0", "0"];
const SPEEDS = ["frameSpeed", "speedOfLight"];
const INCIDENT_ANGLE = "propagationAngleStationary";
const REFLECTED_ANGLE = "propagationAngleReflectedMoving";
const PREMISE =
  "A plane wave meets a perfectly reflecting plane mirror moving at constant signed speed v along K's positive x axis. The mirror is at rest in k; V is the positive light speed and |v| < V. The incoming beam reaches the illuminated face only when cos(phi) > v/V. Unprimed quantities describe incident light in K, single primes incident light in k, double primes reflected light in k, and triple primes reflected light in K. Each angle names the direction the light travels, not the opposite direction toward its source.";
const NEXT = {
  href: "/papers/special-relativity/s8/#sr-mirror-derivation",
  label: "Follow reflection, the return transformation and the moving-boundary energy balance",
};
const MISPRINT =
  "The last denominator is printed as (1 - v/V)^2. This is the recorded p. 915 misprint: composing the preceding transformations gives 1 - (v/V)^2 instead. The middle expression remains correct. The source is kept as printed; matching dimensions do not make the last equality true. The laboratory uses the composed transformation.";

function primary(
  kind: Expression["kind"],
  quantities: readonly string[],
  reading: OperationReading,
  literalNumbers: readonly string[] = [],
  constantNames: readonly string[] = [],
): Primary {
  return { kind, quantities, literalNumbers, constantNames, ...reading };
}

function symbol(quantityId: string): Primary {
  return primary("symbol", [quantityId], {
    title: "Keep the frame and reflection stage of this quantity",
    does: "Use the quantity at this precise place in the incident, mirror-frame or reflected-light calculation.",
    why: "Incident and reflected amplitudes, frequencies and angles can have identical units while describing different light. Exchanging a primed and an unprimed quantity changes the calculation.",
    foundation: "frames-events",
  });
}

const COSINE: OperationReading = {
  title: "Project this ray onto the mirror's motion axis",
  does: "Take the cosine of the propagation angle in the frame and reflection stage named by its primes.",
  why: "Cosine is the signed x component of a unit propagation direction. Reflection reverses that component in the mirror's own frame; changing frame then changes the angle again.",
  foundation: "fields-waves",
};

function cosine(path: string, angle: string): Readings {
  return {
    [path]: { ...primary("function", [angle], COSINE), functionName: "cos" },
    [path + ".argument"]: symbol(angle),
  };
}

function speedRatio(path: string): Readings {
  return {
    [path]: primary("quotient", SPEEDS, {
      title: "Compare the signed mirror speed with light speed",
      does: "Divide v by the positive light speed V, keeping the sign of v.",
      why: "The dimensionless ratio has magnitude below one. It is not Einstein's beta, which denotes the Lorentz factor in this paper.",
      foundation: "bridge-fractions-ratios",
    }),
    [path + ".numerator"]: symbol("frameSpeed"),
    [path + ".denominator"]: symbol("speedOfLight"),
  };
}

function squaredSpeed(path: string): Readings {
  return {
    [path]: primary("power", SPEEDS, {
      title: "Square the complete speed ratio",
      does: "Square v/V as one quantity.",
      why: "Reversing the mirror's velocity leaves this term unchanged. The square applies to the ratio alone, not to one minus that ratio.",
      foundation: "bridge-fractions-ratios",
    }),
    ...speedRatio(path + ".base.argument"),
  };
}

function normalization(path: string): Readings {
  return {
    [path]: primary(
      "sum",
      SPEEDS,
      {
        title: "Keep the subluminal normalization",
        does: "Form 1 - (v/V)^2, subtracting the square from one.",
        why: "This factor is positive for |v| < V and equals one at rest. It is distinct from (1 - v/V)^2; the difference matters in the printed frequency misprint.",
        foundation: "frames-events",
      },
      ["1"],
    ),
    [path + ".args.1"]: primary("negate", SPEEDS, {
      title: "Subtract the squared ratio",
      does: "Apply the minus sign to the whole square (v/V)^2.",
      why: "Changing this sign would replace the Lorentz normalization with a different expression.",
      foundation: "bridge-negative-numbers-direction",
    }),
    ...squaredSpeed(path + ".args.1.argument"),
  };
}

function directionFactor(path: string, angle: string, inverse: boolean): Readings {
  const signed = path + ".args.1";
  const product = inverse ? signed : signed + ".argument";
  const quantities = [...SPEEDS, angle];
  return {
    [path]: primary(
      "sum",
      quantities,
      {
        title: inverse
          ? "Reverse the boost for the reflected ray"
          : "Account for the incoming direction",
        does: inverse
          ? "Form 1 + (v/V) cos(phi double prime), using the reflected direction in k."
          : "Form 1 - (v/V) cos(phi), using the incident direction in K.",
        why: inverse
          ? "Returning from k to K reverses the boost sign. Reflection has already changed the ray; reusing the incident angle would describe a different event."
          : "The frame moves along x, so only the incident ray's x-direction component enters this factor. The Lorentz normalization alone cannot determine the shift.",
        foundation: "fields-waves",
      },
      ["1"],
    ),
    ...(!inverse
      ? {
          [signed]: primary("negate", quantities, {
            title: "Subtract the directional motion term",
            does: "Subtract the complete product (v/V) cos(phi).",
            why: "This minus sign belongs to the transformation from K to the mirror's frame. The return transformation has the opposite sign and uses the reflected angle.",
            foundation: "bridge-negative-numbers-direction",
          }),
        }
      : {}),
    [product]: primary("product", quantities, {
      title: "Combine speed with the ray's direction",
      does: "Multiply the signed speed ratio by the cosine belonging to this ray and frame.",
      why: "Both factors are dimensionless, but their roles are different. Swapping the frame of the angle would not be detected by units alone.",
      foundation: "fields-waves",
    }),
    ...speedRatio(product + ".args.0"),
    ...cosine(product + ".args.1", angle),
  };
}

function dopplerFactor(path: string, angle: string, inverse: boolean): Readings {
  return {
    [path]: primary(
      "quotient",
      [...SPEEDS, angle],
      {
        title: inverse
          ? "Transform the reflected light back to K"
          : "Transform the incident light into k",
        does: "Divide the complete directional factor by the positive square root of 1 - (v/V)^2.",
        why: "Section 7 gives this transformation for a plane wave. Amplitude and frequency acquire the same positive factor; energy density acquires its square.",
        foundation: "fields-waves",
      },
      ["1", "1"],
    ),
    ...directionFactor(path + ".numerator", angle, inverse),
    [path + ".denominator"]: primary(
      "root",
      SPEEDS,
      {
        title: "Use the positive Lorentz square root",
        does: "Take the positive root of 1 - (v/V)^2 before dividing.",
        why: "The branch is continuous from a stationary mirror. Neither sign reversal of v nor reflection changes this normalization.",
        foundation: "frames-events",
      },
      ["1"],
    ),
    ...normalization(path + ".denominator.radicand"),
  };
}

function directionDifference(path: string, angle: string, inverse: boolean): Readings {
  const signed = path + ".args.1";
  return {
    [path]: primary("sum", [...SPEEDS, angle], {
      title: inverse
        ? "Return the direction component to K"
        : "Compare the ray's normal motion with the mirror",
      does: inverse
        ? "Add v/V to cos(phi double prime)."
        : "Subtract v/V from the incoming direction cosine cos(phi).",
      why: inverse
        ? "The boost is reversed after reflection. The resulting ray need not have a negative x component in K; it only needs to separate from the mirror."
        : "V cos(phi) - v is the normal closing speed in K. It must be positive for the incident ray to reach this face of the mirror.",
      foundation: "frames-events",
    }),
    ...cosine(path + ".args.0", angle),
    ...(!inverse
      ? {
          [signed]: primary("negate", SPEEDS, {
            title: "Subtract the mirror's signed speed ratio",
            does: "Subtract the whole fraction v/V from the direction cosine.",
            why: "A receding mirror reduces the incoming closing speed. Adding the ratio would instead give the other boost direction.",
            foundation: "bridge-negative-numbers-direction",
          }),
        }
      : {}),
    ...speedRatio(inverse ? signed : signed + ".argument"),
  };
}

function aberration(path: string, angle: string, inverse: boolean): Readings {
  return {
    [path]: primary(
      "quotient",
      [...SPEEDS, angle],
      {
        title: inverse
          ? "Aberrate the reflected direction back to K"
          : "Find the incident direction in the mirror's frame",
        does: "Divide the signed direction numerator by the complete directional denominator.",
        why: "A direction cosine is a velocity component divided by light speed. Relativistic velocity composition changes both numerator and denominator; subtracting v/V alone is insufficient.",
        foundation: "frames-events",
      },
      ["1"],
    ),
    ...directionDifference(path + ".numerator", angle, inverse),
    ...directionFactor(path + ".denominator", angle, inverse),
  };
}

function incidentScalar(quantity: "lightAmplitude" | "waveFrequency"): RelativityOperationGuide {
  const label = quantity === "lightAmplitude" ? "amplitude" : "frequency";
  return {
    expectedRowDimensions: [quantity === "lightAmplitude" ? AMPLITUDE : FREQUENCY],
    symbolIndices: {},
    functions: { cos: COSINE },
    context:
      "Section 8 first expresses the incident light's " + label + " in the mirror's rest frame.",
    premise: PREMISE,
    next: NEXT,
    primary: {
      row1: primary(
        "relation",
        [quantity + "Moving", quantity + "Stationary", ...SPEEDS, INCIDENT_ANGLE],
        {
          title: "Describe the same incoming light in k",
          does:
            "Multiply the incident " +
            label +
            " in K by the directional Lorentz factor to obtain its single-primed value.",
          why: "This is a change of description before the reflection, not energy supplied by the mirror. The plane-wave transformation of section 7 is the premise.",
          foundation: "fields-waves",
        },
        ["1", "1"],
      ),
      "row1.left": symbol(quantity + "Moving"),
      "row1.right.args.0": symbol(quantity + "Stationary"),
      ...dopplerFactor("row1.right.args.1", INCIDENT_ANGLE, false),
    },
  };
}

/** The independently authored collected numerator shared by the two return transformations. */
function reflectedNumerator(path: string): Readings {
  const quantities = [...SPEEDS, INCIDENT_ANGLE];
  return {
    [path]: primary(
      "sum",
      quantities,
      {
        title: "Collect the two frame changes and reflection",
        does: "Form 1 - 2 (v/V) cos(phi) + (v/V)^2 from the original incident direction in K.",
        why: "Substitute the incident aberration into the reversed reflected direction before returning to K. The factor two comes from that composition, not from squaring a single Doppler numerator.",
        foundation: "fields-waves",
      },
      ["1", "2"],
    ),
    [path + ".args.1"]: primary(
      "negate",
      quantities,
      {
        title: "Subtract the complete doubled directional term",
        does: "Subtract 2 (v/V) cos(phi) as one contribution.",
        why: "Changing its sign or dropping the factor two changes the result of composing the two boosts with reflection between them.",
        foundation: "bridge-negative-numbers-direction",
      },
      ["2"],
    ),
    ...speedRatio(path + ".args.1.argument.args.1"),
    ...cosine(path + ".args.1.argument.args.2", INCIDENT_ANGLE),
    ...squaredSpeed(path + ".args.2"),
  };
}

function reflectedScalar(quantity: "lightAmplitude" | "waveFrequency"): RelativityOperationGuide {
  const frequency = quantity === "waveFrequency";
  const label = frequency ? "frequency" : "amplitude";
  const factor = "row2.right.args.1";
  return {
    expectedRowDimensions: Array(2).fill(frequency ? FREQUENCY : AMPLITUDE),
    symbolIndices: {},
    allowChainedRelations: true,
    functions: { cos: COSINE },
    context:
      "Section 8 brings the reflected " +
      label +
      " back to K and then writes it in terms of the incident light.",
    premise: PREMISE + (frequency ? " " + MISPRINT : ""),
    next: NEXT,
    primary: {
      row1: primary(
        "relation",
        [
          quantity + "ReflectedStationary",
          quantity + "ReflectedMoving",
          ...SPEEDS,
          REFLECTED_ANGLE,
        ],
        {
          title: "Return the reflected " + label + " to K",
          does: "Transform the double-primed " + label + " from k to its triple-primed value in K.",
          why: "Reflection has already occurred in k. The inverse boost therefore uses the reflected double-primed angle and a plus sign in the directional factor.",
          foundation: "frames-events",
        },
        ["1", "1"],
      ),
      "row1.left": symbol(quantity + "ReflectedStationary"),
      "row1.right.args.0": symbol(quantity + "ReflectedMoving"),
      ...dopplerFactor("row1.right.args.1", REFLECTED_ANGLE, true),
      row2: primary(
        "relation",
        [quantity + "ReflectedStationary", quantity + "Stationary", ...SPEEDS, INCIDENT_ANGLE],
        {
          title: frequency
            ? "Recognize the misprinted last equality"
            : "Express the returned amplitude through the incoming wave",
          does: frequency
            ? "Read the final printed frequency quotient while keeping its denominator error explicit."
            : "Express A triple prime as A times the collected two-boost factor.",
          why: frequency
            ? MISPRINT
            : "The reflection rule and the two plane-wave transformations eliminate the intermediate primed quantities. This factor also gives the corrected returned frequency ratio, not the energy-density ratio.",
          foundation: "fields-waves",
        },
        ["1", "2", "1"],
      ),
      "row2.right.args.0": symbol(quantity + "Stationary"),
      [factor]: primary(
        "quotient",
        [...SPEEDS, INCIDENT_ANGLE],
        {
          title: frequency
            ? "Inspect the printed quotient without correcting it"
            : "Divide the composed numerator by the Lorentz normalization",
          does: frequency
            ? "Divide 1 - 2 (v/V) cos(phi) + (v/V)^2 by the printed square (1 - v/V)^2."
            : "Divide 1 - 2 (v/V) cos(phi) + (v/V)^2 by 1 - (v/V)^2.",
          why: frequency
            ? "This is what the last member prints, not the result of the preceding transformation. At normal incidence it incorrectly predicts no frequency shift for a moving mirror."
            : "The two positive Lorentz square roots multiply to 1 - (v/V)^2. At normal incidence the ratio reduces to (1 - v/V)/(1 + v/V).",
          foundation: "bridge-fractions-ratios",
        },
        ["1", "2", "1"],
      ),
      ...reflectedNumerator(factor + ".numerator"),
      ...(frequency
        ? {
            [factor + ".denominator"]: primary(
              "power",
              SPEEDS,
              {
                title: "Keep the printed denominator's misplaced square visible",
                does: "Square the whole group 1 - v/V, exactly as printed on p. 915.",
                why: "The recorded correction is 1 - (v/V)^2. Those two expressions have the same dimensions but different values; a dimensional check cannot settle this error.",
                foundation: "bridge-fractions-ratios",
              },
              ["1"],
            ),
            [factor + ".denominator.base.argument.args.1"]: primary("negate", SPEEDS, {
              title: "Read the subtraction inside the printed square",
              does: "Subtract v/V from one before applying the printed outer square.",
              why: "Moving the square from the complete group to the ratio would correct the relation, but it would change the source. The correction belongs in the explanation.",
              foundation: "bridge-negative-numbers-direction",
            }),
            ...speedRatio(factor + ".denominator.base.argument.args.1.argument"),
          }
        : normalization(factor + ".denominator")),
    },
  };
}

function energyDensity(path: string): Readings {
  return {
    [path]: primary(
      "quotient",
      ["lightAmplitudeStationary"],
      {
        title: "Use the incident energy density in K",
        does: "Divide A squared by 8 pi in the paper's Gaussian convention.",
        why: "This is energy per volume, which has pressure dimensions. It is not the energy crossing a fixed surface per second; a moving mirror changes how much light reaches its boundary.",
        foundation: "unit-system-1905",
      },
      ["8"],
      ["pi"],
    ),
    [path + ".numerator.base"]: symbol("lightAmplitudeStationary"),
  };
}

export const RELATIVITY_MIRROR_GUIDES: Readonly<Record<string, RelativityOperationGuide>> = {
  "eq-s8-d6": incidentScalar("lightAmplitude"),
  "eq-s8-d7": {
    expectedRowDimensions: [DIMENSIONLESS],
    symbolIndices: {},
    functions: { cos: COSINE },
    context: "Section 8 changes the incoming ray's direction to the mirror's rest frame.",
    premise: PREMISE,
    next: NEXT,
    primary: {
      row1: primary(
        "relation",
        ["propagationAngleMoving", INCIDENT_ANGLE, ...SPEEDS],
        {
          title: "Find the incident angle in k",
          does: "Use the incident aberration relation to obtain cos(phi prime).",
          why: "Reflection will reverse the normal direction in k. Reversing the original K angle before this frame change is a different calculation.",
          foundation: "frames-events",
        },
        ["1"],
      ),
      ...cosine("row1.left", "propagationAngleMoving"),
      ...aberration("row1.right", INCIDENT_ANGLE, false),
    },
  },
  "eq-s8-d8": incidentScalar("waveFrequency"),
  "eq-s8-d9": {
    expectedRowDimensions: [AMPLITUDE, DIMENSIONLESS, FREQUENCY],
    symbolIndices: {},
    functions: { cos: COSINE },
    context: "The reflection is ordinary only in k, where the ideal mirror is at rest.",
    premise:
      PREMISE +
      " The ideal reflection is elastic and specular in k. Recoil, absorption and frequency-dependent material response are not modeled.",
    next: NEXT,
    primary: {
      row1: primary("relation", ["lightAmplitudeReflectedMoving", "lightAmplitudeMoving"], {
        title: "Keep the amplitude magnitude through ideal reflection in k",
        does: "Set A double prime equal to A prime.",
        why: "The perfectly reflecting stationary mirror preserves the reflected wave's amplitude magnitude. These scalars do not encode the electric field's reflection phase.",
        foundation: "fields-waves",
      }),
      "row1.left": symbol("lightAmplitudeReflectedMoving"),
      "row1.right": symbol("lightAmplitudeMoving"),
      row2: primary("relation", [REFLECTED_ANGLE, "propagationAngleMoving"], {
        title: "Reverse the normal direction in the mirror's rest frame",
        does: "Set cos(phi double prime) equal to minus cos(phi prime).",
        why: "Specular reflection reverses the normal component while preserving the tangential component. This reversal is in k, not in K.",
        foundation: "fields-waves",
      }),
      ...cosine("row2.left", REFLECTED_ANGLE),
      "row2.right": primary("negate", ["propagationAngleMoving"], {
        title: "Reverse the normal component, not the frequency",
        does: "Negate the complete incoming cosine in k.",
        why: "Negating the angle alone would leave its cosine unchanged and would not reverse the ray's normal motion.",
        foundation: "bridge-negative-numbers-direction",
      }),
      ...cosine("row2.right.argument", "propagationAngleMoving"),
      row3: primary("relation", ["waveFrequencyReflectedMoving", "waveFrequencyMoving"], {
        title: "Preserve the frequency where the mirror is stationary",
        does: "Set nu double prime equal to nu prime.",
        why: "The ideal stationary mirror does no mechanical work in k. This equality does not assert equal incoming and outgoing frequencies in K, where the mirror moves.",
        foundation: "work-energy",
      }),
      "row3.left": symbol("waveFrequencyReflectedMoving"),
      "row3.right": symbol("waveFrequencyMoving"),
    },
  },
  "eq-s8-d10": reflectedScalar("lightAmplitude"),
  "eq-s8-d11": {
    expectedRowDimensions: [DIMENSIONLESS, DIMENSIONLESS],
    symbolIndices: {},
    allowChainedRelations: true,
    functions: { cos: COSINE },
    context:
      "The reflected ray is transformed from k back to K before its direction is expressed through the incident angle.",
    premise: PREMISE,
    next: NEXT,
    primary: {
      row1: primary(
        "relation",
        ["propagationAngleReflectedStationary", REFLECTED_ANGLE, ...SPEEDS],
        {
          title: "Return the already reflected ray to K",
          does: "Obtain cos(phi triple prime) from the inverse aberration relation acting on phi double prime.",
          why: "The inverse boost uses plus signs. Reflection already changed the angle in k; applying the incident transformation again would use the wrong frame direction.",
          foundation: "frames-events",
        },
        ["1"],
      ),
      ...cosine("row1.left", "propagationAngleReflectedStationary"),
      ...aberration("row1.right", REFLECTED_ANGLE, true),
      row2: primary(
        "relation",
        ["propagationAngleReflectedStationary", INCIDENT_ANGLE, ...SPEEDS],
        {
          title: "Write the outgoing direction using the original incident angle",
          does: "Eliminate the two intermediate angles while retaining the sign in front of the complete quotient.",
          why: "At rest this gives minus cos(phi). At nonzero speed a reflected ray can still point along positive x in K and separate from a faster mirror; it need not simply reverse its K direction.",
          foundation: "frames-events",
        },
        ["1", "2", "1", "2"],
      ),
      "row2.right": primary(
        "negate",
        [INCIDENT_ANGLE, ...SPEEDS],
        {
          title: "Negate the entire collected direction quotient",
          does: "Apply the leading minus sign to both contributions in the numerator after division.",
          why: "The sign carries the reversal performed in k. Applying it to only one term or omitting it changes the reflected direction.",
          foundation: "bridge-negative-numbers-direction",
        },
        ["1", "2", "1", "2"],
      ),
      "row2.right.argument.numerator": primary(
        "sum",
        [INCIDENT_ANGLE, ...SPEEDS],
        {
          title: "Collect the reflected-direction numerator",
          does: "Form (1 + (v/V)^2) cos(phi) - 2 v/V before applying the leading minus sign.",
          why: "This combination follows from substituting both the incident aberration and the mirror-frame reversal into the return transformation.",
          foundation: "fields-waves",
        },
        ["1", "2"],
      ),
      "row2.right.argument.numerator.args.0.args.0.argument": primary(
        "sum",
        SPEEDS,
        {
          title: "Add the squared ratio inside the direction coefficient",
          does: "Form 1 + (v/V)^2, with the plus sign shown in the source.",
          why: "This coefficient belongs to the collected direction numerator. It is not the Lorentz denominator 1 - (v/V)^2.",
          foundation: "bridge-fractions-ratios",
        },
        ["1"],
      ),
      ...squaredSpeed("row2.right.argument.numerator.args.0.args.0.argument.args.1"),
      ...cosine("row2.right.argument.numerator.args.0.args.1", INCIDENT_ANGLE),
      "row2.right.argument.numerator.args.1": primary(
        "negate",
        SPEEDS,
        {
          title: "Subtract twice the signed speed ratio",
          does: "Subtract the complete product 2 v/V inside the numerator.",
          why: "Both frame changes contribute to this term. Replacing two by one would describe neither the source's composed direction nor the mirror's rest-frame reflection.",
          foundation: "bridge-negative-numbers-direction",
        },
        ["2"],
      ),
      ...speedRatio("row2.right.argument.numerator.args.1.argument.args.1"),
      ...reflectedNumerator("row2.right.argument.denominator"),
    },
  },
  "eq-s8-d12": reflectedScalar("waveFrequency"),
  "eq-s8-d13": {
    expectedRowDimensions: [PRESSURE],
    symbolIndices: {},
    functions: { cos: COSINE },
    context:
      "Section 8 obtains pressure by balancing energy crossing the moving mirror with mechanical work.",
    premise:
      PREMISE +
      " Incident power per area is (A^2/8 pi)(V cos(phi) - v), not the flux through a fixed surface. The pressure law extends continuously to v = 0, where dividing a work rate by v would be invalid.",
    next: {
      href: "/lab/sr-11/",
      label: "Compare the moving mirror's incident power, reflected power and work",
    },
    primary: {
      row1: primary(
        "relation",
        ["radiationPressureMirror", "lightAmplitudeStationary", INCIDENT_ANGLE, ...SPEEDS],
        {
          title: "Find the pressure from the moving-boundary balance",
          does: "Multiply twice the incident energy density by (cos(phi) - v/V)^2 divided by 1 - (v/V)^2.",
          why: "For a nonzero mirror speed, the difference of incident and departing energy rates is P v. The stationary value follows by continuity. The beam must actually reach the surface; squaring a negative closing factor does not make an unilluminated mirror feel this pressure.",
          foundation: "work-energy",
        },
        ["2", "8", "1"],
        ["pi"],
      ),
      "row1.left": symbol("radiationPressureMirror"),
      ...energyDensity("row1.right.args.1"),
      "row1.right.args.2": primary(
        "quotient",
        [INCIDENT_ANGLE, ...SPEEDS],
        {
          title: "Combine interception with the relativistic return factor",
          does: "Divide the complete square of the normal closing factor by 1 - (v/V)^2.",
          why: "The square combines the illumination rate at the moving boundary with momentum transfer. A fixed-surface flux or a Doppler shift alone does not give this pressure.",
          foundation: "work-energy",
        },
        ["1"],
      ),
      "row1.right.args.2.numerator": primary("power", [INCIDENT_ANGLE, ...SPEEDS], {
        title: "Square the whole normal closing factor",
        does: "Square the difference cos(phi) - v/V as a group.",
        why: "Squaring the two terms separately would drop their cross term. The illumination condition is checked before squaring, because the square itself hides the sign.",
        foundation: "bridge-fractions-ratios",
      }),
      ...directionDifference("row1.right.args.2.numerator.base.argument", INCIDENT_ANGLE, false),
      ...normalization("row1.right.args.2.denominator"),
    },
  },
  "eq-s8-d14": {
    expectedRowDimensions: [PRESSURE],
    symbolIndices: {},
    functions: { cos: COSINE },
    context:
      "The final pressure display gives the leading low-speed approximation, also the exact stationary-mirror limit.",
    premise:
      PREMISE +
      " Here the velocity-dependent corrections are dropped. At a fixed incident angle this is the leading v/V -> 0 term, not an approximation retaining the linear correction; near grazing incidence that omission need not have small relative error.",
    next: { href: "/lab/sr-11/", label: "Compare stationary and moving-mirror pressures" },
    primary: {
      row1: primary(
        "relation",
        ["radiationPressureMirror", "lightAmplitudeStationary", INCIDENT_ANGLE],
        {
          title: "Take the stationary leading term",
          does: "Set the pressure to twice the incident energy density times cos(phi) squared after dropping velocity corrections.",
          why: "The exact moving formula reduces to this at v = 0. Its omitted linear term is proportional to -4 (A^2/8 pi)(v/V) cos(phi), so this expression must not be presented as the pressure at every speed.",
          foundation: "taylor-expansion",
        },
        ["2", "8"],
        ["pi"],
      ),
      "row1.left": symbol("radiationPressureMirror"),
      ...energyDensity("row1.right.args.1"),
      "row1.right.args.2": primary("power", [INCIDENT_ANGLE], {
        title: "Square the direction cosine, not the angle",
        does: "Compute cos(phi) and multiply that result by itself.",
        why: "One normal-direction factor sets how much light crosses a unit area, and the other selects the normal momentum reversed by reflection. This is not cos(phi squared).",
        foundation: "fields-waves",
      }),
      ...cosine("row1.right.args.2.base", INCIDENT_ANGLE),
    },
  },
};
