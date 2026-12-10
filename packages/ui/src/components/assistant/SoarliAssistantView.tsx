/// <reference path="./exode-mascot.d.ts" />
import type { Application, Job } from "@soarli/core";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FeedDoc } from "../../services/data.ts";
import { loadAudit } from "../../services/assistant/audit.ts";
import { loadConversations, MAX_MESSAGES_PER_CHAT, saveConversations, type AssistantConversation } from "../../services/assistant/history.ts";
import { ASSISTANT_TURN_TIMEOUT_MS, type AssistantRuntimeState } from "../../services/assistant/orchestrator.ts";
import { formatCloudAiError } from "../../services/assistant/cloudErrors.ts";
import type { AssistantMessage } from "../../services/assistant/types.ts";
import { useAgents } from "../../state/AgentsProvider.tsx";
import { useSoarli } from "../../state/SoarliProvider.tsx";
import { AgentTracePanel } from "../agents/AgentTracePanel.tsx";
import { BrandMark } from "../BrandMark.tsx";
import { AssistantComposer } from "./AssistantComposer.tsx";
import { AssistantMessageList } from "./AssistantMessageList.tsx";

const STARTERS: Array<{ label: string; hint: string; prompt: string }> = [
  {
    label: "Status overview",
    hint: "See every stage at a glance",
    prompt: "In which statuses have I applications?",
  },
  {
    label: "Improve from rejections",
    hint: "Compare fit, timing, and skills",
    prompt: "What should I improve based on my rejections?",
  },
  {
    label: "Next interview",
    hint: "What’s coming up soon",
    prompt: "When is my next interview?",
  },
  {
    label: "Any offers?",
    hint: "Check offer status",
    prompt: "Any offers?",
  },
  {
    label: "This week’s interviews",
    hint: "List what’s scheduled",
    prompt: "Which interviews do I have next week?",
  },
  {
    label: "Log an application",
    hint: "Add a new tracker entry",
    prompt: "I just applied for a Product Manager position at Siemens.",
  },
  {
    label: "Paste a recruiting email",
    hint: "I’ll sort status or interview",
    prompt: "I received a rejection from Microsoft.",
  },
];

const SUGGESTIONS_HIDDEN_KEY = "soarli:assistant:suggestionsHidden";

function loadSuggestionsHidden(): boolean {
  try {
    return localStorage.getItem(SUGGESTIONS_HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function hello(): AssistantMessage {
  return {
    id: "hello",
    role: "assistant",
    at: Date.now(),
    status: "done",
    text: "Hi, I’m Soarli. I can manage your applications, statuses, interviews, and recruiting messages using your real tracker data.",
  };
}

function conversationTitle(messages: AssistantMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  if (!firstUser) return "New chat";
  const text = firstUser.text.trim();
  return text.length > 44 ? `${text.slice(0, 44)}…` : text;
}

function makeConversation(seed = hello()): AssistantConversation {
  return {
    id: Math.random().toString(36).slice(2, 10),
    title: "New chat",
    updatedAt: Date.now(),
    messages: [seed],
    lastUserText: "",
  };
}

/** AI-helper ask prepared before Soarli mounts — survives Strict Mode remounts. */
export type SoarliAsk = { id: string; text: string };

type SeededAskState = {
  ask: SoarliAsk;
  conversation: AssistantConversation;
  /** Orchestrator already started for this ask id (avoid double-send). */
  submitStarted: boolean;
};

let seededAskState: SeededAskState | null = null;

/** Call from AppShell when an AI helper is pressed — builds a chat with the prompt already visible. */
export function queueSoarliAsk(text: string): SoarliAsk {
  const trimmed = text.trim();
  const ask: SoarliAsk = { id: Math.random().toString(36).slice(2, 10), text: trimmed };
  const greeting = hello();
  const userMsg: AssistantMessage = {
    id: ask.id,
    role: "user",
    text: trimmed,
    at: Date.now(),
    status: "done",
  };
  const pending: AssistantMessage = {
    id: "pending",
    role: "assistant",
    text: "Thinking…",
    at: Date.now(),
    status: "pending",
  };
  const conversation: AssistantConversation = {
    id: Math.random().toString(36).slice(2, 10),
    title: conversationTitle([greeting, userMsg]),
    updatedAt: Date.now(),
    lastUserText: trimmed,
    messages: [greeting, userMsg, pending],
  };
  seededAskState = { ask, conversation, submitStarted: false };
  return ask;
}

function peekSeededAsk(): SeededAskState | null {
  return seededAskState;
}

function markSeededAskSubmitStarted(id: string) {
  if (seededAskState?.ask.id === id) seededAskState = { ...seededAskState, submitStarted: true };
}

function mirrorSeededConversation(conversationId: string, next: AssistantConversation) {
  if (seededAskState?.conversation.id === conversationId) {
    seededAskState = { ...seededAskState, conversation: next };
  }
}

function clearSeededAsk(id: string) {
  if (seededAskState?.ask.id === id) seededAskState = null;
}

function initialConversations(): AssistantConversation[] {
  const seeded = peekSeededAsk()?.conversation;
  return seeded ? [seeded] : [makeConversation()];
}

export function SoarliAssistantView({
  applications,
  feeds,
  jobs,
  pendingAsk,
  onPendingAskConsumed,
}: {
  applications: Application[];
  feeds: FeedDoc[];
  jobs: Job[];
  pendingAsk?: { id: string; text: string } | null;
  onPendingAskConsumed?: () => void;
}) {
  const ctx = useSoarli();
  const agents = useAgents();
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [suggestionsHidden, setSuggestionsHidden] = useState(loadSuggestionsHidden);
  const [conversations, setConversations] = useState<AssistantConversation[]>(initialConversations);
  const [activeId, setActiveId] = useState<string>(() => conversations[0]?.id ?? peekSeededAsk()?.conversation.id ?? "");
  const seedingConvoIdRef = useRef<string | null>(peekSeededAsk()?.conversation.id ?? null);
  const [runtime, setRuntime] = useState<AssistantRuntimeState>({
    pendingConfirmation: null,
    actionAudit: [],
    pendingTemporaryClarification: null,
    pendingIncompleteCreate: null,
    pendingRejection: null,
    pendingApplyConfirm: null,
    pendingInterview: null,
    lastFocusedCompany: null,
    lastInterviewList: null,
    lastInterviewFocusIndex: null,
    activeInterview: null,
    conversationFocus: null,
  });
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  const active = conversations.find((c) => c.id === activeId) ?? conversations[0];

  function setSuggestionsVisible(visible: boolean) {
    setSuggestionsHidden(!visible);
    try {
      localStorage.setItem(SUGGESTIONS_HIDDEN_KEY, visible ? "0" : "1");
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    loadAudit(ctx.services.local).then((rows) => setRuntime((r) => ({ ...r, actionAudit: rows })));
    loadConversations(ctx.services.local).then((rows) => {
      if (!rows.length) return;
      setConversations((cur) => {
        const seededId = seedingConvoIdRef.current ?? peekSeededAsk()?.conversation.id ?? null;
        const seeded =
          (seededId ? cur.find((c) => c.id === seededId) : null) ??
          (seededId && peekSeededAsk()?.conversation.id === seededId ? peekSeededAsk()!.conversation : null);
        if (seeded) return [seeded, ...rows.filter((r) => r.id !== seeded.id)];
        return rows;
      });
      if (!seedingConvoIdRef.current && !peekSeededAsk()) {
        setActiveId(rows[0].id);
        const first = rows[0];
        if (first?.activeInterview || first?.lastFocusedCompany || first?.conversationFocus) {
          setRuntime((r) => ({
            ...r,
            conversationFocus: first.conversationFocus ?? null,
            activeInterview: first.activeInterview ?? null,
            lastFocusedCompany: first.lastFocusedCompany ?? null,
          }));
        }
      }
    });
  }, [ctx.services.local]);

  useEffect(() => {
    void saveConversations(ctx.services.local, conversations);
  }, [ctx.services.local, conversations]);

  useEffect(() => {
    if (!focusMode && !historyOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (historyOpen) {
        setHistoryOpen(false);
        return;
      }
      if (focusMode) setFocusMode(false);
    };
    if (focusMode) document.body.classList.add("jw-assistant-focus-open");
    if (historyOpen) document.body.classList.add("jw-assistant-history-open");
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.classList.remove("jw-assistant-focus-open");
      document.body.classList.remove("jw-assistant-history-open");
      window.removeEventListener("keydown", onKey);
    };
  }, [focusMode, historyOpen]);

  const suggestions = useMemo(() => STARTERS, []);

  function updateConversation(conversationId: string, mutator: (prev: AssistantConversation) => AssistantConversation) {
    setConversations((rows) => {
      const nextRows = rows
        .map((r) => {
          if (r.id !== conversationId) return r;
          const next = mutator(r);
          const trimmed = {
            ...next,
            messages: next.messages.length > MAX_MESSAGES_PER_CHAT ? next.messages.slice(-MAX_MESSAGES_PER_CHAT) : next.messages,
          };
          mirrorSeededConversation(conversationId, trimmed);
          return trimmed;
        })
        .sort((a, b) => b.updatedAt - a.updatedAt);
      return nextRows;
    });
  }

  function updateActive(mutator: (prev: AssistantConversation) => AssistantConversation) {
    updateConversation(activeId, mutator);
  }

  function resetPendingRuntime(preserveFrom?: AssistantConversation | null) {
    setRuntime((r) => {
      const next = {
        ...r,
        pendingConfirmation: null,
        pendingTemporaryClarification: null,
        pendingIncompleteCreate: null,
        pendingRejection: null,
        pendingApplyConfirm: null,
        pendingInterview: null,
        lastInterviewList: null,
        lastInterviewFocusIndex: null,
        // Keep per-chat focus so follow-ups like “change the date …” still work after chat switch/reload.
        lastFocusedCompany: preserveFrom?.lastFocusedCompany ?? null,
        activeInterview: preserveFrom?.activeInterview ?? null,
        conversationFocus: preserveFrom?.conversationFocus ?? null,
      };
      // Keep the ref in sync before any immediate submit (seeded AI helpers / starters).
      runtimeRef.current = next;
      return next;
    });
  }

  function startNewChat() {
    const convo = makeConversation();
    setConversations((rows) => [convo, ...rows]);
    setActiveId(convo.id);
    resetPendingRuntime(null);
    setHistoryOpen(false);
    setSuggestionsVisible(true);
  }

  // AI helpers: ensure seeded chat is active, then run the orchestrator (prompt already in the thread).
  const localSeedKickRef = useRef<string | null>(null);
  useEffect(() => {
    const seeded = peekSeededAsk();
    const ask = seeded?.ask ?? pendingAsk;
    if (!ask?.id || !ask.text) return;

    const convo = seeded?.conversation;
    if (convo) {
      seedingConvoIdRef.current = convo.id;
      setConversations((rows) => {
        if (rows.some((r) => r.id === convo.id)) {
          return rows.map((r) => (r.id === convo.id ? convo : r));
        }
        return [convo, ...rows];
      });
      setActiveId(convo.id);
      resetPendingRuntime(null);
      setHistoryOpen(false);
      setSuggestionsVisible(false);
    }

    onPendingAskConsumed?.();

    if (!convo) return;
    // Same mount: Strict Mode may re-run this effect — only kick once per ask here.
    if (localSeedKickRef.current === ask.id) return;
    localSeedKickRef.current = ask.id;

    const needsReply = convo.messages.some((m) => m.id === "pending" || m.status === "pending");
    if (seeded?.submitStarted && !needsReply) {
      clearSeededAsk(ask.id);
      if (seedingConvoIdRef.current === convo.id) seedingConvoIdRef.current = null;
      return;
    }

    markSeededAskSubmitStarted(ask.id);
    // User message is already in the chat — only run the reply turn.
    const prior = convo.messages.filter((m) => m.id !== "pending");
    void submit(ask.text, {
      conversationId: convo.id,
      baseMessages: prior,
      userMessageAlreadyPresent: true,
    }).finally(() => {
      clearSeededAsk(ask.id);
      if (seedingConvoIdRef.current === convo.id) seedingConvoIdRef.current = null;
    });
  }, [pendingAsk?.id]);

  function deleteChat(id: string) {
    const target = conversations.find((c) => c.id === id);
    const label = target?.title?.trim() || "New chat";
    if (!window.confirm(`Delete chat “${label}”? This can’t be undone.`)) return;

    setConversations((rows) => {
      const next = rows.filter((c) => c.id !== id);
      if (!next.length) {
        const fresh = makeConversation();
        setActiveId(fresh.id);
        resetPendingRuntime(null);
        return [fresh];
      }
      if (id === activeId) {
        setActiveId(next[0].id);
        resetPendingRuntime(next[0]);
      }
      return next;
    });
  }

  function stopGenerating() {
    abortRef.current?.abort(new DOMException("Stopped", "AbortError"));
  }

  async function submit(
    text: string,
    opts?: {
      conversationId?: string;
      baseMessages?: AssistantMessage[];
      /** AI-helper seed already put the user bubble + Thinking… into the thread. */
      userMessageAlreadyPresent?: boolean;
    },
  ) {
    const targetId = opts?.conversationId ?? activeId;
    const priorMessages = opts?.baseMessages ?? conversations.find((c) => c.id === targetId)?.messages ?? active?.messages;
    if (!priorMessages) return;
    // Seeded AI-helper asks may arrive while another reply is in flight — take over.
    if (busy && !opts?.conversationId) return;
    const focusConvo = conversations.find((c) => c.id === targetId) ?? active;

    // Free the thread for the reply (ChatGPT-style).
    setSuggestionsVisible(false);
    setHistoryOpen(false);
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    const timeoutId = window.setTimeout(() => {
      ac.abort(new DOMException("Timed out after 10 minutes (ChatGPT-style limit).", "TimeoutError"));
    }, ASSISTANT_TURN_TIMEOUT_MS);

    const userMsg: AssistantMessage = opts?.userMessageAlreadyPresent
      ? (priorMessages.filter((m) => m.role === "user").at(-1) ?? {
          id: Math.random().toString(36).slice(2),
          role: "user",
          text,
          at: Date.now(),
          status: "done",
        })
      : { id: Math.random().toString(36).slice(2), role: "user", text, at: Date.now(), status: "done" };

    if (!opts?.userMessageAlreadyPresent) {
      updateConversation(targetId, (prev) => ({
        ...prev,
        title: conversationTitle([...prev.messages, userMsg]),
        updatedAt: Date.now(),
        lastUserText: text,
        messages: [...prev.messages, userMsg, { id: "pending", role: "assistant", text: "Thinking…", at: Date.now(), status: "pending" }],
      }));
    } else {
      // Ensure Thinking… is present (e.g. after remount restored a partial snapshot).
      updateConversation(targetId, (prev) => {
        if (prev.messages.some((m) => m.id === "pending" || m.status === "pending")) return prev;
        return {
          ...prev,
          updatedAt: Date.now(),
          messages: [...prev.messages, { id: "pending", role: "assistant", text: "Thinking…", at: Date.now(), status: "pending" }],
        };
      });
    }
    setBusy(true);
    try {
      // Greeting-only / freshly seeded chats must not inherit another chat's review scope
      // (otherwise "What should I improve based on my rejections?" becomes thin CV tips).
      const hasPriorAnswer = priorMessages.some(
        (m) => m.role === "assistant" && m.id !== "hello" && m.id !== "pending" && m.status !== "pending",
      );
      const runtimeForTurn = {
        ...runtimeRef.current,
        activeInterview: hasPriorAnswer
          ? (focusConvo?.activeInterview ?? runtimeRef.current.activeInterview ?? null)
          : null,
        lastFocusedCompany: hasPriorAnswer
          ? (focusConvo?.lastFocusedCompany ?? runtimeRef.current.lastFocusedCompany ?? null)
          : null,
        conversationFocus: hasPriorAnswer
          ? (focusConvo?.conversationFocus ?? runtimeRef.current.conversationFocus ?? null)
          : null,
      };
      runtimeRef.current = runtimeForTurn;
      const historyForTurn = opts?.userMessageAlreadyPresent
        ? priorMessages.slice(-14)
        : [...priorMessages, userMsg].slice(-14);
      const managed = await agents.dispatch(
        { text },
        { signal: ac.signal, legacy: { runtime: runtimeForTurn, recentMessages: historyForTurn } },
      );
      if (ac.signal.aborted) throw ac.signal.reason ?? new DOMException("Stopped", "AbortError");
      const out = { reply: managed.reply, runtime: managed.runtime ?? runtimeForTurn };
      runtimeRef.current = out.runtime;
      setRuntime(out.runtime);
      updateConversation(targetId, (prev) => ({
        ...prev,
        updatedAt: Date.now(),
        activeInterview: out.runtime.activeInterview,
        lastFocusedCompany: out.runtime.lastFocusedCompany,
        conversationFocus: out.runtime.conversationFocus ?? null,
        messages: [...prev.messages.filter((x) => x.id !== "pending"), out.reply],
      }));
    } catch (e) {
      const aborted = ac.signal.aborted || (e instanceof DOMException && (e.name === "AbortError" || e.name === "TimeoutError"));
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      if (aborted) {
        updateConversation(targetId, (prev) => ({
          ...prev,
          updatedAt: Date.now(),
          messages: [
            ...prev.messages.filter((x) => x.id !== "pending"),
            {
              id: Math.random().toString(36),
              role: "assistant",
              text: timedOut
                ? "Stopped — this reply took longer than 10 minutes (same default as ChatGPT)."
                : "Stopped.",
              at: Date.now(),
              status: "done",
            },
          ],
        }));
      } else {
        const err = formatCloudAiError(e);
        updateConversation(targetId, (prev) => ({
          ...prev,
          updatedAt: Date.now(),
          messages: [
            ...prev.messages.filter((x) => x.id !== "pending"),
            {
              id: Math.random().toString(36),
              role: "assistant",
              text: err.body,
              at: Date.now(),
              status: "error",
              rich: {
                kind: "error",
                title: err.title,
                body: err.body,
                helpUrl: err.helpUrl,
                helpLabel: err.helpLabel,
              },
            },
          ],
        }));
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  }

  if (!active) return null;

  const historyPanel = (
    <>
      {historyOpen ? (
        <button
          type="button"
          className="jw-assistant-history-backdrop"
          aria-label="Close chat history"
          onClick={() => setHistoryOpen(false)}
        />
      ) : null}
      <article className={`panel jw-assistant-history${historyOpen ? " is-open" : ""}`} id="jw-assistant-history">
        <div className="jw-assistant-history-head">
          <p className="jw-tracker-kicker">Chats</p>
          <div className="jw-assistant-history-head-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={startNewChat}>
              New chat
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm jw-assistant-history-close"
              aria-label="Close chat history"
              onClick={() => setHistoryOpen(false)}
            >
              ×
            </button>
          </div>
        </div>
        <ul className="jw-assistant-history-list">
          {conversations.map((c) => (
            <li key={c.id} className={`jw-assistant-chat-item${c.id === activeId ? " is-active" : ""}`}>
              <button
                type="button"
                className="jw-assistant-chat-row"
                onClick={() => {
                  if (c.id !== activeId) resetPendingRuntime(c);
                  setActiveId(c.id);
                  setHistoryOpen(false);
                }}
              >
                <span className="jw-assistant-chat-main">
                  <span className="jw-assistant-chat-title">{c.title || "New chat"}</span>
                  <span className="jw-assistant-chat-meta">
                    {new Date(c.updatedAt).toLocaleString()} · {c.messages.filter((m) => m.role !== "system").length} msgs
                  </span>
                </span>
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm jw-assistant-chat-delete"
                aria-label={`Delete chat ${c.title || "New chat"}`}
                title="Delete chat"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteChat(c.id);
                }}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path
                    d="M9 3h6l1 2h4v2H4V5h4l1-2zm1 6h2v9h-2V9zm4 0h2v9h-2V9zM7 9h2v9H7V9zm-1 12h12a1 1 0 0 0 1-1V7H5v13a1 1 0 0 0 1 1z"
                    fill="currentColor"
                  />
                </svg>
              </button>
            </li>
          ))}
        </ul>
      </article>
    </>
  );

  const chatPanel = (
    <article className="panel jw-assistant-chat">
      <div className="jw-assistant-chat-top">
        <div className="jw-assistant-chat-top-copy">
          <p className="jw-tracker-kicker">Conversation</p>
          <h3 className="jw-assistant-chat-heading">{active.title || "New chat"}</h3>
        </div>
        <div className="jw-assistant-chat-top-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm jw-assistant-menu-toggle"
            aria-expanded={historyOpen}
            aria-controls="jw-assistant-history"
            aria-label={historyOpen ? "Close chats" : "Open chats"}
            title="Chats"
            onClick={() => setHistoryOpen((v) => !v)}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path
                d="M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h16v2H4v-2z"
                fill="currentColor"
              />
            </svg>
          </button>
          {focusMode ? (
            <div className="jw-assistant-focus-mascot" aria-hidden="true">
              <exode-mascot mascot="ip-2005" src="/mascots/ip-2005.bexode" style={{ width: 72 }} />
            </div>
          ) : null}
          <span className="jw-assistant-top-spacer" aria-hidden="true" />
          <button
            type="button"
            className="jw-assistant-new-mobile"
            onClick={startNewChat}
            aria-label="New chat"
            title="New chat"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5z" fill="currentColor" />
            </svg>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm jw-assistant-focus-toggle"
            onClick={() => setFocusMode((v) => !v)}
            aria-pressed={focusMode}
            aria-label={focusMode ? "Exit big screen" : "Open big screen"}
            title={focusMode ? "Exit big screen (Esc)" : "Open big screen"}
          >
            {focusMode ? (
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path
                  d="M9 3v2H5.4L9 8.6 7.6 10 4 6.4V10H2V3h7zm6 0h7v7h-2V6.4L16.4 10 15 8.6 18.6 5H15V3zM7.6 14 9 15.4 5.4 19H9v2H2v-7h2v3.6L7.6 14zM15 15.4 16.4 14 20 17.6V14h2v7h-7v-2h3.6L15 15.4z"
                  fill="currentColor"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <path
                  d="M3 3h7v2H5.4L9 8.6 7.6 10 4 6.4V10H2V3h1zm11 0h7v7h-2V6.4L15.4 10 14 8.6 17.6 5H14V3zm-7 11 1.4 1.4L4 19.6V16H2v7h7v-2H5.4L10 15.4 8.6 14 4.4 18.2zm9.4 0L17 14l4.2 4.2H17v2h7v-7h-2v3.6L16.4 14z"
                  fill="currentColor"
                />
              </svg>
            )}
          </button>
        </div>
      </div>
      <AssistantMessageList messages={active.messages} busy={busy} onChoice={(value) => void submit(value)} />
      {!suggestionsHidden ? (
        <div className="jw-assistant-suggestions">
          <div className="jw-assistant-suggestions-head">
            <div className="jw-assistant-suggestions-copy">
              <span className="jw-assistant-suggestions-label">Try asking</span>
              <span className="jw-assistant-suggestions-sub">Tap a prompt — I’ll answer from your tracker</span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm jw-assistant-suggestions-close"
              aria-label="Hide suggestions"
              onClick={() => setSuggestionsVisible(false)}
            >
              ×
            </button>
          </div>
          <div className="jw-assistant-suggestions-list">
            {suggestions.slice(0, 7).map((s) => (
              <button
                key={s.prompt}
                type="button"
                className="jw-assistant-suggestion"
                onClick={() => submit(s.prompt)}
                disabled={busy}
                title={s.prompt}
              >
                <span className="jw-assistant-suggestion-label">{s.label}</span>
                <span className="jw-assistant-suggestion-hint">{s.hint}</span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm jw-assistant-suggestions-show" onClick={() => setSuggestionsVisible(true)}>
          Show suggestions
        </button>
      )}
      {focusMode ? (
        <div className="jw-assistant-compose-row">
          <div className="jw-assistant-compose-main">
            <AssistantComposer busy={busy} onSend={submit} onStop={stopGenerating} />
          </div>
          <div className="jw-assistant-compose-mascot" aria-hidden="true">
            <exode-mascot mascot="ip-2005" src="/mascots/ip-2005.bexode" style={{ width: 160 }} />
          </div>
        </div>
      ) : (
        <AssistantComposer busy={busy} onSend={submit} onStop={stopGenerating} />
      )}
    </article>
  );

  return (
    <section className={`jw-assistant jw-assistant-green${focusMode ? " is-focus" : ""}`} aria-label="Soarli assistant">
      {!focusMode ? (
        <header className="jw-assistant-head">
          <div className="jw-assistant-head-copy">
            <div className="jw-assistant-head-text">
              <p className="jw-eyebrow">
                <span>AI Assistant</span>
              </p>
              <h2 className="jw-assistant-hello">
                Hi! my name is
                <br />
                <BrandMark />
              </h2>
              <p className="jw-assistant-sign">I am here to help you</p>
            </div>
            {/* src is same-origin; Exode CDN CORS only allows app.exodeui.com */}
            <exode-mascot className="jw-assistant-head-mascot" mascot="ip-2005" src="/mascots/ip-2005.bexode" style={{ width: 200 }} />
          </div>
        </header>
      ) : null}

      <div className="jw-assistant-layout">
        {historyPanel}
        {chatPanel}
      </div>
      {!focusMode ? <AgentTracePanel /> : null}
    </section>
  );
}
