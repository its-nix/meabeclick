import { ComposerPrimitive, ThreadPrimitive, AssistantRuntimeProvider, useExternalStoreRuntime } from '@assistant-ui/react';
import { useLayoutEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { mount, unmount } from 'svelte';
import MathText from '$lib/math/MathText.svelte';
import './assistant-chat.css';

export interface ChatMessage {
  id: string;
  cls: 'me' | 'bot' | 'sys';
  text: string;
  wa?: string;
  retry?: string;
}

export interface ChatProps {
  messages: ChatMessage[];
  sending: boolean;
  onSend: (text: string) => Promise<void>;
  onFocusChange: (focused: boolean) => void;
}

function MessageText({ text, autoDirection }: { text: string; autoDirection: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!host.current) return;
    const content = mount(MathText, { target: host.current, props: { text } });
    return () => { void unmount(content); };
  }, [text]);
  return <div ref={host} className="chat-text" dir={autoDirection ? 'auto' : undefined} aria-atomic="true" />;
}

function Chat({ messages, sending, onSend, onFocusChange }: ChatProps) {
  const runtime = useExternalStoreRuntime({
    messages,
    isRunning: sending,
    isSendDisabled: sending,
    convertMessage: message => ({
      id: message.id,
      role: message.cls === 'me' ? 'user' : message.cls === 'bot' ? 'assistant' : 'system',
      content: message.text,
    }),
    onNew: async message => {
      const part = message.content[0];
      if (part?.type === 'text') await onSend(part.text);
    },
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="student-chat">
        <ThreadPrimitive.Viewport className="chat-transcript" role="log" aria-label="שיחה עם העוזר"
          aria-relevant="additions text" tabIndex={messages.length ? 0 : undefined}>
          {!messages.length && (
            <div className="chat-welcome">
              <h2>על מה תרצו עזרה?</h2>
              <p>כתבו תרגיל או ספרו באיזה שלב נתקעתם.</p>
            </div>
          )}
          {messages.map(message => (
            <div key={message.id} className={`chat-message ${message.cls}`}>
              {message.cls !== 'sys' && <p className="chat-speaker">{message.cls === 'me' ? 'השאלה שלכם' : 'עוזר הלמידה'}</p>}
              {message.cls === 'bot' && !message.text
                ? <span className="chat-thinking">העוזר מכין תשובה…</span>
                : <MessageText text={message.text} autoDirection={message.cls === 'me'} />}
              {(message.retry || message.wa) && (
                <div className="chat-actions">
                  {message.retry && <button className="chat-retry" type="button" disabled={sending}
                    onClick={() => { if (message.retry) void onSend(message.retry); }}>לנסות שוב</button>}
                  {message.wa && <a className="chat-error-contact" target="_blank" rel="noopener" href={message.wa}>
                    שליחה למורה בוואטסאפ
                  </a>}
                </div>
              )}
            </div>
          ))}
        </ThreadPrimitive.Viewport>
        <ComposerPrimitive.Root className="ask-row" aria-label="כתיבת שאלה">
          <ComposerPrimitive.Input className="chat-input" rows={1} maxRows={3} dir="auto"
            aria-label="השאלה שלכם לעוזר" aria-describedby="chat-disclosure" placeholder="השאלה שלכם"
            enterKeyHint="send" addAttachmentOnPaste={false}
            onKeyDown={event => {
              if (sending && event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) event.preventDefault();
            }}
            onFocus={() => onFocusChange(true)} onBlur={() => onFocusChange(false)} />
          <ComposerPrimitive.Send className="chat-send">שליחה</ComposerPrimitive.Send>
        </ComposerPrimitive.Root>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}

export function mountAssistantChat(element: HTMLDivElement): Root {
  return createRoot(element);
}

export function renderAssistantChat(root: Root, props: ChatProps) {
  root.render(<Chat {...props} />);
}
