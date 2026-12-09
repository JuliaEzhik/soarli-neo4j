import type { ConversationFocus } from "@soarli/core";
import type { LocalStore } from "../localStore.ts";
import type { ActiveInterviewEntity, AssistantMessage } from "./types.ts";

export interface AssistantConversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: AssistantMessage[];
  lastUserText: string;
  /** Persisted per-chat so follow-ups survive remounts / reloads. */
  activeInterview?: ActiveInterviewEntity | null;
  lastFocusedCompany?: string | null;
  /** Phase 3 NL follow-up focus (on-device only). */
  conversationFocus?: ConversationFocus | null;
}

const KEY = "assistant:conversations:v1";
/** Keep chats short like typical assistants — avoids huge local context growth. */
export const MAX_MESSAGES_PER_CHAT = 40;
export const MAX_CONVERSATIONS = 30;

function trimMessages(messages: AssistantMessage[]): AssistantMessage[] {
  if (messages.length <= MAX_MESSAGES_PER_CHAT) return messages;
  const kept = messages.slice(-MAX_MESSAGES_PER_CHAT);
  return [
    {
      id: "trimmed",
      role: "system",
      at: kept[0]?.at ?? Date.now(),
      status: "done",
      text: "Earlier messages in this chat were trimmed to keep context short.",
    },
    ...kept.filter((m) => m.role !== "system"),
  ];
}

export async function loadConversations(local: LocalStore): Promise<AssistantConversation[]> {
  const rows = (await local.get<AssistantConversation[]>(KEY)) ?? [];
  return rows
    .map((r) => ({
      ...r,
      messages: trimMessages(Array.isArray(r.messages) ? r.messages : []),
      lastUserText: r.lastUserText ?? "",
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveConversations(local: LocalStore, rows: AssistantConversation[]): Promise<void> {
  await local.set(
    KEY,
    rows.slice(0, MAX_CONVERSATIONS).map((r) => ({ ...r, messages: trimMessages(r.messages) })),
  );
}
