import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Download,
  Send,
  Sparkles,
  User,
  X,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { api } from "@/lib/api";
import { normalizeMathMarkdown } from "@/lib/math";
import { useConfirm } from "./ui/confirm-dialog";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";
import type { ChatMessage, Recording } from "@/types";

const SUGGESTED_PROMPTS = [
  "🎯 Resuma os 3 pontos mais importantes em bullet points diretos",
  "🎓 Crie 3 perguntas de simulado com gabarito para eu testar meus conhecimentos",
  "💡 Explique o conceito mais complexo usando uma analogia simples do dia a dia",
  "📋 Quais foram as decisões, tarefas e encaminhamentos práticos?",
  "🔍 O que foi falado no áudio que se relaciona com os documentos anexos?",
];

export function RecordingChatDrawer({
  recording,
  open,
  onClose,
}: {
  recording: Recording;
  open: boolean;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [inputValue, setInputValue] = useState("");
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const queryClient = useQueryClient();
  const loadedRef = useRef(false);
  const confirm = useConfirm();
  const panelRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(open, panelRef, onClose);

  // Carrega o histórico persistido ao abrir (uma vez por abertura)
  const historyQuery = useQuery({
    queryKey: ["recording_chat", recording.id],
    queryFn: () => api.chatHistory(recording.id),
    enabled: open,
    staleTime: 0,
  });

  useEffect(() => {
    if (open) {
      loadedRef.current = false;
      setMessages([]);
    }
  }, [open, recording.id]);

  useEffect(() => {
    if (open && historyQuery.data && !loadedRef.current) {
      loadedRef.current = true;
      setMessages(
        historyQuery.data.map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: m.content,
        })),
      );
    }
  }, [open, historyQuery.data]);

  const clearMutation = useMutation({
    mutationFn: () => api.clearChat(recording.id),
    onSuccess: () => {
      loadedRef.current = true;
      setMessages([]);
      queryClient.setQueryData(["recording_chat", recording.id], []);
    },
  });

  // Scroll seguro direto no container sem dependência de busca de nó no DOM
  const scrollToBottom = () => {
    requestAnimationFrame(() => {
      if (feedContainerRef.current) {
        feedContainerRef.current.scrollTop = feedContainerRef.current.scrollHeight;
      }
    });
  };

  useEffect(() => {
    let interval: any;
    if (isSending) {
      setElapsedSeconds(0);
      interval = setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } else {
      setElapsedSeconds(0);
    }
    return () => clearInterval(interval);
  }, [isSending]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 150);
      scrollToBottom();
    }
  }, [open, messages, isSending]);

  const handleSendMessage = async (textToSend?: string) => {
    const content = (textToSend || inputValue).trim();
    if (!content || isSending) return;

    const userMsg: ChatMessage = { role: "user", content };
    const updatedMessages = [...messages, userMsg];

    setMessages(updatedMessages);
    setInputValue("");
    setIsSending(true);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);

    try {
      const data = await api.chat(recording.id, updatedMessages, controller.signal);
      clearTimeout(timer);
      const replyText = data?.reply?.trim();
      if (replyText) {
        setMessages((prev) => [...prev, { role: "assistant", content: replyText }]);
      } else {
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: "⚠️ Não obtive uma resposta válida do modelo. Verifique se o modelo está ativo ou tente novamente.",
          },
        ]);
      }
    } catch (err: any) {
      clearTimeout(timer);
      const isTimeout = err?.name === "AbortError";
      const errorMsg: ChatMessage = {
        role: "assistant",
        content: isTimeout
          ? "⚠️ O modelo demorou muito para responder (timeout de 45s). Tente novamente com uma pergunta mais direta."
          : `⚠️ Desculpe, ocorreu uma falha ao consultar o modelo (${err?.message || "Erro de conexão"}). Verifique suas configurações de IA ou tente novamente.`,
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setIsSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleClearChat = async () => {
    if (messages.length === 0) return;
    const ok = await confirm({
      title: "Limpar a conversa?",
      description: "O histórico salvo será apagado permanentemente.",
      tone: "danger",
      confirmLabel: "Limpar",
    });
    if (!ok) return;
    clearMutation.mutate();
  };

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Assistente da gravação"
      ref={panelRef}
      className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6"
    >
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-md animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative flex flex-col h-[88vh] max-h-[820px] w-full max-w-2xl rounded-3xl border border-line bg-paper shadow-2xl overflow-hidden animate-scale-up z-10">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-line bg-surface/80 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-accent text-white shadow-soft font-bold text-lg">
              {recording.icon || <Bot className="h-5 w-5" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="font-serif text-base sm:text-lg font-bold text-ink truncate">
                  Assistente
                </h3>
                <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-accent">
                  Contexto Ativo
                </span>
              </div>
              <p className="text-xs text-ink-faint truncate">{recording.title}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {messages.length > 0 && (
              <>
                <a
                  href={api.exportChatUrl(recording.id)}
                  download
                  className="flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs text-ink-soft hover:bg-subtle hover:text-ink transition-colors font-medium"
                  title="Baixar conversa em Markdown"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Exportar</span>
                </a>
                <button
                  type="button"
                  onClick={handleClearChat}
                  disabled={clearMutation.isPending}
                  className="rounded-xl px-2.5 py-1 text-xs text-ink-soft hover:bg-subtle hover:text-ink transition-colors font-medium disabled:opacity-50"
                  title="Limpar conversa"
                >
                  {clearMutation.isPending ? "…" : "Limpar"}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl p-1.5 text-ink-faint hover:bg-subtle hover:text-ink transition-colors touch-tap"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Message Feed */}
        <div ref={feedContainerRef} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {historyQuery.isLoading && messages.length === 0 && (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-ink-faint">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent" />
              Carregando conversa…
            </div>
          )}

          {/* Welcome Screen & Suggested Prompts */}
          {messages.length === 0 && !historyQuery.isLoading && (
            <div className="flex flex-col items-center justify-center min-h-[300px] text-center space-y-4 max-w-lg mx-auto py-6">
              <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-accent/10 text-accent">
                <Sparkles className="h-7 w-7" />
              </div>
              <div className="space-y-1.5">
                <h4 className="font-serif text-lg font-bold text-ink">
                  Tire dúvidas e aprofunde o conteúdo
                </h4>
                <p className="text-xs sm:text-[13px] text-ink-soft leading-relaxed">
                  Eu li a transcrição completa, o resumo analítico e todos os documentos anexados. O que você gostaria de explorar?
                </p>
              </div>

              {/* Suggestions */}
              <div className="w-full space-y-2 pt-2 text-left">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-faint px-1">
                  Perguntas Sugeridas:
                </p>
                <div className="flex flex-col gap-1.5">
                  {SUGGESTED_PROMPTS.map((prompt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleSendMessage(prompt)}
                      className="rounded-xl border border-line bg-surface p-2.5 text-xs text-ink-soft text-left hover:border-accent hover:bg-accent-soft/30 hover:text-ink transition-all shadow-xs"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Messages */}
          {messages.map((msg, i) => (
            <div
              key={i}
              className={cn(
                "flex items-start gap-3 animate-fade-in",
                msg.role === "user" ? "justify-end" : "justify-start",
              )}
            >
              {msg.role === "assistant" && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent font-bold text-sm">
                  {recording.icon || "🤖"}
                </div>
              )}

              <div
                className={cn(
                  "max-w-[84%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-xs sm:text-[13px] leading-relaxed shadow-soft",
                  msg.role === "user"
                    ? "bg-accent text-white rounded-tr-xs font-medium"
                    : "bg-surface border border-line text-ink rounded-tl-xs",
                )}
              >
                {msg.role === "user" ? (
                  <p className="whitespace-pre-wrap">{msg.content}</p>
                ) : (
                  <AssistantMessageBubble content={msg.content} />
                )}
              </div>

              {msg.role === "user" && (
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-subtle text-ink-soft">
                  <User className="h-4 w-4" />
                </div>
              )}
            </div>
          ))}

          {/* Typing Indicator */}
          {isSending && (
            <div className="flex items-start gap-3 animate-fade-in">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-accent/15 text-accent font-bold text-sm">
                {recording.icon || "🤖"}
              </div>
              <div className="flex items-center gap-1.5 rounded-2xl border border-line bg-surface px-4 py-3 text-xs text-ink-soft rounded-tl-xs shadow-soft">
                <span className="h-2 w-2 rounded-full bg-accent animate-pulse" />
                <span className="h-2 w-2 rounded-full bg-accent animate-pulse [animation-delay:200ms]" />
                <span className="h-2 w-2 rounded-full bg-accent animate-pulse [animation-delay:400ms]" />
                <span className="ml-1 text-[11px] font-medium">
                  Consultando resumo e transcrição {elapsedSeconds > 0 ? `(${elapsedSeconds}s)` : "…"}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Input Form */}
        <div className="p-4 border-t border-line bg-surface/90 shrink-0">
          <div className="relative flex items-center rounded-2xl border border-line bg-paper shadow-soft focus-within:border-accent focus-within:ring-1 focus-within:ring-accent transition-all p-1.5">
            <textarea
              ref={inputRef}
              rows={2}
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Faça uma pergunta sobre a aula, peça exemplos ou tire dúvidas…"
              className="w-full resize-none bg-transparent px-3 py-1.5 text-xs sm:text-[13px] text-ink placeholder:text-ink-faint focus:outline-none leading-relaxed"
            />
            <div className="flex flex-col items-end justify-between self-end p-1">
              <Button
                variant="primary"
                size="sm"
                onClick={() => handleSendMessage()}
                disabled={!inputValue.trim() || isSending}
                className="h-8 w-8 p-0 rounded-xl shadow-soft"
                title="Enviar mensagem (Enter)"
              >
                <Send className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10.5px] text-ink-faint px-2 pt-1.5">
            <span>Pressione <strong>Enter</strong> para enviar, <strong>Shift+Enter</strong> para nova linha.</span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function AssistantMessageBubble({ content }: { content: string }) {
  try {
    return (
      <div className="prose prose-sm dark:prose-invert max-w-none leading-relaxed text-ink">
        <ReactMarkdown
          remarkPlugins={[remarkGfm, remarkMath]}
          rehypePlugins={[rehypeKatex]}
        >
          {normalizeMathMarkdown(content)}
        </ReactMarkdown>
      </div>
    );
  } catch {
    return <p className="whitespace-pre-wrap text-ink">{content}</p>;
  }
}
