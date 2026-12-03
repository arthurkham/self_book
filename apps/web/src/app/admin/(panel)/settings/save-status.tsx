import { Text } from '@/components/admin/ui';

export type SaveStatusValue =
  { kind: 'saved' } | { kind: 'error'; message: 'invalid' | 'unexpected' } | null;

/** "Saved" or the error of the last save, announced to screen readers (settings forms). */
export function SaveStatus({
  status,
  saved,
  error,
}: {
  status: SaveStatusValue;
  saved: string;
  error: (message: 'invalid' | 'unexpected') => string;
}) {
  return (
    <Text role="status" size="sm" tone={status?.kind === 'error' ? 'danger' : 'success'}>
      {status?.kind === 'saved' && saved}
      {status?.kind === 'error' && error(status.message)}
    </Text>
  );
}
