import { useEffect, useRef } from "react";
import { MessageSquare, Trash2 } from "lucide-react";
import type { ChatMessage, RouteInfo } from "../types";
import { FormattedMessage } from "./FormattedMessage";
import { PanelHeader } from "./PanelHeader";

interface ConversationPanelProps {
  messages: ChatMessage[];
  callSign: string;
  /** Display name of the active assistant, e.g. "FRIDAY". */
  personaName: string;
  busy: boolean;
  reduceMotion: boolean;
  onClear: () => void;
}

function formatClock(at: number): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(at));
}

function formatLatency(ms: number): string {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

function routeChipClass(route: RouteInfo): string {
  if (route.provider === "skill") return "is-skill";
  return route.offline ? "is-offline" : "is-online";
}

function TypingDots({ personaName }: { personaName: string }) {
  return (
    <span className="typing" role="status" aria-label={`${personaName} is thinking`}>
      <i />
      <i />
      <i />
    </span>
  );
}

function MessageBubble({
  message,
  reduceMotion,
  personaName,
}: {
  message: ChatMessage;
  reduceMotion: boolean;
  personaName: string;
}) {
  const isUser = message.role === "user";
  const streaming = message.status === "streaming";
  const errored = message.status === "error";

  return (
    <article
      className={[
        "message",
        isUser ? "message--user" : "message--assistant",
        streaming ? "is-streaming" : "",
        errored ? "is-error" : "",
        message.status === "stopped" ? "is-stopped" : "",
        reduceMotion ? "" : "message--enter",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="message-meta">
        {!isUser ? <img className="message-avatar" src="/icon.svg" alt="" width={20} height={20} /> : null}
        <span className="message-author">{isUser ? "YOU" : personaName}</span>
        {!isUser && message.route ? (
          <span
            className={`route-chip ${routeChipClass(message.route)}`}
            title={`${message.route.model}${message.route.note ? ` · ${message.route.note}` : ""}`}
          >
            {message.route.label}
            {typeof message.route.latencyMs === "number" ? ` · ${formatLatency(message.route.latencyMs)}` : ""}
          </span>
        ) : null}
        {!isUser && streaming ? <span className="route-chip is-thinking">COMPOSING</span> : null}
        <time dateTime={new Date(message.at).toISOString()}>{formatClock(message.at)}</time>
      </div>
      <div className="message-body">
        {!isUser && streaming && !message.content ? (
          <TypingDots personaName={personaName} />
        ) : isUser ? (
          <p>{message.content}</p>
        ) : (
          <FormattedMessage content={message.content} />
        )}
      </div>
    </article>
  );
}

export function ConversationPanel({ messages, callSign, personaName, busy, reduceMotion, onClear }: ConversationPanelProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const last = messages[messages.length - 1];
  const lastLength = last?.content.length ?? 0;
  const lastId = last?.id;

  // A new message always scrolls into view; streaming tokens only follow if the user is already at the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: reduceMotion ? "auto" : "smooth" });
  }, [messages.length, reduceMotion]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [lastLength, lastId]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
  };

  return (
    <section className="panel console-panel" aria-label="Conversation log">
      <PanelHeader
        index="04"
        title="CONVERSATION LOG"
        icon={<MessageSquare size={15} aria-hidden="true" />}
        right={
          <>
            <span className="entry-count">{messages.length} {messages.length === 1 ? "ENTRY" : "ENTRIES"}</span>
            <button type="button" className="text-btn" onClick={onClear} disabled={busy || messages.length === 0}>
              <Trash2 size={13} aria-hidden="true" />
              Clear
            </button>
          </>
        }
      />

      <div
        className="transcript"
        ref={scrollRef}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        tabIndex={0}
      >
        {messages.length === 0 ? (
          <div className="console-empty">
            <span className="console-empty-mark" aria-hidden="true">
              <i />
            </span>
            <p className="console-empty-title">Console clear, {callSign}.</p>
            <p className="console-empty-sub">
              Ask anything, tap the neural core, or use a quick command. I answer online first and switch to the
              on-device brain when the connection drops.
            </p>
          </div>
        ) : (
          messages.map((message) => (
            <MessageBubble key={message.id} message={message} reduceMotion={reduceMotion} personaName={personaName} />
          ))
        )}
      </div>
    </section>
  );
}
