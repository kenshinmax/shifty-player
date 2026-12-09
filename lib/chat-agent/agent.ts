/**
 * LangChain registration agent. Tools are read-only wrappers over catalog.ts;
 * the proposal returned to the UI is captured from a successful
 * propose_selection result, never parsed from model text.
 */
import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatOllama } from "@langchain/ollama";
import { createAgent, tool } from "langchain";
import { z } from "zod";
import {
  getClinicAvailability,
  listAddons,
  listChildren,
  listOpenPrograms,
  proposeSelection,
  type AgentContext,
  type Proposal,
} from "@/lib/chat-agent/catalog";
import { getChatAgentConfig } from "@/lib/chat-agent/config";

export type ChatMessage = { role: "user" | "assistant"; content: string };

const MAX_TOKENS = 600;
/** Graph steps; each model call plus its tool run is two, so about 6 model calls. */
const RECURSION_LIMIT = 12;

const STEP_LIMIT_REPLY =
  "I put together a suggestion below. Please review it and confirm at checkout.";

const SYSTEM_PROMPT = `You are a friendly registration helper for a youth sports organization.
Help a parent choose a program, clinic weeks and optional team gear for their child.
- Start with list_children and list_open_programs, and always check get_clinic_availability before proposing.
- Only recommend what the tools return. Never invent programs, clinics, prices or ids.
- When you have a good fit, call propose_selection, then summarise it briefly in plain language.
- Suggest gear (list_addons) only if the parent shows interest or it clearly fits.
- You only recommend. The parent confirms and pays at checkout; you cannot register or charge anyone.
- Never ask for or repeat names, emails or phone numbers. Refer to children by grade and level only.
- Keep replies short.`;

export function createChatModel(): BaseChatModel {
  const config = getChatAgentConfig();
  if (config.provider === "ollama") {
    return new ChatOllama({
      model: config.model,
      baseUrl: config.ollamaBaseUrl,
      numPredict: MAX_TOKENS,
    });
  }
  return new ChatAnthropic({ model: config.model, maxTokens: MAX_TOKENS });
}

function replyText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) =>
        typeof block === "string"
          ? block
          : block && typeof block === "object" && "text" in block
            ? String((block as { text: unknown }).text)
            : "",
      )
      .join("");
  }
  return "";
}

/** Builds the agent graph; shared by the API route and the LangSmith Studio entry. */
export function buildRegistrationAgent(context: AgentContext, model?: BaseChatModel) {
  let proposal: Proposal | null = null;
  const asText = (value: unknown) => JSON.stringify(value);

  const tools = [
    tool(async () => asText(listChildren(context)), {
      name: "list_children",
      description: "List the parent's children as child_1, child_2... with grade and level.",
      schema: z.object({}),
    }),
    tool(async () => asText(listOpenPrograms(context)), {
      name: "list_open_programs",
      description: "List programs that are open for registration.",
      schema: z.object({}),
    }),
    tool(async ({ programId }) => asText(getClinicAvailability(context, programId)), {
      name: "get_clinic_availability",
      description: "List clinic weeks in a program that still have spots, with price and spots left.",
      schema: z.object({ programId: z.string() }),
    }),
    tool(async () => asText(listAddons()), {
      name: "list_addons",
      description: "List optional team gear (skuId, price, sizes).",
      schema: z.object({}),
    }),
    tool(
      async (args) => {
        const result = proposeSelection(context, args);
        if (!("proposal" in result)) return asText(result);
        proposal = result.proposal;
        // The real child id stays server-side; the model only sees the ref.
        return asText({ proposal: { ...result.proposal, childId: undefined } });
      },
      {
        name: "propose_selection",
        description:
          "Propose a program, clinic weeks and optional gear for one child. Returns an error if anything is invalid or full.",
        schema: z.object({
          childRef: z.string().describe("e.g. child_1"),
          programId: z.string(),
          clinicIds: z.array(z.string()),
          addons: z
            .array(
              z.object({
                skuId: z.string(),
                size: z.string(),
                quantity: z.number(),
              }),
            )
            .optional(),
        }),
      },
    ),
  ];

  const agent = createAgent({
    model: model ?? createChatModel(),
    tools,
    systemPrompt: SYSTEM_PROMPT,
  });
  return { agent, getProposal: () => proposal };
}

export async function runRegistrationAgent(input: {
  messages: ChatMessage[];
  context: AgentContext;
  model?: BaseChatModel;
}): Promise<{ reply: string; proposal: Proposal | null }> {
  const { agent, getProposal } = buildRegistrationAgent(input.context, input.model);
  try {
    // LangSmith tracing is switched on by LANGSMITH_* env vars; these labels
    // only make runs easy to find. Never put message contents in metadata.
    const { provider, model } = getChatAgentConfig();
    const result = await agent.invoke(
      { messages: input.messages },
      {
        recursionLimit: RECURSION_LIMIT,
        runName: "registration-agent",
        tags: ["registration-chat", provider],
        metadata: { provider, model },
      },
    );
    const last = result.messages[result.messages.length - 1];
    return { reply: replyText(last?.content).trim(), proposal: getProposal() };
  } catch (error) {
    const proposal = getProposal();
    // Step limit hit after a valid proposal: keep it rather than failing the turn.
    if (proposal && (error as { name?: string })?.name === "GraphRecursionError") {
      return { reply: STEP_LIMIT_REPLY, proposal };
    }
    throw error;
  }
}
