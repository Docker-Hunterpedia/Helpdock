import { useEffect, useRef, useState } from 'preact/hooks';
import { TransportError } from '../transport/types.js';
import { useWidget, useWidgetState } from './context.js';
import { EMAIL_PATTERN, Field } from './Field.js';
import { Sentence } from './Sentence.js';

/**
 * M24-13 (`Widget/AI-Record-Answer`, boards 2 to 4): a visitor proves their
 * email inside the assistant's bubble, with the address first and then the code
 * sent to it. A lazy chunk. Every word it adds is a new node, so the thread's
 * log announces it once; nothing here is a live region of its own.
 */

/** Why the step is there: asked for, nothing found, or an answer to show again. */
export type EmailStepMode = 'offer' | 'no_records' | 'reconfirm';

export interface EmailStepProps {
  readonly mode: EmailStepMode;
  /** The bubble's own words, shown above the email field. */
  readonly intro: string;
}

type Problem =
  | 'invalidEmail'
  | 'invalidCode'
  | 'wrong'
  | 'exhausted'
  | 'expired'
  | 'limited'
  | 'noMore'
  | 'failed';

/** Spaces and Arabic-Indic digits are typed and pasted; the api reads them too. */
const CODE = /^(?:[\s\u200e\u200f-]*[0-9٠-٩۰-۹]){6}[\s\u200e\u200f-]*$/;

const problemOf = (error: unknown): Problem =>
  error instanceof TransportError && error.code === 'rate_limited' ? 'limited' : 'failed';

export default function EmailStep({ mode, intro }: EmailStepProps) {
  const { controller, t } = useWidget();
  const { conversation } = useWidgetState();
  const pending = conversation?.email_code ?? null;
  const [another, setAnother] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Focus follows only what the visitor did here, never a message arriving.
  const focusNext = useRef(false);

  const view =
    pending !== null && !another
      ? 'code'
      : mode === 'no_records' && !another && problem === null
        ? 'choice'
        : 'email';

  // The step grows and shrinks inside the log, which only follows new messages:
  // the whole bubble is brought into view, with the log's own space below it.
  useEffect(() => {
    box.current?.closest('li')?.scrollIntoView?.({ block: 'nearest' });
  }, [view, problem]);

  useEffect(() => {
    if (focusNext.current) {
      focusNext.current = false;
      box.current?.querySelector('input')?.focus();
    }
  }, [view]);

  useEffect(() => {
    if (pending === null) {
      return;
    }
    const timer = setTimeout(
      () => {
        controller.forgetEmailCode();
        setProblem('expired');
      },
      Math.max(0, new Date(pending.expires_at).getTime() - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [pending?.expires_at, controller, pending]);

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setBusy(false);
    }
  };

  const send = (event: Event) => {
    event.preventDefault();
    const address = email.trim();
    if (!EMAIL_PATTERN.test(address)) {
      setProblem('invalidEmail');
      box.current?.querySelector('input')?.focus();
      return;
    }
    void act(async () => {
      focusNext.current = true;
      const outcome = await controller.requestEmailCode(address);
      setCode('');
      setAnother(false);
      if (outcome === 'handed_off') {
        setProblem('noMore');
      }
    });
  };

  const confirm = (event: Event) => {
    event.preventDefault();
    const input = box.current?.querySelector('input');
    if (!CODE.test(code)) {
      setProblem('invalidCode');
      input?.focus();
      return;
    }
    // The step goes once the confirmation is in the thread, so the composer takes focus.
    const root = box.current?.getRootNode() as ParentNode;
    const composer = root.querySelector<HTMLElement>('#hd-composer-input');
    void act(async () => {
      const outcome = await controller.confirmEmailCode(code);
      if (outcome === 'confirmed') {
        composer?.focus();
        return;
      }
      setCode('');
      if (outcome === 'wrong') {
        setProblem('wrong');
        input?.focus();
      } else {
        focusNext.current = true;
        setProblem(outcome === 'handed_off' ? 'noMore' : outcome === 'sent' ? null : outcome);
      }
    });
  };

  // An error goes as soon as the field is being corrected. The address form stays
  // where it is: without `another`, "no records" would fall back to its first view.
  const typeEmail = (value: string) => {
    setEmail(value);
    setProblem(null);
    setAnother(true);
  };
  const typeCode = (value: string) => {
    setCode(value);
    setProblem(null);
  };

  const useAnother = () => {
    focusNext.current = true;
    setProblem(null);
    setEmail('');
    setAnother(true);
  };

  const error =
    problem === null ? null : t(`emailStep.${problem}`, { count: pending?.tries_left ?? 0 });
  // A new key replaces the line, so each refusal is announced.
  const errorKey = `${problem ?? 'none'}-${String(pending?.tries_left ?? 0)}`;

  if (view === 'code' && pending !== null) {
    return (
      <div ref={box} class="hd-email-step">
        <span key="sent">
          <Sentence id="emailStep.onItsWay" vars={{ email: pending.email }} isolate={['email']} />
        </span>
        <form class="hd-stack" onSubmit={confirm} noValidate>
          <Field
            errorKey={errorKey}
            id="hd-email-code"
            label={t('emailStep.codeLabel')}
            value={code}
            onInput={typeCode}
            autocomplete="one-time-code"
            inputMode="numeric"
            code
            error={error}
            quiet
          />
          <button type="submit" class="hd-button hd-button-primary hd-button-block" disabled={busy}>
            {t('emailStep.confirm')}
          </button>
          <button
            type="button"
            class="hd-button hd-button-ghost hd-button-block"
            onClick={useAnother}
          >
            {t('emailStep.another')}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div ref={box} class="hd-email-step">
      <span key="intro">{intro}</span>
      {view === 'choice' ? (
        <button
          type="button"
          class="hd-button hd-button-secondary hd-button-block"
          onClick={useAnother}
        >
          {t('emailStep.another')}
        </button>
      ) : (
        <form class="hd-stack" onSubmit={send} noValidate>
          <Field
            errorKey={errorKey}
            id="hd-email-address"
            label={t('emailStep.emailLabel')}
            type="email"
            value={email}
            onInput={typeEmail}
            autocomplete="email"
            error={error}
            quiet
          />
          <button type="submit" class="hd-button hd-button-primary hd-button-block" disabled={busy}>
            {t('emailStep.send')}
          </button>
        </form>
      )}
    </div>
  );
}
