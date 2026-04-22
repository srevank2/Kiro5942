/**
 * Unit tests for StatusDropdown component
 *
 * Tests:
 * - Renders select with all valid status options
 * - Shows current status as selected value
 * - Triggers optimistic update on change (status updates immediately)
 * - Calls PATCH API with correct payload
 * - Reverts status on API error
 * - Reverts status on network error
 * - Shows error message on failure
 * - Disables select while updating
 * - Calls onStatusChange callback on success
 *
 * Requirements: 8.3
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { StatusDropdown } from './StatusDropdown';

// ---------------------------------------------------------------------------
// Mock fetch
// ---------------------------------------------------------------------------

const mockFetch = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch);
  mockFetch.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeOkResponse(body: object = {}) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as Response);
}

function makeErrorResponse(status: number, body: object = { error: 'Update failed' }) {
  return Promise.resolve({
    ok: false,
    status,
    json: () => Promise.resolve(body),
  } as Response);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('StatusDropdown', () => {
  const VALID_STATUSES = ['New', 'Under Review', 'Advanced', 'On Hold', 'Rejected'];

  describe('rendering', () => {
    it('renders a select element with aria-label', () => {
      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox', { name: /application status/i });
      expect(select).toBeInTheDocument();
    });

    it('renders all valid status options', () => {
      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      for (const status of VALID_STATUSES) {
        expect(screen.getByRole('option', { name: status })).toBeInTheDocument();
      }
    });

    it('shows the current status as the selected value', () => {
      render(
        <StatusDropdown applicationId="app-123" currentStatus="Under Review" />,
      );

      const select = screen.getByRole('combobox') as HTMLSelectElement;
      expect(select.value).toBe('Under Review');
    });

    it('renders all five status options', () => {
      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const options = screen.getAllByRole('option');
      expect(options).toHaveLength(5);
    });

    it('does not show an error message initially', () => {
      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  describe('optimistic update', () => {
    it('updates the select value immediately before API responds', async () => {
      // Use a promise we control to delay the API response
      let resolveApi!: (value: Response) => void;
      const apiPromise = new Promise<Response>((resolve) => {
        resolveApi = resolve;
      });
      mockFetch.mockReturnValue(apiPromise);

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox') as HTMLSelectElement;

      // Change the status
      fireEvent.change(select, { target: { value: 'Advanced' } });

      // The select should immediately show the new value (optimistic update)
      expect(select.value).toBe('Advanced');

      // Resolve the API call to clean up
      resolveApi(makeOkResponse() as unknown as Response);
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    });

    it('disables the select while the API call is in flight', async () => {
      let resolveApi!: (value: Response) => void;
      const apiPromise = new Promise<Response>((resolve) => {
        resolveApi = resolve;
      });
      mockFetch.mockReturnValue(apiPromise);

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox') as HTMLSelectElement;
      fireEvent.change(select, { target: { value: 'Advanced' } });

      // Select should be disabled while updating
      expect(select).toBeDisabled();

      // Resolve and wait for re-enable
      resolveApi(makeOkResponse() as unknown as Response);
      await waitFor(() => expect(select).not.toBeDisabled());
    });
  });

  describe('API call', () => {
    it('calls PATCH /api/applications/[id] with the new status', async () => {
      mockFetch.mockReturnValue(makeOkResponse());

      render(
        <StatusDropdown applicationId="app-456" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox');
      fireEvent.change(select, { target: { value: 'Rejected' } });

      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/applications/app-456',
        expect.objectContaining({
          method: 'PATCH',
          headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ status: 'Rejected' }),
        }),
      );
    });

    it('calls onStatusChange callback after successful update', async () => {
      mockFetch.mockReturnValue(makeOkResponse());
      const onStatusChange = vi.fn();

      render(
        <StatusDropdown
          applicationId="app-123"
          currentStatus="New"
          onStatusChange={onStatusChange}
        />,
      );

      const select = screen.getByRole('combobox');
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => expect(onStatusChange).toHaveBeenCalledWith('Advanced'));
    });

    it('does not call onStatusChange when API fails', async () => {
      mockFetch.mockReturnValue(makeErrorResponse(500));
      const onStatusChange = vi.fn();

      render(
        <StatusDropdown
          applicationId="app-123"
          currentStatus="New"
          onStatusChange={onStatusChange}
        />,
      );

      const select = screen.getByRole('combobox');
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
      expect(onStatusChange).not.toHaveBeenCalled();
    });
  });

  describe('error handling and revert', () => {
    it('reverts to previous status when API returns an error', async () => {
      mockFetch.mockReturnValue(makeErrorResponse(500, { error: 'Server error' }));

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox') as HTMLSelectElement;
      fireEvent.change(select, { target: { value: 'Advanced' } });

      // Wait for the revert
      await waitFor(() => expect(select.value).toBe('New'));
    });

    it('shows error message from API response on failure', async () => {
      mockFetch.mockReturnValue(makeErrorResponse(500, { error: 'Failed to update status' }));

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox');
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toBeInTheDocument();
        expect(alert.textContent).toBe('Failed to update status');
      });
    });

    it('shows fallback error message when API response has no error field', async () => {
      mockFetch.mockReturnValue(makeErrorResponse(500, {}));

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox');
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toBe('Failed to update status');
      });
    });

    it('reverts status on network error', async () => {
      mockFetch.mockRejectedValue(new Error('Network error'));

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox') as HTMLSelectElement;
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => expect(select.value).toBe('New'));
    });

    it('shows network error message on fetch failure', async () => {
      mockFetch.mockRejectedValue(new Error('Network error'));

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox');
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toBe('Network error — status not updated');
      });
    });

    it('clears previous error on new change attempt', async () => {
      // First call fails
      mockFetch.mockReturnValueOnce(makeErrorResponse(500, { error: 'Server error' }));
      // Second call succeeds
      mockFetch.mockReturnValueOnce(makeOkResponse());

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox');

      // First change — fails
      fireEvent.change(select, { target: { value: 'Advanced' } });
      await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());

      // Second change — succeeds, error should be cleared
      fireEvent.change(select, { target: { value: 'On Hold' } });
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    });
  });

  describe('re-enables after update', () => {
    it('re-enables the select after a successful update', async () => {
      mockFetch.mockReturnValue(makeOkResponse());

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox') as HTMLSelectElement;
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => expect(select).not.toBeDisabled());
    });

    it('re-enables the select after a failed update', async () => {
      mockFetch.mockReturnValue(makeErrorResponse(500));

      render(
        <StatusDropdown applicationId="app-123" currentStatus="New" />,
      );

      const select = screen.getByRole('combobox') as HTMLSelectElement;
      fireEvent.change(select, { target: { value: 'Advanced' } });

      await waitFor(() => expect(select).not.toBeDisabled());
    });
  });
});
