import { useState } from 'react';
import * as Sentry from '@sentry/react';
import { sentryEnabled } from '../instrumentSentry';

const RenderError = ({ shouldThrow }: { shouldThrow: boolean }) => {
  if (shouldThrow) {
    throw new Error('Sentry test: intentional React render error');
  }

  return <p className="text-sm text-text-light">React render-error trigger is ready.</p>;
};

export const SentryTestPage = () => {
  const [shouldThrow, setShouldThrow] = useState(false);
  const [status, setStatus] = useState('');
  const [sending, setSending] = useState(false);

  const sendTestException = async () => {
    setSending(true);
    setStatus('');
    Sentry.captureException(new Error('Sentry test: intentional captured exception'), {
      tags: { test_event: 'true' },
    });
    const flushed = await Sentry.flush(2000);
    setStatus(
      flushed
        ? 'Test exception submitted to Sentry.'
        : 'The event was captured locally, but Sentry did not confirm delivery before the timeout.'
    );
    setSending(false);
  };

  return (
    <main className="min-h-screen bg-background px-4 py-10 text-text">
      <section className="mx-auto max-w-2xl rounded-2xl bg-white p-6 shadow-card sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">Developer tools</p>
        <h1 className="mt-2 text-2xl font-bold">Sentry error test</h1>
        <p className="mt-2 text-sm text-text-light">
          Trigger intentional errors here to verify the Sentry setup. Do not use these controls in
          normal shopping flows.
        </p>

        <div
          className={`mt-5 rounded-xl p-4 text-sm ${
            sentryEnabled ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'
          }`}
          role="status"
        >
          {sentryEnabled
            ? 'Sentry DSN is configured.'
            : 'Sentry is not active yet. Set VITE_SENTRY_DSN and restart the app.'}
        </div>

        <div className="mt-6 space-y-5">
          <div className="rounded-xl border border-gray-200 p-4">
            <h2 className="font-semibold">Captured exception</h2>
            <p className="mt-1 text-sm text-text-light">
              Sends a deliberate exception directly through the Sentry SDK.
            </p>
            <button
              type="button"
              onClick={sendTestException}
              disabled={!sentryEnabled || sending}
              className="mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {sending ? 'Sending…' : 'Send test exception'}
            </button>
          </div>

          <div className="rounded-xl border border-gray-200 p-4">
            <h2 className="font-semibold">React render error</h2>
            <p className="mt-1 text-sm text-text-light">
              Throws during rendering and is caught by Sentry&apos;s React ErrorBoundary.
            </p>
            <div className="mt-3">
              <Sentry.ErrorBoundary
                fallback={({ resetError }) => (
                  <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
                    The test render error was caught.{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setShouldThrow(false);
                        resetError();
                      }}
                      className="font-semibold underline"
                    >
                      Reset test
                    </button>
                  </div>
                )}
              >
                <RenderError shouldThrow={shouldThrow} />
              </Sentry.ErrorBoundary>
            </div>
            <button
              type="button"
              onClick={() => setShouldThrow(true)}
              disabled={!sentryEnabled || shouldThrow}
              className="mt-4 rounded-lg border border-primary px-4 py-2 text-sm font-semibold text-primary transition hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Trigger React render error
            </button>
          </div>
        </div>

        {status && (
          <p className="mt-5 text-sm text-text-light" role="status">
            {status}
          </p>
        )}
      </section>
    </main>
  );
};
