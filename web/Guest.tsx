import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AudioLines,
  BellRing,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  ConciergeBell,
  DoorOpen,
  Headphones,
  Keyboard,
  LoaderCircle,
  MapPin,
  MessageCircle,
  Mic,
  Send,
  ShieldCheck,
  Square,
  UserRound,
  Volume2,
  Wifi,
  X,
} from 'lucide-react';
import { speak, startDictation } from './voice';
import { useLiveUpdates } from './use-live-updates';
import './guest.css';

type GuestUpdate = { id: string; text: string; time: string | number; author?: string };
type GuestCase = {
  id: string;
  status: string;
  updates: GuestUpdate[];
  verified: boolean;
  consent: boolean;
  owner?: string;
  nextUpdateAt?: string;
};
type GuestContext = {
  unit: string;
  unitLabel?: string;
  propertyName: string;
  case: GuestCase | null;
  authenticated: boolean;
  demo?: boolean;
  demoPin?: string;
  voiceEnabled?: boolean;
};
type VerifyRequest = { requestId: string; demoCode?: string };
type Busy = '' | 'message' | 'verify' | 'outcome' | 'consent' | 'handoff';

const issues = [
  { icon: Wifi, label: 'Wi-Fi', message: 'My Wi-Fi is not working.' },
  { icon: ConciergeBell, label: 'Housekeeping', message: 'I need some fresh towels.' },
  { icon: DoorOpen, label: 'Access', message: 'I need help getting into my apartment.' },
];

function errorText(error: unknown) {
  if (error instanceof DOMException && error.name === 'NotAllowedError')
    return 'Microphone permission was declined. You can type your message below.';
  return error instanceof Error
    ? error.message
    : 'The request could not be completed. Please try again.';
}

async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(
    path,
    body === undefined
      ? { cache: 'no-store' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(
      data?.error || 'The service is temporarily unavailable. Try again in a moment.',
    );
  return data as T;
}

function timeLabel(time?: string | number) {
  if (!time) return '';
  const date = new Date(time);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function statusText(status: string) {
  switch (status) {
    case 'resolved':
      return 'Resolved';
    case 'investigating':
      return 'Team investigating';
    case 'waiting_confirmation':
      return 'Ready to check';
    default:
      return 'Report received';
  }
}

function StayVerification({
  context,
  busy,
  action,
  onDone,
}: {
  context: GuestContext;
  busy: Busy;
  action: (kind: Busy, task: () => Promise<void>) => Promise<void>;
  onDone: () => Promise<void>;
}) {
  const [show, setShow] = useState(false);
  const [verifyError, setVerifyError] = useState('');
  const [pin, setPin] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<VerifyRequest | null>(null);
  const verified = context.authenticated || context.case?.verified;
  function verify(event: FormEvent) {
    event.preventDefault();
    void action('verify', async () => {
      setVerifyError('');
      try {
        if (!challenge) {
          const result = await request<VerifyRequest>('/api/guest/verify/start', {
            unit: context.unit,
            pin: pin.trim(),
          });
          setChallenge(result);
          return;
        }
        await request('/api/guest/verify/check', {
          unit: context.unit,
          requestId: challenge.requestId,
          code: code.trim(),
        });
        setCode('');
        setPin('');
        setChallenge(null);
        setShow(false);
        await onDone();
      } catch (cause) {
        setVerifyError(errorText(cause));
      }
    });
  }
  return (
    <div className="rg-verify">
      <button
        type="button"
        aria-expanded={!verified && show}
        disabled={verified}
        onClick={() => setShow(!show)}
        className="rg-verify-toggle"
      >
        <span className="rg-small-icon">
          <ShieldCheck size={21} />
        </span>
        <span>
          <strong>{verified ? 'Stay verified' : 'Verify my stay'}</strong>
          <small>
            {verified ? 'Private stay details unlocked' : 'Access private instructions and updates'}
          </small>
        </span>
        {verified ? (
          <CircleCheck size={17} />
        ) : (
          <ChevronDown size={18} className={show ? 'rg-flip' : ''} />
        )}
      </button>
      {show && !verified && (
        <form className="rg-verify-form" onSubmit={verify}>
          <label htmlFor="rg-code">
            {challenge ? 'SMS verification code' : 'Private stay PIN'}
          </label>
          <p>
            {challenge
              ? 'Enter the code for the phone registered to your stay.'
              : 'Find the PIN in your booking confirmation.'}
          </p>
          {context.demo && !challenge && context.demoPin && (
            <p className="rg-demo-note">
              Demo stay PIN <b>{context.demoPin}</b>
            </p>
          )}
          {context.demo && challenge?.demoCode && (
            <p className="rg-demo-note">
              Local demo code <b>{challenge.demoCode}</b>
            </p>
          )}
          <input
            key={challenge ? 'sms' : 'pin'}
            id="rg-code"
            type={challenge ? 'text' : 'password'}
            inputMode={challenge ? 'numeric' : 'text'}
            aria-invalid={!!verifyError}
            aria-describedby={verifyError ? 'rg-verify-error' : undefined}
            autoComplete={challenge ? 'one-time-code' : 'off'}
            value={challenge ? code : pin}
            required
            maxLength={challenge ? 10 : 100}
            onChange={(e) => {
              setVerifyError('');
              if (challenge) setCode(e.target.value);
              else setPin(e.target.value);
            }}
            autoFocus
          />
          {verifyError && (
            <p className="rg-verify-error" id="rg-verify-error" role="alert">
              {verifyError}
            </p>
          )}
          <div className="rg-form-buttons">
            <button className="rg-button rg-dark" disabled={!!busy}>
              {busy === 'verify' && <LoaderCircle className="rg-spin" size={16} />}{' '}
              {challenge ? 'Verify code' : 'Request code'}
            </button>
            {challenge && (
              <button
                className="rg-text-button"
                type="button"
                disabled={!!busy}
                onClick={() => {
                  setChallenge(null);
                  setCode('');
                  setVerifyError('');
                }}
              >
                Start again
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

export default function Guest() {
  const [context, setContext] = useState<GuestContext | null>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<Busy>('');
  const [draft, setDraft] = useState('');
  const [voiceState, setVoiceState] = useState<'idle' | 'connecting' | 'listening' | 'finishing'>(
    'idle',
  );
  const [fromVoice, setFromVoice] = useState(false);
  const [playback, setPlayback] = useState('');
  const [consentPending, setConsentPending] = useState<boolean | null>(null);
  const draftBox = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLOListElement>(null);
  const stopMic = useRef<() => void>(() => {});
  const stopAudio = useRef<() => void>(() => {});
  const mounted = useRef(true);
  const loading = useRef(0);
  const locked = useRef(false);
  const refreshQueued = useRef(false);
  const pendingMessage = useRef<{ text: string; id: string } | null>(null);
  const [view, routeId] = window.location.pathname.split('/').filter(Boolean);
  const query = new URLSearchParams({
    [view === 'stay' ? 'reservation' : 'unit']: decodeURIComponent(routeId || ''),
  }).toString();

  const refresh = useCallback(async () => {
    const index = ++loading.current;
    try {
      const next = await request<GuestContext>('/api/guest/context?' + query);
      if (mounted.current && index === loading.current) {
        setContext(next);
        setLoadError('');
      }
      return next;
    } catch (cause) {
      if (mounted.current && index === loading.current) setLoadError(errorText(cause));
      return null;
    }
  }, [query]);
  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
      stopMic.current();
      stopAudio.current();
    };
  }, [refresh]);
  const refreshLive = useCallback(() => {
    if (locked.current) refreshQueued.current = true;
    else void refresh();
  }, [refresh]);
  // Reconnect after stay verification so the server can subscribe this session to the stay.
  useLiveUpdates(
    context?.unit
      ? '/api/guest/live?unit=' +
          encodeURIComponent(context.unit) +
          '&verified=' +
          context.authenticated
      : undefined,
    refreshLive,
    2500,
  );

  async function action(kind: Busy, task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(kind);
    setError('');
    try {
      await task();
    } catch (cause) {
      if (mounted.current) setError(errorText(cause));
    } finally {
      locked.current = false;
      if (mounted.current) {
        setBusy('');
        if (refreshQueued.current) {
          refreshQueued.current = false;
          void refresh();
        }
      }
    }
  }
  async function play(update: GuestUpdate) {
    stopAudio.current();
    if (playback === update.id) {
      setPlayback('');
      return;
    }
    setPlayback(update.id);
    setError('');
    try {
      const stop = await speak(
        update.text,
        (message) => {
          if (mounted.current) setError(message);
        },
        () => {
          if (mounted.current) setPlayback('');
        },
      );
      if (mounted.current) stopAudio.current = stop;
      else stop();
    } catch (cause) {
      if (mounted.current) {
        setPlayback('');
        setError(errorText(cause));
      }
    }
  }
  async function voice() {
    if (voiceState === 'listening') {
      setVoiceState('finishing');
      stopMic.current();
      return;
    }
    if (voiceState !== 'idle') return;
    if (!context?.voiceEnabled) {
      setError('Voice is unavailable for this stay right now. You can describe the issue below.');
      draftBox.current?.focus();
      return;
    }
    setError('');
    stopAudio.current();
    const prefix = draft.trim();
    setVoiceState('connecting');
    try {
      const stop = await startDictation(
        (transcript) => {
          if (mounted.current) {
            setDraft([prefix, transcript].filter(Boolean).join(' '));
            setFromVoice(true);
          }
        },
        (message) => {
          if (mounted.current) setError(message);
        },
        () => {
          if (mounted.current) setVoiceState('idle');
        },
      );
      if (mounted.current) {
        stopMic.current = stop;
        setVoiceState('listening');
      } else stop();
    } catch (cause) {
      if (mounted.current) {
        setVoiceState('idle');
        setError(errorText(cause));
        draftBox.current?.focus();
      }
    }
  }
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!context || !draft.trim() || voiceState !== 'idle') return;
    const text = draft.trim();
    if (!pendingMessage.current || pendingMessage.current.text !== text) {
      pendingMessage.current = {
        text,
        id: crypto.randomUUID
          ? crypto.randomUUID()
          : Date.now() + '-' + Math.random().toString(36).slice(2),
      };
    }
    const requestId = pendingMessage.current.id;
    await action('message', async () => {
      await request('/api/guest/message', {
        unit: context.unit,
        text,
        channel: fromVoice ? 'voice' : 'text',
        requestId,
      });
      pendingMessage.current = null;
      setDraft('');
      setFromVoice(false);
      const next = await refresh();
      const reply = next?.case?.updates.filter((it) => it.author !== 'guest').at(-1);
      if (fromVoice && next?.voiceEnabled && reply) void play(reply);
    });
  }
  async function command(kind: Busy, endpoint: string, data: object = {}) {
    if (!context) return;
    await action(kind, async () => {
      await request('/api/guest/' + endpoint, { unit: context.unit, ...data });
      await refresh();
    });
  }

  const current = context?.case;
  const latestUpdate = current?.updates.at(-1)?.id;
  useEffect(() => {
    if (thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [latestUpdate]);
  const verified = !!(context?.authenticated || current?.verified);
  const unitLabel = context?.unitLabel || context?.unit;
  const resolved = current?.status === 'resolved';
  const title =
    voiceState === 'listening'
      ? 'Finish speaking'
      : voiceState === 'connecting'
        ? 'Connecting…'
        : voiceState === 'finishing'
          ? 'Finishing…'
          : 'Speak';
  return (
    <div className="rg-app">
      <header className="rg-header">
        <div className="rg-header-inner">
          <div className="rg-brand">
            <span className="rg-mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            relay<span className="rg-brand-dot">.</span>
          </div>
          <span className="rg-header-label">Guest support</span>
        </div>
      </header>
      {!context ? (
        <main className="rg-shell rg-load" aria-live="polite">
          <span className="rg-small-icon">
            {loadError ? <CircleAlert /> : <LoaderCircle className="rg-spin" />}
          </span>
          <h1>{loadError ? 'We couldn’t open this stay' : 'Opening your stay…'}</h1>
          {loadError && (
            <>
              <p>{loadError}</p>
              <button className="rg-button rg-dark" onClick={() => void refresh()}>
                Try again
              </button>
            </>
          )}
        </main>
      ) : (
        <main className="rg-shell">
          <section className="rg-intro">
            <div>
              <p className="rg-property">
                <MapPin size={15} />
                {context.propertyName}
              </p>
              <h1>How can we help?</h1>
              <p className="rg-intro-copy">
                Tell us what’s happening in apartment {unitLabel}. We’ll help you work through it.
              </p>
            </div>
            <div className="rg-keytag" aria-label={'Apartment ' + unitLabel}>
              <i aria-hidden="true" />
              <span>Apartment</span>
              <b>{unitLabel}</b>
            </div>
          </section>
          {loadError && (
            <p className="rg-notice" role="status">
              <CircleAlert size={16} /> Updates paused. Reconnecting…
            </p>
          )}
          {error && (
            <div className="rg-notice" role="alert">
              <CircleAlert size={18} />
              <span>{error}</span>
              <button type="button" aria-label="Dismiss message" onClick={() => setError('')}>
                <X size={15} />
              </button>
            </div>
          )}
          <div className="rg-columns">
            <section className="rg-panel rg-chat" aria-labelledby="rg-chat-title">
              <div className="rg-panel-heading">
                <span className="rg-section-icon">
                  <MessageCircle size={21} />
                </span>
                <div>
                  <h2 id="rg-chat-title">Your conversation</h2>
                  <p>
                    {current ? 'Guest support and service updates' : 'With the guest support team'}
                  </p>
                </div>
              </div>
              {current?.updates?.length ? (
                <ol
                  ref={thread}
                  className="rg-thread"
                  aria-label="Conversation history"
                  role="log"
                  aria-live="polite"
                >
                  {current.updates.map((update) => (
                    <li key={update.id} className={update.author === 'guest' ? 'rg-mine' : ''}>
                      <div className="rg-bubble-meta">
                        <span>
                          {update.author === 'guest'
                            ? 'You'
                            : update.author === 'operator'
                              ? 'Guest team'
                              : 'Guest support'}
                        </span>
                        <time>{timeLabel(update.time)}</time>
                      </div>
                      <div className="rg-bubble">{update.text}</div>
                      {update.author !== 'guest' && context.voiceEnabled && (
                        <button
                          type="button"
                          className="rg-read"
                          disabled={!!playback && playback !== update.id}
                          onClick={() => void play(update)}
                        >
                          {playback === update.id ? <Square size={13} /> : <Volume2 size={14} />}{' '}
                          {playback === update.id ? 'Stop audio' : 'Listen'}
                        </button>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="rg-starter">
                  <p>What do you need help with?</p>
                  <div className="rg-issues">
                    {issues.map(({ icon: Icon, label, message }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setDraft(message);
                          setFromVoice(false);
                          draftBox.current?.focus();
                        }}
                        disabled={!!busy || voiceState !== 'idle'}
                      >
                        <Icon size={17} />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <form className="rg-compose" onSubmit={send}>
                <div
                  className={'rg-input-box' + (voiceState === 'listening' ? ' rg-listening' : '')}
                >
                  <label className="rg-sr" htmlFor="rg-message">
                    Your message
                  </label>
                  <textarea
                    id="rg-message"
                    ref={draftBox}
                    rows={3}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder={
                      voiceState === 'listening'
                        ? 'Listening to your message…'
                        : current
                          ? 'Add a message…'
                          : 'Describe the problem…'
                    }
                    readOnly={voiceState !== 'idle' || !!busy}
                    maxLength={1600}
                  />
                  <div className="rg-input-tools">
                    <button
                      className={'rg-voice' + (voiceState === 'listening' ? ' rg-active' : '')}
                      type="button"
                      onClick={() => void voice()}
                      disabled={!!busy || voiceState === 'connecting' || voiceState === 'finishing'}
                    >
                      {voiceState === 'listening' ? <AudioLines size={17} /> : <Mic size={17} />}{' '}
                      {title}
                    </button>
                    <button
                      type="submit"
                      className="rg-send"
                      disabled={!draft.trim() || !!busy || voiceState !== 'idle'}
                    >
                      {busy === 'message' ? (
                        <LoaderCircle className="rg-spin" size={15} />
                      ) : (
                        <Send size={15} />
                      )}{' '}
                      Send
                    </button>
                  </div>
                </div>
                {fromVoice && voiceState === 'idle' && (
                  <small className="rg-transcript-note">
                    <Keyboard size={14} /> Review or edit your transcript before sending.
                  </small>
                )}
              </form>
              <button
                type="button"
                className="rg-human"
                disabled={!!busy}
                onClick={() => void command('handoff', 'handoff')}
              >
                <Headphones size={17} />{' '}
                {busy === 'handoff' ? 'Requesting help…' : 'Talk to a person'}
              </button>
            </section>
            <aside className="rg-side">
              <section className="rg-panel rg-status">
                <div className="rg-panel-heading">
                  <span className="rg-section-icon rg-lime">
                    <BellRing size={20} />
                  </span>
                  <div>
                    <h2>My stay updates</h2>
                    <p>Apartment {unitLabel}</p>
                  </div>
                </div>
                {current ? (
                  <div className="rg-status-body">
                    <div className={'rg-status-pill' + (resolved ? ' rg-resolved' : '')}>
                      {resolved ? <CheckCheck size={15} /> : <span />}
                      {statusText(current.status)}
                    </div>
                    {current.owner && (
                      <p>
                        <UserRound size={15} /> {current.owner}
                      </p>
                    )}
                    {current.nextUpdateAt && (
                      <p>Next update by {timeLabel(current.nextUpdateAt)}</p>
                    )}
                    <h3>
                      {resolved
                        ? 'Anything still wrong?'
                        : current.status === 'waiting_confirmation'
                          ? 'Did the fix work?'
                          : 'Is the issue resolved?'}
                    </h3>
                    <div className="rg-outcomes">
                      {!resolved && (
                        <button
                          disabled={!!busy}
                          className="rg-outcome-good"
                          onClick={() => void command('outcome', 'outcome', { working: true })}
                        >
                          <Check size={16} /> Working again
                        </button>
                      )}
                      <button
                        disabled={!!busy}
                        onClick={() => void command('outcome', 'outcome', { working: false })}
                      >
                        {/wi[ -]?fi|internet|offline/i.test(
                          current.updates.map((u) => u.text).join(' '),
                        )
                          ? 'Still offline'
                          : 'Still a problem'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="rg-status-empty">
                    Once you report an issue, you can follow its progress here.
                  </p>
                )}
                <StayVerification
                  context={context}
                  busy={busy}
                  action={action}
                  onDone={async () => {
                    await refresh();
                  }}
                />
                {current && verified && (
                  <label className="rg-consent">
                    <input
                      type="checkbox"
                      checked={consentPending ?? current.consent}
                      disabled={!!busy}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setConsentPending(enabled);
                        void command('consent', 'consent', { enabled }).finally(() =>
                          setConsentPending(null),
                        );
                      }}
                    />
                    <span>Text me important updates</span>
                  </label>
                )}
              </section>
            </aside>
          </div>
        </main>
      )}
    </div>
  );
}
