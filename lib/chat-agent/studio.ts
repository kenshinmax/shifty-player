/**
 * LangSmith Studio entry (dev only): `npx @langchain/langgraph-cli dev`.
 * Builds the real registration agent against a made-up parent view, so no real
 * player data is ever sent to LangSmith. Not imported by the app.
 */
import { buildRegistrationAgent } from "@/lib/chat-agent/agent";
import type { AgentContext } from "@/lib/chat-agent/catalog";

const clinic = (id: string, week: number, capacity = 10) => ({
  id,
  programId: "prog-1",
  year: 2027,
  month: 7,
  week,
  status: "trending" as const,
  available: true,
  capacity,
  priceUsd: 300,
});

const fixture: AgentContext = {
  state: {
    programs: [
      {
        id: "prog-1",
        name: "Summer Camp 2027",
        description: "Six weeks of skills training",
        year: 2027,
        status: "trending",
        open: true,
        startMonth: 7,
        endMonth: 8,
        location: "Main Gym",
      },
    ],
    sessions: [clinic("clinic-1", 1), clinic("clinic-2", 2), clinic("clinic-full", 3, 2)],
    players: [],
    seatCounts: { "clinic-full": 2 },
  },
  children: [
    { ref: "child_1", childId: "studio-kid-1", grade: "4", level: "beginner", enrolledClinicIds: [] },
    { ref: "child_2", childId: "studio-kid-2", grade: "7", level: "intermediate", enrolledClinicIds: [] },
  ],
};

export const agent = buildRegistrationAgent(fixture).agent;
