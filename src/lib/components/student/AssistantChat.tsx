import { AssistantRuntimeProvider, ThreadPrimitiveMessages, useComposerSend, useExternalStoreRuntime } from '@assistant-ui/core/react';
import { useAui, useAuiState } from '@assistant-ui/store';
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

function MessageBubble({ message, sending, onSend }: { message: ChatMessage; sending: boolean; onSend: ChatProps['onSend'] }) {
  const { cls, text, retry, wa } = message;
  return (
    <div className={`chat-message ${cls}`}>
      {cls !== 'sys' && <p className="chat-speaker">{cls === 'me' ? 'השאלה שלכם' : 'עוזר הלמידה'}</p>}
      {cls === 'bot' && !text
        ? <span className="chat-thinking">העוזר מכין תשובה…</span>
        : <MessageText text={text} autoDirection={cls === 'me'} />}
      {(retry || wa) && (
        <div className="chat-actions">
          {retry && <button className="chat-retry" type="button" disabled={sending} onClick={() => void onSend(retry)}>לנסות שוב</button>}
          {wa && <a className="chat-error-contact" target="_blank" rel="noopener" href={wa}>
            שליחה למורה בוואטסאפ
          </a>}
        </div>
      )}
    </div>
  );
}

function Composer({ onFocusChange }: { onFocusChange: ChatProps['onFocusChange'] }) {
  const aui = useAui();
  const draft = useAuiState(state => state.composer.text);
  const { send, disabled } = useComposerSend();
  const input = useRef<HTMLTextAreaElement>(null);

  return (
    <form className="ask-row" aria-label="כתיבת שאלה" onSubmit={event => {
      event.preventDefault();
      if (!disabled) send();
    }}>
      <textarea ref={input} className="chat-input" rows={1} dir={draft ? 'auto' : 'rtl'} value={draft}
        aria-label="השאלה שלכם לעוזר" aria-describedby="chat-disclosure" placeholder="השאלה שלכם"
        enterKeyHint="send" onChange={event => aui.composer.setText(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!disabled) send();
        }}
        onFocus={() => onFocusChange(true)} onBlur={() => onFocusChange(false)} />
      <button className="chat-send" type="submit" disabled={disabled} onMouseDown={event => {
        // Blurring the textarea moves the composer as the navigation returns.
        // Keep the button beneath the pointer until the form submits.
        if (event.button === 0 && input.current === event.currentTarget.ownerDocument.activeElement) {
          event.preventDefault();
        }
      }}>שליחה</button>
    </form>
  );
}

function Chat({ messages, sending, onSend, onFocusChange }: ChatProps) {
  const transcript = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const byId = new Map(messages.map(message => [message.id, message]));
  const submit = (text: string) => {
    followLatest.current = true;
    return onSend(text);
  };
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
      if (part?.type === 'text') await submit(part.text);
    },
  });

  useLayoutEffect(() => {
    const viewport = transcript.current;
    if (!viewport || !followLatest.current) return;
    // Wait for runtime message rendering and the math content to settle.
    const frame = requestAnimationFrame(() => {
      if (followLatest.current) viewport.scrollTop = viewport.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [messages]);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div className="student-chat">
        <div ref={transcript} className="chat-transcript" role="log" aria-label="שיחה עם העוזר"
          aria-relevant="additions text" tabIndex={messages.length ? 0 : undefined}
          onScroll={event => {
            const viewport = event.currentTarget;
            followLatest.current = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 24;
          }}>
          {!messages.length && (
            <div className="chat-welcome">
              <h2>על מה תרצו עזרה?</h2>
              <p>כתבו תרגיל או ספרו באיזה שלב נתקעתם.</p>
            </div>
          )}
          <ThreadPrimitiveMessages>
            {({ message }) => {
              const current = byId.get(message.id);
              return current && <MessageBubble message={current} sending={sending} onSend={submit} />;
            }}
          </ThreadPrimitiveMessages>
        </div>
        <Composer onFocusChange={onFocusChange} />
      </div>
    </AssistantRuntimeProvider>
  );
}

export function mountAssistantChat(element: HTMLDivElement): Root {
  return createRoot(element);
}

export function renderAssistantChat(root: Root, props: ChatProps) {
  root.render(<Chat {...props} />);
}
