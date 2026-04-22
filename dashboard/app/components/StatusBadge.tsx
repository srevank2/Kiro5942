/**
 * StatusBadge
 *
 * Renders a colour-coded pill for an application status value.
 * Used in both the list and detail pages.
 */

import type { ApplicationRecord } from '@ai-recruitment/shared';

type Status = ApplicationRecord['status'];

const STATUS_STYLES: Record<Status, { bg: string; color: string }> = {
  New: { bg: '#dbeafe', color: '#1d4ed8' },
  'Under Review': { bg: '#fef9c3', color: '#854d0e' },
  Advanced: { bg: '#dcfce7', color: '#15803d' },
  'On Hold': { bg: '#f3f4f6', color: '#374151' },
  Rejected: { bg: '#fee2e2', color: '#b91c1c' },
};

interface StatusBadgeProps {
  status: Status;
}

export function StatusBadge({ status }: StatusBadgeProps) {
  const style = STATUS_STYLES[status] ?? { bg: '#f3f4f6', color: '#374151' };
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '0.2rem 0.6rem',
        borderRadius: '9999px',
        fontSize: '0.75rem',
        fontWeight: 600,
        backgroundColor: style.bg,
        color: style.color,
        whiteSpace: 'nowrap',
      }}
    >
      {status}
    </span>
  );
}
