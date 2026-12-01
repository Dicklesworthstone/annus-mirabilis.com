import type { ObstacleKindId, ObstacleResponses } from "./passageActions.schema.ts";

type AuthoredAnswers = Readonly<
  Record<ObstacleKindId, Readonly<{ explanation: string; foundationId: string }>>
>;

/** One local lesson per answer, returning to the argument that supplied the question. */
function atPassage(
  argumentId: string,
  returnCaption: string,
  answers: AuthoredAnswers,
): ObstacleResponses {
  const answer = (kind: ObstacleKindId) => ({
    explanation: answers[kind].explanation,
    foundationLinks: [
      { foundationId: answers[kind].foundationId, callingAnchor: argumentId, returnCaption },
    ],
  });
  return Object.freeze({
    unfamiliarWordOrSymbol: answer("unfamiliarWordOrSymbol"),
    algebraicMove: answer("algebraicMove"),
    physicalReason: answer("physicalReason"),
    connectionToPicture: answer("connectionToPicture"),
    purposeOfCalculation: answer("purposeOfCalculation"),
    tooMuchAtOnce: answer("tooMuchAtOnce"),
  });
}

/**
 * Passage-specific help for the electrodynamics half of the June paper (sections 6 to 10).
 * Each answer unpacks the corresponding content/arguments/special-relativity record; the
 * records remain the source for the derivation, units and qualifications. These are authored
 * explanations, not calculated readouts or claims of an editorial review.
 */
export const RELATIVITY_ELECTRODYNAMICS_OBSTACLES: Readonly<Record<string, ObstacleResponses>> = {
  "arg-sr-field-derivatives": atPassage(
    "arg-sr-field-derivatives",
    "Return to transforming derivatives before naming the fields.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "The curly ∂ means a rate with other coordinates held fixed. A time derivative at fixed x in one frame is not a time derivative at fixed x′ in the other: both x′ and t′ change when t changes. A prime names the moving frame here; it is not an instruction to differentiate. The explanation uses modern γ for the factor the paper calls β.",
        foundationId: "partial-derivatives",
      },
      algebraicMove: {
        explanation:
          "Substitute the chain-rule expressions for both the time derivative and the x derivative into both wave equations. Collect the time derivatives of E_y − vB_z on one side and the space derivatives of B_z − vE_y/c² on the other. The second equation contains the same two combinations in reverse order. Multiplying both combinations by γ then gives the primed fields and restores the original pair of equation forms.",
        foundationId: "partial-derivatives",
      },
      physicalReason: {
        explanation:
          "Both observers describe the same field at the same events. The principle of relativity identifies the new combinations with fields measured by charges at rest in the moving frame. Merely rearranging the equations does not establish that identification or fix a common scale factor. Transforming there and back, together with spatial symmetry and the positive choice, fixes that remaining factor.",
        foundationId: "frames-events",
      },
      connectionToPicture: {
        explanation:
          "Read the transformed equation as two groups of terms, rather than six unrelated changes of symbols. One group comes from changing the time coordinate, the other from changing position. Follow the electric and magnetic terms into those groups. In the field-equations instrument the grouped equation is the same wave described with new coordinates, not a newly generated wave.",
        foundationId: "fields-waves",
      },
      purposeOfCalculation: {
        explanation:
          "Section 6 supplies the field rules needed before the paper can transform a wave's amplitude or energy. The calculation keeps the Maxwell equations in the same form, with the common field factor fixed separately. This explanation uses SI units: vB has electric-field units and vE/c² has magnetic-field units. Converting the paper's Gaussian equations requires changing units term by term, not just renaming letters.",
        foundationId: "unit-system-1905",
      },
      tooMuchAtOnce: {
        explanation:
          "Start with one wave travelling along +x, for which E_y = cB_z in SI units. Choose the passage's observer speed 0.6c, so γ = 1.25. The transformed electric component is 1.25 × E_y × (1 − 0.6) = 0.5E_y. This one substitution shows why a magnetic term enters an electric component. Return to the derivative grouping to see why that combination has to occur.",
        foundationId: "electromagnetism-charges",
      },
    },
  ),
  "arg-sr-field-components": atPassage(
    "arg-sr-field-components",
    "Return to what the moving observer calls electric and magnetic.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "E_y and B_z are components, the parts of the electric and magnetic fields along named axes. Primes mark measurements in the frame moving along +x. The x components stay unchanged; components across x mix. These formulas use SI units. The paper instead writes X, Y, Z and L, M, N in Gaussian units, with β for the factor called γ here.",
        foundationId: "unit-system-1905",
      },
      algebraicMove: {
        explanation:
          "Take a field with E = 0 and only B_z nonzero. Then E′_y = −γvB_z and B′_z = γB_z. To undo the change, use −v with these transformed fields: E″_y = γ(E′_y + vB′_z). Substitution gives γ(−γvB_z + vγB_z) = 0. Both terms are needed for the original absence of an electric field to return.",
        foundationId: "electromagnetism-charges",
      },
      physicalReason: {
        explanation:
          "A positive charge moving with the new observer is at rest in that observer's frame. Its force there is electric; in the original purely magnetic field it is magnetic. The transverse force in the charge's momentary rest frame is γ times the original transverse force, so equal numerical forces are not the consistency test. Transform the charge's velocity as well as the fields and compare the same event.",
        foundationId: "frames-events",
      },
      connectionToPicture: {
        explanation:
          "Keep the magnetic arrow along +z and move the observer along +x. The new electric arrow points along −y, the direction of the magnetic push on a positive charge moving along +x in the original frame. The arrows describe one field and one charge event. They do not show a new source being created when the observer changes.",
        foundationId: "electromagnetism-charges",
      },
      purposeOfCalculation: {
        explanation:
          "The field rules make the magnet-and-conductor comparison quantitative. They are exact within the stated model. The shorter electromotive-force account that neglects second and higher powers of v/c is only a low-speed approximation; at finite speed γ remains. Neither account permits treating field components, force components and electromotive force as if they all transformed by one rule.",
        foundationId: "electromagnetism-charges",
      },
      tooMuchAtOnce: {
        explanation:
          "Use the passage's units with c = 1, set B_z = 1 and E = 0, and choose v = 0.6. With γ = 1.25, E′_y = −0.75 and B′_z = 1.25. Going back gives 1.25 × (−0.75 + 0.6 × 1.25) = 0 for the electric field and 1.25 × (1.25 − 0.6 × 0.75) = 1 for the magnetic field. The original state returns.",
        foundationId: "electromagnetism-charges",
      },
    },
  ),
  "arg-sr-doppler-aberration": atPassage(
    "arg-sr-doppler-aberration",
    "Return to the frequency and direction of the same light wave.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "ν counts wave cycles per second, while φ is the angle between the light's travel direction and the observer's motion, measured in the original frame. The primed quantities belong to the moving frame. Here q means the frequency ratio ν′/ν, not electric charge. An angle of 90 degrees must name its frame: perpendicular in one frame need not mean perpendicular in the other.",
        foundationId: "fields-waves",
      },
      algebraicMove: {
        explanation:
          "Write the original wave phase using the inverse coordinate map. Collect the coefficient of t′ to find the new frequency. Collect the coefficient of x′, then divide by that new frequency to find the new direction cosine. That division is why cos φ′ has the denominator 1 − (v/c) cos φ. Changing only the numerator would mix the old frequency with the new direction.",
        foundationId: "partial-derivatives",
      },
      physicalReason: {
        explanation:
          "The same event lies on the same wave crest for both observers. Rewriting the phase therefore changes its time and space coefficients together. This gives Doppler shift and aberration from one coordinate substitution. A sound-wave analogy has a limit: sound propagation refers to air or another medium; this light calculation introduces no such medium.",
        foundationId: "frames-events",
      },
      connectionToPicture: {
        explanation:
          "Choose light perpendicular to the observer's motion in the original frame and v = 0.6c. The frequency ratio is 1.25, but the new direction cosine along x′ is −0.6, so the ray makes about 127 degrees with +x′. Keep the frame label beside the angle when comparing the ray directions. Keeping a right angle in both pictures would compare different rays.",
        foundationId: "fields-waves",
      },
      purposeOfCalculation: {
        explanation:
          "The calculation says what two inertial observers assign to one plane wave. Its frequency and amplitude changes supply the next section's finite-light-complex calculation. It does not assume light quanta, and computing the shift is not an observation that tests the model. The formulas describe observers with speeds below c; their limiting behavior at c supplies no frame travelling with light.",
        foundationId: "frames-events",
      },
      tooMuchAtOnce: {
        explanation:
          "Keep v = 0.6c, so γ = 1.25. For light travelling along the observer's motion, cos φ = 1 and q = 1.25 × 0.4 = 0.5. For light meeting the observer head on, cos φ = −1 and q = 1.25 × 1.6 = 2. The two cases isolate the sign before introducing an oblique ray and its changed direction.",
        foundationId: "fields-waves",
      },
    },
  ),
  "arg-sr-light-complex": atPassage(
    "arg-sr-light-complex",
    "Return to the density, volume and energy of one light complex.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "Energy density u is energy per unit volume. Total energy E belongs to the whole bounded light complex, so its calculation needs both density and volume. The factor q is the frequency ratio from section 7. The explanation writes V_packet for volume to distinguish it from the paper's V, which is the speed of light; the paper calls the two volumes S and S′.",
        foundationId: "quantities-units",
      },
      algebraicMove: {
        explanation:
          "At one instant of the moving frame, the boundary becomes an ellipsoid. The change from its coordinates to sphere coordinates is triangular, with diagonal factors q, 1 and 1, so it multiplies volume by q. The ellipsoid therefore has 1/q times the original volume. Multiplying this by the energy-density factor q² gives q² × 1/q = q for the total energy.",
        foundationId: "integration",
      },
      physicalReason: {
        explanation:
          "The boundary follows the light and encloses the same light complex. Each observer measures its volume at one instant of that observer's own time. It is not a material body at rest in the original frame, so the usual material-volume contraction cannot be substituted. Light has no rest frame, and the construction does not introduce one.",
        foundationId: "frames-events",
      },
      connectionToPicture: {
        explanation:
          "Compare the same packet's occupied volume as well as the brightness that stands for its density. At 0.6c for light along the motion, density falls to one quarter and volume doubles, giving half the energy. Shrinking the packet by the material factor 0.8 would instead give 0.2. A ray perpendicular in the original frame cannot expose this mistake: its correct volume factor happens to be 0.8 too.",
        foundationId: "integration",
      },
      purposeOfCalculation: {
        explanation:
          "This is the light-energy transformation used by the September mass-energy argument. It follows from the electromagnetic wave and its moving boundary, without light quanta or an assumed rest-energy formula E = mc². Density alone would supply the wrong energy to that later argument. The quantity carried forward is the total energy of the same bounded complex.",
        foundationId: "work-energy",
      },
      tooMuchAtOnce: {
        explanation:
          "Use the passage's q = 0.5 case. Write three factors separately: density 0.25, volume 2, total energy 0.25 × 2 = 0.5. Doubling the occupied volume does not double the energy because the density changed too. Once those two changes are kept together, the total-energy factor matches the frequency factor.",
        foundationId: "bridge-fractions-ratios",
      },
    },
  ),
  "arg-sr-moving-mirror": atPassage(
    "arg-sr-moving-mirror",
    "Return to whether the incident light catches the moving mirror.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "The mirror's normal is the direction perpendicular to its surface, here +x. The incident ray has normal speed c cos φ in the laboratory, and the mirror recedes with speed v along that same axis. Their difference is the closing speed relevant to interception. The reflected-frequency ratio and the intercepted-energy rate are different quantities, each with its own denominator.",
        foundationId: "vectors-components",
      },
      algebraicMove: {
        explanation:
          "First transform the incident wave to the mirror's rest frame. Reflection there reverses the normal direction cosine and leaves the frequency unchanged. Transform this reflected wave back using −v. Both coordinate changes contribute to the laboratory frequency ratio. Using a stationary-mirror reflection rule directly in the laboratory would omit those changes.",
        foundationId: "frames-events",
      },
      physicalReason: {
        explanation:
          "The incident ray must catch the surface before reflection is possible: c cos φ must be greater than v. Equality gives no crossing of the surface, and a smaller normal ray speed cannot reach a receding mirror. A finite algebraic value outside that condition does not describe a reflected ray. At oblique incidence an actual reflected ray can still move along +x in the laboratory while falling behind the faster mirror.",
        foundationId: "frames-events",
      },
      connectionToPicture: {
        explanation:
          "Compare the ray's motion along the mirror normal with the mirror's own motion, not just the total light speed c. Light travelling parallel to the mirror has zero normal speed and cannot catch a mirror receding along +x. For an admitted reflection, inspect the directions in the mirror's rest frame, where the normal component reverses, before returning to the laboratory picture.",
        foundationId: "vectors-components",
      },
      purposeOfCalculation: {
        explanation:
          "The energy balance must count light crossing a moving surface at c cos φ − v, not the power arriving at a fixed surface. The difference between incoming and outgoing energy rates is the work done on the prescribed mirror motion. The ideal model omits recoil, absorption and thickness; its result does not calculate how a freely accelerating material mirror responds.",
        foundationId: "momentum-energy-light",
      },
      tooMuchAtOnce: {
        explanation:
          "At normal incidence and v = 0.6c, keep the passage's three results apart. The reflected frequency ratio is 0.16/0.64 = 0.25. The intercepted incident-energy rate is 0.4 of a fixed mirror's rate. For incident energy density u the pressure is 2u × 0.16/0.64 = 0.5u. A frequency ratio cannot replace the moving-surface energy rate in the balance.",
        foundationId: "momentum-energy-light",
      },
    },
  ),
  "arg-sr-charge-current": atPassage(
    "arg-sr-charge-current",
    "Return to charge density and current measured in a new frame.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "ρ is charge per unit volume, while J_x is current per unit area along x. Neither is the total charge of a body. Here ρ is the SI charge density; in the printed section Einstein uses ρ for a divergence equal to 4π times the charge density in his units. Primes mark the moving frame, and c² keeps vJ_x/c² in charge-density units.",
        foundationId: "unit-system-1905",
      },
      algebraicMove: {
        explanation:
          "For one moving kind of charge, substitute J_x = ρu_x into the density transformation to get ρ′ = γ(ρ − vJ_x/c²). Multiplying that density by the transformed charge velocity gives J′_x = γ(J_x − vρ). For several kinds of charge, transform each density and current and add them. The pair is linear, so it remains usable even when the net density is zero.",
        foundationId: "flux-continuity",
      },
      physicalReason: {
        explanation:
          "A neutral current has cancelling positive and negative densities but different carrier velocities. Their densities acquire different factors when the frame changes, so the cancellation need not persist. There is no single carrier velocity J_x/ρ for the whole neutral wire: that expression divides by zero. A current with zero net charge density is physically allowed and must not be rejected as a superluminal charge fluid.",
        foundationId: "electromagnetism-charges",
      },
      connectionToPicture: {
        explanation:
          "Keep separate entries for the positive carriers and the negative carriers. Add their charge densities to obtain neutrality and add their signed currents to obtain the current. After changing frames, add the transformed entries again. If the original net density is zero and both v and J_x are positive, the new net density is negative, since ρ′ = −γvJ_x/c².",
        foundationId: "flux-continuity",
      },
      purposeOfCalculation: {
        explanation:
          "Changing charge density between frames does not create charge. The continuity equation relates local density changes to current crossing a boundary. To compare conserved total charge, use the same isolated body, summed at one instant in each frame. A fixed spatial box is a different comparison because charges may enter or leave it. The later four-current description can check the result without becoming a premise of the 1905 derivation.",
        foundationId: "flux-continuity",
      },
      tooMuchAtOnce: {
        explanation:
          "Use the passage's SI example: 1 ampere through 1 square millimetre gives J_x = 10⁶ amperes per square metre. If the wire is neutral in the laboratory and an observer moves along the current at 1 metre per second, γ is effectively 1 at this precision. Then ρ′ is about −1.1 × 10⁻¹¹ coulombs per cubic metre. This small changed density is not the wire's total charge and is not a charge-carrier speed.",
        foundationId: "quantities-units",
      },
    },
  ),
  "arg-sr-electron-conventions": atPassage(
    "arg-sr-electron-conventions",
    "Return to the frames used for force and acceleration in section 10.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "The paper's longitudinal and transverse masses are force-to-acceleration ratios under specified conventions. The electron has one mass m, written μ in the paper. F_y is the transverse laboratory force, F′_y the force in the electron's momentary rest frame, and a_y the laboratory acceleration. A ratio with a primed numerator and an unprimed denominator deliberately combines two frames.",
        foundationId: "frames-events",
      },
      algebraicMove: {
        explanation:
          "For the electron moving along x, the momentary-rest transverse force obeys F′_y = γF_y. Divide both sides by the same laboratory acceleration a_y. If F_y/a_y = mγ, then F′_y/a_y = γ × mγ = mγ². The extra factor comes from which force is in the numerator, not from changing the electron or recomputing its acceleration.",
        foundationId: "bridge-fractions-ratios",
      },
      physicalReason: {
        explanation:
          "The motion law starts with ordinary slow-motion mechanics in the frame where the electron is instantaneously at rest, then transforms the acceleration and fields. For an accelerating electron that rest frame changes from instant to instant. The model treats a point particle and neglects effects of its own radiation and field; it does not give one rest frame for the whole accelerated path.",
        foundationId: "frames-events",
      },
      connectionToPicture: {
        explanation:
          "Read each displayed coefficient with two labels: the force's frame and the acceleration's frame. Along the motion the laboratory ratio is mγ³. Across it, the rest-frame force divided by laboratory acceleration gives mγ², while using laboratory force gives mγ. Changing which force is compared changes the reported coefficient while keeping the same physical case.",
        foundationId: "vectors-components",
      },
      purposeOfCalculation: {
        explanation:
          "Einstein warns that different force and acceleration definitions give different masses of this kind. Keeping those conventions visible allows the printed transverse result mγ² to be compared with the all-laboratory mγ result. The latter is not a correction to a failed calculation. The ratios describe directional response under stated conventions; they do not assign several intrinsic masses to one electron.",
        foundationId: "work-energy",
      },
      tooMuchAtOnce: {
        explanation:
          "At the passage's speed 0.6c, γ = 1.25. The longitudinal ratio is 1.953125m, the transverse ratio with rest-frame force is 1.5625m, and the transverse all-laboratory ratio is 1.25m. Divide the two transverse coefficients: 1.5625/1.25 = 1.25, exactly the change of force frame. Keep their common laboratory acceleration fixed during this comparison.",
        foundationId: "bridge-fractions-ratios",
      },
    },
  ),
  "arg-sr-electron-work": atPassage(
    "arg-sr-electron-work",
    "Return to the work needed to accelerate and deflect an electron.",
    {
      unfamiliarWordOrSymbol: {
        explanation:
          "K is kinetic energy gained from rest, not an assigned absolute energy of the electron at rest. In the integral, u is the speed at an intermediate stage and v is the final speed; γ(u) changes as the speed increases. The charge magnitude |q| and accelerating voltage magnitude U describe energy supplied by the field, with |q|U = K when losses are absent.",
        foundationId: "work-energy",
      },
      algebraicMove: {
        explanation:
          "Along the path, acceleration times a small distance equals u du. Thus the longitudinal force mγ(u)³ times acceleration gives the work element mγ(u)³u du. Since dγ/du = γ³u/c², its integral from rest to v is mc²[γ(v) − γ(0)]. The lower endpoint is γ(0) = 1, so the result is mc²(γ − 1), with zero kinetic energy at rest.",
        foundationId: "integration",
      },
      physicalReason: {
        explanation:
          "The voltage relation assumes the electron starts at rest and the field's work becomes its energy of motion. Radiation losses and interactions with matter are excluded. Magnetic force bends the path without changing speed in this model. Electric force can change the speed as the path turns, so an electric bending radius generally describes one instant rather than a whole circle.",
        foundationId: "electromagnetism-charges",
      },
      connectionToPicture: {
        explanation:
          "Keep the electric and magnetic deflections separate. In the transverse magnetic case, fixed speed and field give a circle of radius γmv/(|q|B). In the electric case the transverse radius is γmv²/(|q|E_y) at that instant, but it changes as the electric field does work. A curved path alone does not establish that the speed or radius stays constant.",
        foundationId: "vectors-components",
      },
      purposeOfCalculation: {
        explanation:
          "The work integral connects a motion law to quantities an experiment can compare: accelerating voltage, speed and magnetic curvature. These are model predictions, not measurements produced by the animation. The kinetic-energy expression for an electron of fixed m does not by itself establish the September result that a body's mass changes with its energy content; that later argument needs the light-energy transformation and its own premises.",
        foundationId: "work-energy",
      },
      tooMuchAtOnce: {
        explanation:
          "At 0.6c, γ = 1.25 and the exact kinetic energy is 0.25mc². The slow-speed expression gives 0.5 × 0.6²mc² = 0.18mc², so it underestimates this case. Both formulas give zero at rest, but agreement there alone cannot justify the approximation at high speed. The work integral explains where the growing difference comes from.",
        foundationId: "integration",
      },
    },
  ),
};
