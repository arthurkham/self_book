'use client';

// Shown when the salon profile cannot be loaded and no cached copy exists.
// No translations here: they depend on the very settings that failed to load.
export default function SiteError({ reset }: { reset: () => void }) {
  return (
    <main style={{ maxWidth: 560, margin: '15vh auto', padding: 24, textAlign: 'center' }}>
      <h1>Strona chwilowo niedostępna</h1>
      <p>The site is temporarily unavailable. Please try again in a moment.</p>
      <button type="button" onClick={reset}>
        Spróbuj ponownie / Try again
      </button>
    </main>
  );
}
