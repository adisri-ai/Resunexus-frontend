import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, X, Loader2, FileText } from "lucide-react";
import { sendChat } from "../api.js";

const SUGGESTIONS = [
  "Who is the best candidate and why?",
  "Compare the top 3 candidates.",
  "What does the JD require most?",
  "Which candidates are weakest and why?",
];

const MAX_TURNS_SENT = 10; // last 10 question/answer pairs

// very small renderer: **bold** only (answers are plain text with '-' bullets)
function renderInline(text) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i}>{part.slice(2, -2)}</strong>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

/**
 * Floating assistant for questions about the JD and the resumes.
 * Available once the evaluation has finished. The parent gives it a new
 * `key` when a new JD is uploaded, which starts a fresh conversation.
 */
export default function ChatPanel({ available, weights, onOpenSource, offsetRight = 24 }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, sending, open]);

  const ask = async (question) => {
    const text = question.trim();
    if (!text || sending || !available) return;

    // history = previous exchanges only (errors are not sent back)
    const history = messages
      .filter((m) => !m.error)
      .slice(-MAX_TURNS_SENT * 2)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setInput("");
    setSending(true);

    try {
      const data = await sendChat({ message: text, history, weights });
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: data.answer, sources: data.sources || [] },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: err.message, error: true },
      ]);
    } finally {
      setSending(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => available && setOpen(true)}
        disabled={!available}
        title={available ? "Ask about the JD and the resumes" : "Available once the evaluation has finished"}
        className="fixed bottom-6 z-30 flex items-center gap-2 px-4 py-3 rounded-full bg-indigo-600 text-white shadow-lg text-sm font-medium hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed"
        style={{ right: offsetRight }}
      >
        <MessageSquare size={16} />
        {available ? "Ask AI" : "Ask AI (after evaluation)"}
      </button>
    );
  }

  return (
    <section
      className="fixed bottom-6 z-40 w-[min(400px,94vw)] h-[min(560px,80vh)] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
      style={{ right: offsetRight }}
      aria-label="Assistant"
    >
      <div className="flex items-center justify-between px-4 py-3 bg-indigo-600 text-white">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquare size={15} /> Ask about the JD &amp; resumes
        </div>
        <button onClick={() => setOpen(false)} aria-label="Close assistant" className="p-1 hover:bg-indigo-500 rounded">
          <X size={16} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
        {messages.length === 0 && (
          <div>
            <p className="text-sm text-slate-500 mb-3">
              Ask for explanations, comparisons or a recommendation. Answers are based only on
              the JD, the resumes and the current leaderboard (with your weights).
            </p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => ask(s)}
                  className="text-xs px-3 py-1.5 rounded-full border border-indigo-200 text-indigo-700 bg-white hover:bg-indigo-50"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap break-words ${
                m.role === "user"
                  ? "bg-indigo-600 text-white"
                  : m.error
                  ? "bg-rose-50 text-rose-700 border border-rose-200"
                  : "bg-white text-slate-800 border border-slate-200"
              }`}
            >
              {m.role === "assistant" && !m.error ? renderInline(m.content) : m.content}

              {m.sources?.length > 0 && (
                <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap gap-1.5">
                  {m.sources.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => onOpenSource(s)}
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 max-w-[170px]"
                      title={`Open ${s.name}`}
                    >
                      <FileText size={10} className="flex-shrink-0" />
                      <span className="truncate">{s.kind === "jd" ? "JD" : s.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {sending && (
          <div className="flex justify-start">
            <div className="rounded-2xl px-3.5 py-2.5 text-sm bg-white border border-slate-200 text-slate-400 flex items-center gap-2">
              <Loader2 size={13} className="animate-spin" /> Thinking…
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="p-3 border-t border-slate-200 bg-white flex items-center gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && ask(input)}
          disabled={sending}
          maxLength={1000}
          placeholder="Ask a question…"
          className="flex-1 px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300 disabled:opacity-50"
        />
        <button
          onClick={() => ask(input)}
          disabled={sending || !input.trim()}
          className="p-2.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-30"
          aria-label="Send"
        >
          <Send size={15} />
        </button>
      </div>
    </section>
  );
}