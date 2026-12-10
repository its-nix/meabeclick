"use client"

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import { AssistantRuntimeProvider, ThreadPrimitiveMessages, useExternalStoreRuntime } from "@assistant-ui/core/react"
import { Dialog } from "radix-ui"
import { MessageCircle, Send, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { jsonRequest } from "./family-client"
import { FormulaText, familyLink, muted, navItem } from "./family-ui"
import { TUTOR_PHONE } from "../../src/lib/contact"

type ChatMessage = { id: string; role: "user" | "assistant" | "system"; content: string; handoff?: string; retry?: boolean }
type ChatTurn = { role: "user" | "assistant"; content: string }
type ChatSettings = { code: string; phone?: string; subject?: string; initiallyOpen?: boolean }

type ChatControl = { register: (settings: ChatSettings) => void; open: () => void; tab: RefObject<HTMLButtonElement | null> }
const StudentChatContext = createContext<ChatControl | undefined>(undefined)

/** Preserve the conversation between the student's pages, and reset it when the learner changes. */
export function StudentChatProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<ChatSettings>()
  const [open, setOpen] = useState(false)
  const tab = useRef<HTMLButtonElement>(null)
  const control = useMemo(() => ({ register: setSettings, open: () => setOpen(true), tab }), [])
  return <StudentChatContext.Provider value={control}>
    {children}
    {settings && <StudentChatDialog key={settings.code} {...settings} open={open} onOpenChange={setOpen} tab={tab} />}
  </StudentChatContext.Provider>
}

export function StudentChat({ code, phone, subject, initiallyOpen }: ChatSettings) {
  const chat = useContext(StudentChatContext)
  useEffect(() => {
    chat?.register({ code, phone, subject, initiallyOpen })
    if (initiallyOpen) chat?.open()
  }, [chat?.register, chat?.open, code, phone, subject, initiallyOpen])
  return null
}

/** The assistant's place in the bottom bar. */
export function ChatTab() {
  const chat = useContext(StudentChatContext)
  return <button ref={chat?.tab} type="button" aria-haspopup="dialog" className={navItem} onClick={chat?.open}>
    <MessageCircle size={18} aria-hidden="true" className="shrink-0" />עזרה
  </button>
}

const rememberedTurns = 6

function chatFailure(status: number | null) {
  if (status === 429) return { content: "שאלתם הרבה שאלות ברצף. אפשר להמשיך בעוד כמה דקות.", retry: false }
  if (status === 401 || status === 404) return { content: "החיבור לדף פג. רעננו את העמוד ונסו שוב.", retry: false }
  if (status === 503 || status === 502) return { content: "העוזר לא זמין כרגע.", retry: true }
  if (status === null) return { content: "אין חיבור לרשת כרגע. בדקו את החיבור ונסו שוב.", retry: true }
  return { content: "לא התקבלה תשובה מהעוזר.", retry: true }
}

function StudentChatDialog({ code, phone, subject, open, onOpenChange: setOpen, tab }: ChatSettings & { open: boolean; onOpenChange: (open: boolean) => void; tab: RefObject<HTMLButtonElement | null> }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState("")
  const [sending, setSending] = useState(false)
  const [viewport, setViewport] = useState<{ bottom: number; maxHeight: number }>()
  const transcript = useRef<HTMLDivElement>(null)
  const history = useRef<ChatTurn[]>([])
  const inFlight = useRef(false)
  const nextId = useRef(0)
  const follow = useRef(true)

  const whatsapp = (text: string) => `https://wa.me/${phone || TUTOR_PHONE}?text=${encodeURIComponent(text)}`

  async function send(text: string) {
    const question = text.trim()
    if (!question || inFlight.current) return
    inFlight.current = true
    follow.current = true
    const questionId = String(++nextId.current)
    const answerId = String(++nextId.current)
    const questionTurn = { id: questionId, role: "user" as const, content: question }
    setMessages(list => [...list, questionTurn, { id: answerId, role: "assistant", content: "" }])
    setSending(true)
    let status: number | null = null
    try {
      const response = await fetch("/api/ask", jsonRequest("POST", {
        slug: code,
        question,
        history: history.current.slice(-rememberedTurns),
      }))
      status = response.status
      const result: { answer?: string } = await response.json()
      if (!response.ok || !result.answer) throw new Error("The assistant did not answer")
      const content = result.answer
      const showMemoryNotice = history.current.length === rememberedTurns
      history.current.push({ role: "user", content: question }, { role: "assistant", content })
      const notice: ChatMessage = { id: `memory-${answerId}`, role: "system", content: "העוזר מתייחס רק לשאלות האחרונות בשיחה." }
      setMessages(list => {
        const answered = list.map(message => message.id === answerId ? { ...message, content } : message)
        return showMemoryNotice ? [...answered, notice] : answered
      })
    } catch {
      setMessages(list => list.map(message => message.id === answerId
        ? { id: answerId, role: "system", handoff: question, ...chatFailure(status) }
        : message))
    } finally {
      inFlight.current = false
      setSending(false)
    }
  }

  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: sending,
    convertMessage: message => ({ id: message.id, role: message.role, content: message.content }),
    onNew: async message => {
      const userText = message.content.find(part => part.type === "text")
      if (userText) await send(userText.text)
    },
  })

  useEffect(() => {
    const log = transcript.current
    if (log && follow.current) log.scrollTop = log.scrollHeight
  }, [messages, open])

  useEffect(() => {
    const visual = window.visualViewport
    if (!open || !visual) return
    const update = () => setViewport({
      bottom: Math.max(0, innerHeight - visual.height - visual.offsetTop),
      maxHeight: visual.height,
    })
    update()
    visual.addEventListener("resize", update)
    visual.addEventListener("scroll", update)
    return () => {
      visual.removeEventListener("resize", update)
      visual.removeEventListener("scroll", update)
    }
  }, [open])

  function submit() {
    if (!draft.trim() || inFlight.current) return
    void send(draft)
    setDraft("")
  }

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50" />
      <Dialog.Content id="student-chat" dir="rtl" aria-describedby={undefined}
        onCloseAutoFocus={event => { event.preventDefault(); tab.current?.focus() }}
        style={viewport && { bottom: `max(calc(${viewport.bottom}px + 0.75rem), env(safe-area-inset-bottom))`, maxHeight: `calc(${viewport.maxHeight}px - 1.5rem)` }}
        className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-h-[calc(100dvh-1.5rem)] max-w-xl flex-col gap-3 overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-xl sm:p-6">
        <header className="flex shrink-0 items-start justify-between gap-2 border-b border-border pb-2">
          <div className="min-w-0">
            <Dialog.Title className="text-xl font-extrabold leading-tight">עזרה בלמידה</Dialog.Title>
            <a className={`min-h-11 text-sm ${familyLink}`} href={whatsapp("היי! יש לי שאלה על החומר:")} target="_blank" rel="noopener noreferrer">למורה בוואטסאפ</a>
          </div>
          <Dialog.Close asChild><Button type="button" variant="ghost" size="icon" aria-label="סגירת העוזר ללמידה"><X aria-hidden="true" /></Button></Dialog.Close>
        </header>
        <AssistantRuntimeProvider runtime={runtime}>
          <div ref={transcript} className="grid min-h-24 max-h-[45dvh] flex-1 content-start gap-3 overflow-y-auto overscroll-contain rounded-xl border border-border bg-muted/55 p-3"
            role="log" aria-label="שיחה עם העוזר" aria-relevant="additions text" tabIndex={messages.length ? 0 : undefined}
            onScroll={event => {
              const log = event.currentTarget
              follow.current = log.scrollHeight - log.clientHeight - log.scrollTop < 24
            }}>
            {!messages.length && <div className="self-center"><h3 className="font-bold">על מה תרצו עזרה?</h3><p className={muted}>כתבו תרגיל או ספרו באיזה שלב נתקעתם.</p></div>}
            <ThreadPrimitiveMessages>{({ message }) => {
              const current = messages.find(item => item.id === message.id)
              if (!current) return null
              return <div className={`min-w-0 max-w-[95%] rounded-xl border px-3 py-2 ${current.role === "user" ? "justify-self-end border-transparent bg-secondary" : "justify-self-start border-border bg-card"}`}>
                {current.role !== "system" && <p className="mb-1 text-xs font-bold text-muted-foreground">{current.role === "user" ? "השאלה שלכם" : "עוזר למידה אוטומטי"}</p>}
                {current.content
                  ? <p dir={current.role === "user" ? "auto" : undefined} aria-atomic="true"><FormulaText text={current.content} /></p>
                  : <p className={muted}>העוזר מכין תשובה…</p>}
                {current.handoff && <div className="mt-2 flex flex-wrap gap-2">
                  {current.retry && <Button type="button" variant="outline" disabled={sending} onClick={() => send(current.handoff ?? "")}>לנסות שוב</Button>}
                  <a className={familyLink} target="_blank" rel="noopener noreferrer" href={whatsapp(`היי! יש לי שאלה על ${subject || "החומר"}: ${current.handoff}`)}>שליחה למורה בוואטסאפ</a>
                </div>}
              </div>
            }}</ThreadPrimitiveMessages>
          </div>
          <form aria-label="כתיבת שאלה" className="flex shrink-0 items-end gap-2" onSubmit={event => { event.preventDefault(); submit() }}>
            <textarea aria-label="השאלה שלכם לעוזר" placeholder="השאלה שלכם" enterKeyHint="send" rows={2} dir={draft ? "auto" : "rtl"}
              maxLength={500} className="min-h-11 min-w-0 flex-1 resize-none rounded-lg border border-input bg-card px-3 py-2 text-base"
              value={draft} onChange={event => setDraft(event.currentTarget.value)}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
                event.preventDefault()
                submit()
              }} />
            <Button type="submit" size="icon" aria-label="שליחה" disabled={sending || !draft.trim()}><Send aria-hidden="true" className="scale-x-[-1]" /></Button>
          </form>
        </AssistantRuntimeProvider>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
