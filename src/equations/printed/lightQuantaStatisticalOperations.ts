/**
 * The source's full spectrum, independent-system entropy argument and mean quantum energy.
 * These six printed relations keep their distinct physical and statistical premises.
 */
import type { LightQuantaEntropyGuide } from "./lightQuantaEntropyOperations.ts";

type Reading = LightQuantaEntropyGuide["primary"][string];
const ENERGY = ["2", "1", "-2", "0", "0", "0"];
const ENTROPY = ["2", "1", "-2", "-1", "0", "0"];
const SPECTRAL_DENSITY = ["-1", "1", "-1", "0", "0", "0"];
const THERMAL = ["molarGasConstant", "avogadroConstant", "temperature"];
const SPECTRAL = ["wienConstantAlpha", "frequency", "wienConstantBeta", "temperature"];
const EXPONENT = ["wienConstantBeta", "frequency", "temperature"];
const STATISTICAL = ["entropy", "configurationProbability"];
const SPECTRUM = {
  href: "/lab/lq-03/",
  label: "Compare the full spectrum with its two limiting forms",
};
const INDEPENDENCE = {
  href: "/papers/light-quanta/#arg-lq-independent-configurations",
  label: "Follow the independent-system argument from probability to entropy",
};
const QUANTA = {
  href: "/papers/light-quanta/#arg-lq-entropy-correspondence",
  label: "Return to the restricted entropy correspondence and the light-quantum hypothesis",
};
const PROBABILITY_PREMISE =
  "Each system's entropy is taken to be a function of its positive configuration probability. For systems that do not act on one another, the total entropy is additive and the joint probability is the product of the two independent probabilities. These are physical and statistical premises, not consequences of dimensional agreement. The relation does not license multiplying probabilities of correlated configurations.";
const MEAN_PREMISE =
  "Use the paper's Wien spectral model and its hypothesis that one quantum of frequency nu has energy R beta nu/N. Alpha, beta, R, N and the absolute temperature are positive. The quotient is a count-weighted mean energy, not the energy of every quantum. The printed calculation integrates the Wien form across the entire nonnegative frequency range. Wien's approximation is justified for dilute, high-frequency radiation; using it down to zero is a formal extension of that approximation. Thus 3 R T/N belongs to this model calculation; it is not the exact mean quantum energy of the full Planck spectrum.";
const cube: Reading = {
  kind: "power",
  exponent: 3,
  quantities: ["frequency"],
  title: "Cube the frequency on the printed frequency basis",
  does: "Multiply nu by itself three times before multiplying by alpha.",
  why: "Alpha nu cubed has frequency-basis energy-density dimensions. A wavelength density needs a change-of-variable factor and cannot be obtained by relabelling nu.",
  foundation: "fields-waves",
};
const positiveExponent: Reading = {
  kind: "quotient",
  quantities: EXPONENT,
  title: "Compare the quantum scale with the thermal scale",
  does: "Divide beta nu by the positive absolute temperature T.",
  why: "Beta nu has temperature dimensions, so the complete ratio is dimensionless and positive. Its size distinguishes the low-frequency and Wien regimes.",
  foundation: "quantities-units",
};
const thermalCoefficient: Reading = {
  kind: "quotient",
  quantities: ["molarGasConstant", "avogadroConstant"],
  title: "Convert the molar thermal scale to one constituent",
  does: "Divide the molar gas constant R by the molecular number per mole N.",
  why: "The amount dimensions cancel, leaving energy per temperature. Multiplication by T supplies an energy; it does not by itself specify a quantum's frequency.",
  foundation: "unit-system-1905",
};
const entropyFunction: Reading = {
  kind: "symbol",
  quantities: STATISTICAL,
  functionArguments: ["configurationProbability"],
  title: "Evaluate entropy as a function of probability",
  does: "The parentheses apply the named entropy function to its configuration probability. They do not multiply an entropy by a probability.",
  why: "The function's result has entropy dimensions while its argument is dimensionless. Distinct subscripts retain the two systems' identities and allow different additive entropy references.",
  foundation: "functions-graphs",
};
const entropySum: Reading = {
  kind: "sum",
  quantities: ["entropy"],
  title: "Add the entropies of the two independent systems",
  does: "Add S1 and S2 while keeping their system labels separate.",
  why: "The source assumes entropy is additive for these systems. Adding probabilities instead would describe a different event and would not supply their joint probability.",
  foundation: "entropy-multiplicity",
};
const wienExponential: Reading = {
  kind: "function",
  functionName: "exp",
  quantities: EXPONENT,
  title: "Use the exponentially decaying Wien factor",
  does: "Raise e to minus beta nu/T inside the frequency integral.",
  why: "The negative sign suppresses the high-frequency tail. Without it the integral diverges and no finite mean follows from this calculation.",
  foundation: "exponentials",
};
const negativeExponent: Reading = {
  kind: "negate",
  quantities: EXPONENT,
  title: "Keep the decay sign inside the exponential",
  does: "Negate the complete positive ratio beta nu/T.",
  why: "This is a decaying spectrum, not an exponential growth law. A sign reversal leaves the units unchanged but destroys the convergence used by the mean-energy argument.",
  foundation: "exponentials",
};

export const LIGHT_QUANTA_STATISTICAL_GUIDES: Readonly<Record<string, LightQuantaEntropyGuide>> = {
  "eq-s2-d1": {
    expectedDimension: SPECTRAL_DENSITY,
    allowExponentials: true,
    context:
      "The paper states Planck's full frequency spectrum before comparing its low-frequency limit with classical equipartition.",
    premise:
      "This is the equilibrium frequency-density law with positive alpha, beta, frequency nu and absolute temperature T. It is not Wien's limiting law: the denominator retains the subtraction of one. Taking the low-frequency limit requires a series expansion; taking the Wien limit requires a large beta nu/T. Neither limit can be substituted for this full expression at arbitrary frequency.",
    next: SPECTRUM,
    primary: {
      row1: {
        kind: "relation",
        quantities: ["frequencyEnergyDensity", ...SPECTRAL],
        literalNumbers: ["1"],
        constantNames: [],
        title: "State the complete Planck spectral relation",
        does: "The frequency-basis energy density equals alpha nu cubed divided by exp(beta nu/T) minus one.",
        why: "Keeping the whole denominator is what distinguishes the full spectrum from its classical and Wien limiting forms. The historical constants remain alpha and beta rather than silently importing a later notation or derivation.",
        foundation: "fields-waves",
      },
      "row1.right.numerator.args.1": cube,
      "row1.right.denominator": {
        kind: "sum",
        quantities: EXPONENT,
        literalNumbers: ["1"],
        title: "Subtract one before dividing",
        does: "Form the exponential minus one as the complete denominator of the spectral density.",
        why: "At low frequency the exponential is close to one, so this subtraction is essential. Dropping it produces Wien's approximation; adding one instead changes the spectrum even though the dimensions remain consistent.",
        foundation: "exponentials",
      },
      "row1.right.denominator.args.0": {
        kind: "function",
        functionName: "exp",
        quantities: EXPONENT,
        title: "Use the positive exponential in Planck's denominator",
        does: "Raise e to the positive ratio beta nu/T.",
        why: "The denominator contains the growing exponential minus one; the division makes the high-frequency spectrum decay. This is not a decaying exponential multiplied into the numerator until the Wien approximation is taken.",
        foundation: "exponentials",
      },
      "row1.right.denominator.args.0.argument": positiveExponent,
      "row1.right.denominator.args.1": {
        kind: "negate",
        quantities: [],
        literalNumbers: ["1"],
        title: "Retain the subtraction of the dimensionless one",
        does: "Subtract exactly one from the exponential.",
        why: "Changing this to addition or to another constant would alter the low-frequency behavior without a dimensional warning. The entire denominator remains positive for beta nu/T greater than zero.",
        foundation: "bridge-negative-numbers-direction",
      },
    },
  },
  "eq-s5-d1": {
    expectedDimension: ENTROPY,
    symbolIndices: {
      S_1: "1",
      S_2: "2",
      "\\varphi_1": "1",
      "\\varphi_2": "2",
      W_1: "1",
      W_2: "2",
    },
    functionArities: { entropy: [0, 1] },
    context: "Associate each of two systems with its own entropy-probability function.",
    premise: PROBABILITY_PREMISE,
    next: INDEPENDENCE,
    primary: {
      row1: {
        kind: "relation",
        quantities: STATISTICAL,
        literalNumbers: [],
        constantNames: [],
        title: "State the first system's entropy-probability relation",
        does: "S1 is phi1 evaluated at W1, with the first system's own configuration probability and entropy reference.",
        why: "No logarithmic form has been derived at this stage. The source starts from an unknown function for each system before imposing their composition rule.",
        foundation: "entropy-multiplicity",
      },
      "row1.right": entropyFunction,
      row2: {
        kind: "relation",
        quantities: STATISTICAL,
        literalNumbers: [],
        constantNames: [],
        title: "State the second system's entropy-probability relation",
        does: "S2 is phi2 evaluated at W2, preserving the second system's own labels.",
        why: "The two relations have the same dimensions without requiring the two systems to have the same entropy or probability.",
        foundation: "entropy-multiplicity",
      },
      "row2.right": entropyFunction,
    },
  },
  "eq-s5-d2": {
    expectedDimension: ENTROPY,
    allowChainedRelations: true,
    symbolIndices: { S_1: "1", S_2: "2" },
    functionArities: { entropy: [0, 1] },
    context:
      "The combined system's entropy is both additive and a function of its joint probability.",
    premise: PROBABILITY_PREMISE,
    next: INDEPENDENCE,
    primary: {
      row1: {
        kind: "relation",
        quantities: ["entropy"],
        literalNumbers: [],
        constantNames: [],
        title: "State the entropy-additivity premise",
        does: "The combined entropy S equals S1 plus S2.",
        why: "This is an assumption about combining the specified systems, not an arithmetic proof that all physical systems have additive entropy.",
        foundation: "entropy-multiplicity",
      },
      "row1.right": entropySum,
      row2: {
        kind: "relation",
        quantities: STATISTICAL,
        literalNumbers: [],
        constantNames: [],
        title: "Describe the same combined entropy by its probability",
        does: "The continuation equality identifies the same S with phi evaluated at the joint probability W.",
        why: "The joint probability is subsequently W1 times W2 under independence. Keeping the same left side connects that statistical composition with the entropy sum.",
        foundation: "bridge-equals-sign-relationship",
      },
      "row2.right": entropyFunction,
    },
  },
  "eq-s5-d4": {
    expectedDimension: ENTROPY,
    symbolIndices: { "\\varphi_1": "1", "\\varphi_2": "2", W_1: "1", W_2: "2" },
    functionArities: { entropy: [0, 1] },
    context: "Combine multiplicative independent probabilities with additive entropies.",
    premise:
      PROBABILITY_PREMISE +
      " With suitable regularity, the resulting functional relation motivates logarithmic functions with a common coefficient and system-specific additive constants. No numerical value of that coefficient follows from composition alone.",
    next: INDEPENDENCE,
    primary: {
      row1: {
        kind: "relation",
        quantities: STATISTICAL,
        literalNumbers: [],
        constantNames: [],
        title: "Require one entropy for the same combined state",
        does: "Phi evaluated at W1 times W2 equals phi1 of W1 plus phi2 of W2.",
        why: "The logarithm converts products into sums, explaining why it is suited to this composition rule. Statistical independence and entropy additivity remain separate premises.",
        foundation: "logarithms",
      },
      "row1.left": {
        kind: "symbol",
        quantities: STATISTICAL,
        title: "Apply the combined-system entropy function to the joint probability",
        does: "First form W1 times W2 inside the parentheses, then evaluate phi at that product.",
        why: "Phi(W1 W2) is an application of one function to one joint probability. It is neither phi(W1) times W2 nor a product of two entropy values.",
        foundation: "functions-graphs",
      },
      "row1.left.at": {
        kind: "product",
        quantities: ["configurationProbability"],
        title: "Multiply the two independent chances",
        does: "W1 times W2 is the probability that both specified configurations occur.",
        why: "Independence is required. Replacing the product by a sum changes the event and breaks the entropy-composition argument, even though probability remains dimensionless.",
        foundation: "probability-independence",
      },
      "row1.right": {
        ...entropySum,
        quantities: STATISTICAL,
        does: "Evaluate phi1 at W1 and phi2 at W2, then add their entropy values.",
      },
      "row1.right.args.0": entropyFunction,
      "row1.right.args.1": entropyFunction,
    },
  },
  "eq-s5-d10": {
    expectedDimension: ENERGY,
    context:
      "The footnote recovers the ideal-gas relation using n molecular points out of N per mole.",
    premise:
      "This is an ideal gas in equilibrium at positive temperature and volume. n counts independently movable molecular points; N is the number per mole, so n/N is an amount of substance. The footnote's entropy argument retains its thermodynamic assumptions; matching energy dimensions does not derive the gas law for arbitrary interacting matter.",
    next: {
      href: "/papers/light-quanta/view/english/#s5",
      label: "Read section 5's entropy argument and its thermodynamic footnote",
    },
    primary: {
      row1: {
        kind: "relation",
        quantities: ["pressure", "volume", ...THERMAL, "independentPointCount"],
        literalNumbers: [],
        constantNames: [],
        title: "Connect pressure-volume energy to the molecular thermal scale",
        does: "Pressure p times volume v equals R times n/N times T.",
        why: "Both sides have energy dimensions. The count-to-amount conversion is n/N, not n times N; removing it would lose the molecular-number scale the footnote is establishing.",
        foundation: "entropy-temperature",
      },
      "row1.left": {
        kind: "product",
        quantities: ["pressure", "volume"],
        title: "Multiply pressure by volume",
        does: "The product p v is the pressure-volume energy scale of this gas state.",
        why: "Pressure is energy per volume, so the volume cancels its density dimension. This state product is not itself a work integral over a changing volume.",
        foundation: "work-energy",
      },
      "row1.right": {
        kind: "product",
        quantities: [...THERMAL, "independentPointCount"],
        title: "Apply the molar gas constant to the actual amount",
        does: "Multiply R by the amount n/N and by the absolute temperature T.",
        why: "R is per mole and per temperature. Including the actual amount and temperature yields the energy scale for all n points.",
        foundation: "quantities-units",
      },
      "row1.right.args.1": {
        kind: "quotient",
        quantities: ["independentPointCount", "avogadroConstant"],
        title: "Convert the point count into amount of substance",
        does: "Divide the dimensionless count n by N, the number of points per mole.",
        why: "The quotient has amount dimensions. It is not a probability and is not dimensionless merely because both symbols describe numbers of constituents.",
        foundation: "unit-system-1905",
      },
    },
  },
  "eq-s6-d5": {
    expectedDimension: ENERGY,
    allowCalculus: true,
    allowExponentials: true,
    context: "Divide total Wien-model radiation energy by its hypothesized quantum count.",
    premise: MEAN_PREMISE,
    next: QUANTA,
    primary: {
      row1: {
        kind: "relation",
        quantities: [...SPECTRAL, "avogadroConstant", "molarGasConstant"],
        literalNumbers: ["0", "0", "3"],
        constantNames: ["infinity", "infinity"],
        title: "Obtain the mean quantum energy for the integrated Wien model",
        does: "The ratio of the energy and count integrals is three times R T/N.",
        why: "With x = beta nu/T, the integrals reduce to x cubed exp(-x) and x squared exp(-x). Their factorial integrals have ratio 6/2 = 3. This calculation depends on extending the Wien model through the whole integration range.",
        foundation: "integration",
      },
      "row1.left": {
        kind: "quotient",
        quantities: [...SPECTRAL, "avogadroConstant", "molarGasConstant"],
        title: "Divide energy density by number density",
        does: "Divide the frequency-integrated energy per volume by the frequency-integrated number of hypothesized quanta per volume.",
        why: "The common volume cancels, leaving energy per quantum. A ratio of these integrals is not an unweighted average over frequency, nor is it the integral of their pointwise ratio.",
        foundation: "mean-variance-rms",
      },
      "row1.left.numerator": {
        kind: "integral",
        quantities: SPECTRAL,
        variableQuantity: "frequency",
        integralBounds: "nonnegative",
        title: "Sum the Wien energy density over frequencies",
        does: "Integrate alpha nu cubed exp(-beta nu/T) from zero to infinity with respect to nu.",
        why: "The frequency measure removes the per-frequency dimension and leaves energy per volume. The exponential gives convergence; the range remains the source's stated model extension.",
        foundation: "integration",
      },
      "row1.left.numerator.expression.args.1": cube,
      "row1.left.numerator.expression.args.2": wienExponential,
      "row1.left.numerator.expression.args.2.argument": negativeExponent,
      "row1.left.numerator.expression.args.2.argument.argument": positiveExponent,
      "row1.left.denominator": {
        kind: "integral",
        quantities: [...SPECTRAL, "avogadroConstant", "molarGasConstant"],
        variableQuantity: "frequency",
        integralBounds: "nonnegative",
        title: "Sum the hypothesized number of quanta per volume",
        does: "Divide each frequency interval's energy by R beta nu/N and integrate the resulting count density from zero to infinity.",
        why: "This conversion uses the light-quantum hypothesis; an energy-density spectrum alone does not count independent quanta. One frequency factor cancels, so the count integral has a different weighting from the energy integral.",
        foundation: "integration",
      },
      "row1.left.denominator.expression.args.0": {
        kind: "quotient",
        quantities: ["avogadroConstant", "molarGasConstant", "wienConstantBeta", "frequency"],
        title: "Convert energy at one frequency into its quantum count",
        does: "Multiply that interval's energy density by N/(R beta nu), the reciprocal of one quantum's energy.",
        why: "The reciprocal has inverse-energy dimensions. It changes energy density into number density at positive frequency, under the stated hypothesis; the endpoint at zero is handled as an integrable limit of the complete integrand.",
        foundation: "bridge-fractions-ratios",
      },
      "row1.left.denominator.expression.args.2": cube,
      "row1.left.denominator.expression.args.3": wienExponential,
      "row1.left.denominator.expression.args.3.argument": negativeExponent,
      "row1.left.denominator.expression.args.3.argument.argument": positiveExponent,
      "row1.right": {
        kind: "product",
        quantities: THERMAL,
        literalNumbers: ["3"],
        title: "Keep the factor three from the two different frequency weights",
        does: "Multiply R/N and T by three to obtain the model's mean energy per quantum.",
        why: "The factor three comes from the ratio of the two integrals, not from equipartition of three mechanical directions. It is different from the mean energy of a full Planck-distributed photon gas.",
        foundation: "integration",
      },
      "row1.right.args.1": thermalCoefficient,
    },
  },
};
