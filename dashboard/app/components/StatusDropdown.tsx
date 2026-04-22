/**
 * StatusDropdown
 *
 * Client component that renders a <select> for updating an application's
 * status. Implements optimistic UI: the local state is updated immediately
 * on change, the PATCH API is called in the background, and the state is
 * reverted if the request fails.
 *
 * Requirements: 8.1, 8.3
 */

'use client';

import { useState } from 'react';
import type { ApplicationRecord } from '@ai-recruitment/shared';

type Status = ApplicationRecord['status'];

const VALID_STATUSES: Status[] = [
  'New',
  'Under Review',
  'Advanced',
  'On Hold',
  'Rejected',
];

interface StatusDropdownProps {
  applicationId: string;
  currentStatus: Status;
  /** Called after a successful status update with the new status value. */
  onStatusChange?: (newStatus: Status) => void;
}

export function StatusDropdown({
  applicationId,
  currentStatus,
  onStatusChange,
}: StatusDropdownProps) {
  const [status, setStatus] = useState<Status>(currentStatus);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const newStatus = e.target.value as Status;
    const previousStatus = status;

    // Optimistic update
    setStatus(newStatus);
    setError(null);
    setIsUpdating(true);

    try {
      const res = await fetch(`/api/applications/${applicationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });

      if (!res.ok) {
        // Revert on failure
        setStatus(previousStatus);
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Failed to update status');
        return;
      }

      onStatusChange?.(newStatus);
    } catch {
      // Revert on network error
      setStatus(previousStatus);
      setError('Network error — status not updated');
    } finally {
      setIsUpdating(false);
    }
  }

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column', gap: '0.25rem' }}>
      <select
        value={status}
        onChange={handleChange}
        disabled={isUpdating}
        aria-label="Application status"
        style={{
          padding: '0.375rem 0.625rem',
          border: '1px solid #d1d5db',
          borderRadius: '4px',
          fontSize: '0.875rem',
          backgroundColor: isUpdating ? '#f9fafb' : '#fff',
          cursor: isUpdating ? 'not-allowed' : 'pointer',
          color: '#111827',
        }}
      >
        {VALID_STATUSES.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      {error && (
        <span
          role="alert"
          style={{ fontSize: '0.75rem', color: '#dc2626' }}
        >
          {error}
        </span>
      )}
    </div>
  );
}
