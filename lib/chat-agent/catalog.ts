/**
 * Read-only registration data for the chat agent, with no LangChain code.
 * The model only ever sees child refs (child_1, ...), grade and level, never
 * names, emails or real ids. Real ids stay server-side in AgentContext.
 */
import {
  MERCHANDISE_CATALOG,
  MERCHANDISE_SIZES,
  computeSwagCents,
  parseCart,
  type CartLine,
} from "@/lib/merchandise";
import {
  formatClinicLabel,
  formatProgramTimeframe,
  getAvailableClinicsForProgram,
  getClinicPriceUsd,
  getRemainingClinicSpots,
} from "@/lib/programs";
import type { AppState, Child, Level } from "@/lib/types";

export type AgentChild = {
  ref: string;
  childId: string;
  grade: string;
  level: Level;
  enrolledClinicIds: string[];
};

export type AgentContext = { state: AppState; children: AgentChild[] };

export type Proposal = {
  childId: string;
  childRef: string;
  programId: string;
  programName: string;
  clinics: { clinicId: string; label: string; priceUsd: number }[];
  addons: CartLine[];
  totalUsd: number;
};

/** `state` is the parent-viewer state, so its players are the parent's own. */
export function buildAgentContext(state: AppState, children: Child[]): AgentContext {
  return {
    state,
    children: children.map((child, index) => ({
      ref: `child_${index + 1}`,
      childId: child.id,
      grade: child.grade,
      level: child.level,
      enrolledClinicIds:
        state.players.find((player) => player.id === child.id)?.sessionIds ?? [],
    })),
  };
}

export function listChildren(ctx: AgentContext) {
  return ctx.children.map(({ ref, grade, level }) => ({ ref, grade, level }));
}

export function listOpenPrograms(ctx: AgentContext) {
  return ctx.state.programs
    .filter((program) => program.open)
    .map((program) => ({
      programId: program.id,
      name: program.name,
      description: program.description,
      dates: formatProgramTimeframe(program),
      location: program.location,
    }));
}

export function getClinicAvailability(ctx: AgentContext, programId: string) {
  const program = ctx.state.programs.find((entry) => entry.id === programId);
  if (!program || !program.open) return { error: "That program is not open." };
  return getAvailableClinicsForProgram(ctx.state, programId).map((clinic) => ({
    clinicId: clinic.id,
    label: formatClinicLabel(clinic),
    week: clinic.week,
    priceUsd: getClinicPriceUsd(clinic),
    spotsLeft: getRemainingClinicSpots(ctx.state, clinic),
  }));
}

export function listAddons() {
  return MERCHANDISE_CATALOG.map((item) => ({
    skuId: item.id,
    name: item.name,
    priceUsd: item.priceUsd,
    sizes: [...MERCHANDISE_SIZES] as string[],
  }));
}

export function proposeSelection(
  ctx: AgentContext,
  input: { childRef: string; programId: string; clinicIds: string[]; addons?: unknown },
): { proposal: Proposal } | { error: string } {
  const child = ctx.children.find((entry) => entry.ref === input.childRef);
  if (!child) return { error: `Unknown child "${input.childRef}". Call list_children.` };

  const program = ctx.state.programs.find((entry) => entry.id === input.programId);
  if (!program || !program.open) return { error: "That program is not open." };

  const clinicIds = [...new Set(input.clinicIds)];
  if (clinicIds.length === 0) return { error: "Choose at least one clinic." };

  const available = getAvailableClinicsForProgram(ctx.state, program.id);
  const clinics = [];
  for (const clinicId of clinicIds) {
    const clinic = available.find((entry) => entry.id === clinicId);
    if (!clinic) {
      return { error: `Clinic "${clinicId}" is not available in this program (full, closed or unknown).` };
    }
    if (child.enrolledClinicIds.includes(clinicId)) {
      return { error: `That child is already enrolled in ${formatClinicLabel(clinic)}.` };
    }
    clinics.push({
      clinicId: clinic.id,
      label: formatClinicLabel(clinic),
      priceUsd: getClinicPriceUsd(clinic),
    });
  }

  const addons = parseCart(input.addons);
  if ("error" in addons) return { error: addons.error };

  const tuitionUsd = clinics.reduce((sum, clinic) => sum + clinic.priceUsd, 0);
  return {
    proposal: {
      childId: child.childId,
      childRef: child.ref,
      programId: program.id,
      programName: program.name,
      clinics,
      addons,
      totalUsd: tuitionUsd + computeSwagCents(addons) / 100,
    },
  };
}
