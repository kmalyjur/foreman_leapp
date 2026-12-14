import React from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import Immutable from 'seamless-immutable';
import {
  render,
  screen,
  waitFor,
  fireEvent,
  within,
  cleanup,
} from '@testing-library/react';
import '@testing-library/jest-dom';
import { APIActions } from 'foremanReact/redux/API';
import PreupgradeReportsTable from '../index';

jest.mock('foremanReact/redux/API');

const mockReducer = (state = Immutable({ API: {} })) => state;

jest.mock('foremanReact/constants', () => ({
  ...jest.requireActual('foremanReact/constants'),
  getControllerSearchProps: jest.fn(() => ({
    autocomplete: { url: '' },
    bookmarks: { controller: 'preupgrade_report_entries', url: '/bookmarks' },
  })),
  STATUS: { PENDING: 'PENDING', RESOLVED: 'RESOLVED', ERROR: 'ERROR' },
}));

jest.mock('foremanReact/Root/Context/ForemanContext', () => ({
  useForemanSettings: jest.fn(() => ({ perPage: 5 })),
}));

jest.mock('foremanReact/components/SearchBar', () => {
  const MockSearchBar = ({ onSearch, onChange }) => (
    <input
      data-testid="search-input"
      aria-label="Search preupgrade report entries"
      onChange={e => onChange && onChange(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter') onSearch(e.target.value);
      }}
    />
  );
  return MockSearchBar;
});

const mockJobId = 42;
const mockReportId = 999;
const mockJobData = {
  id: mockJobId,
  has_leapp_report: true,
};

const mockEntries = Array.from({ length: 12 }, (_, i) => ({
  id: i + 1,
  title: `Report Entry ${i + 1}`,
  hostname: 'example.com',
  host_id: 100 + i,
  severity: i === 0 ? 'high' : 'low',
  summary: `Summary for report entry ${i + 1}`,
  tags: i === 0 ? ['security', 'network'] : [],
  flags: i === 0 ? ['inhibitor'] : [],
  detail: {
    remediations:
      i === 0
        ? [{ type: 'command', context: ['echo', 'fix_command'] }]
        : i === 1
        ? [{ type: 'hint', context: 'Do something manually' }]
        : null,
    external:
      i === 0 ? [{ url: 'http://example.com', title: 'External Link' }] : [],
  },
}));

describe('PreupgradeReportsTable', () => {

  beforeEach(() => {
    jest.clearAllMocks();

    APIActions.get.mockImplementation(({ key, handleSuccess }) => {
      return () => {
        if (key.includes('GET_LEAPP_REPORT_LIST')) {
          handleSuccess({ results: [{ id: mockReportId }] });
        }
        if (key.includes('GET_LEAPP_REPORT_ENTRIES')) {
          handleSuccess({
            id: mockReportId,
            results: mockEntries,
            total: mockEntries.length,
            subtotal: mockEntries.length,
          });
        }
        if (key.includes('GET_FIXABLE_COUNT')) {
          handleSuccess({ total: 1, subtotal: 1 });
        }
        return { type: 'MOCK_API_SUCCESS' };
      };
    });

    APIActions.post.mockImplementation(() => () => ({ type: 'MOCK_API_POST' }));
  });

  afterEach(() => {
    cleanup();
  });

  const renderComponent = (data = mockJobData) => {
    const store = configureStore({
      reducer: mockReducer,
    });
    return render(
      <Provider store={store}>
        <PreupgradeReportsTable data={data} />
      </Provider>
    );
  };

  const expandSection = () => {
    fireEvent.click(screen.getByText('Leapp preupgrade report'));
  };

  const waitForTable = () =>
    waitFor(() => screen.getByText('Report Entry 1', { selector: 'td' }));

  it('loads entries for the whole job invocation when multiple preupgrade reports exist', async () => {
    const host2Entry = {
      id: 501,
      title: 'Host 2 Issue',
      hostname: 'host2.example.com',
      host_id: 202,
      severity: 'medium',
      detail: {},
    };

    APIActions.get.mockImplementation(({ key, handleSuccess, params }) => {
      return () => {
        if (key.includes('GET_LEAPP_REPORT_LIST')) {
          handleSuccess({ results: [{ id: 1 }, { id: 2 }] });
        }
        if (key.includes('GET_LEAPP_REPORT_ENTRIES')) {
          expect(params.job_invocation_id).toBe(mockJobId);
          expect(params.search).toBeUndefined();
          handleSuccess({
            results: [host2Entry, ...mockEntries],
            subtotal: mockEntries.length + 1,
          });
        }
        return { type: 'MOCK_API_SUCCESS' };
      };
    });

    renderComponent();
    expandSection();
    await waitFor(() =>
      expect(
        screen.getByText('Host 2 Issue', { selector: 'td' })
      ).toBeInTheDocument()
    );
  });

  it('renders data', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    expect(
      screen.getByText('Report Entry 1', { selector: 'td' })
    ).toBeInTheDocument();
  });

  it('does not render anything for non-Leapp jobs', () => {
    renderComponent({ id: 55, has_leapp_report: false });
    expect(
      screen.queryByText('Leapp preupgrade report')
    ).not.toBeInTheDocument();
  });

  it('renders when has_leapp_report is true (e.g. remediation jobs)', async () => {
    renderComponent({
      id: mockJobId,
      has_leapp_report: true,
    });
    expandSection();
    await waitForTable();
    expect(
      screen.getByText('Report Entry 1', { selector: 'td' })
    ).toBeInTheDocument();
  });

  it('refetches when status_label transitions (e.g. Running → Succeeded)', async () => {
    const store = configureStore({
      reducer: mockReducer,
    });
    const { rerender } = render(
      <Provider store={store}>
        <PreupgradeReportsTable
          data={{ ...mockJobData, status_label: 'Running' }}
        />
      </Provider>
    );
    expandSection();
    await waitForTable();

    const callCountAfterFirstFetch = APIActions.get.mock.calls.length;

    rerender(
      <Provider store={store}>
        <PreupgradeReportsTable
          data={{ ...mockJobData, status_label: 'Succeeded' }}
        />
      </Provider>
    );

    await waitFor(() =>
      expect(APIActions.get.mock.calls.length).toBeGreaterThan(
        callCountAfterFirstFetch
      )
    );
    expect(
      screen.getByText('Report Entry 1', { selector: 'td' })
    ).toBeInTheDocument();
  });

  it('does not refetch on collapse/re-expand when status_label is unchanged', async () => {
    renderComponent({ ...mockJobData, status_label: 'Succeeded' });
    expandSection();
    await waitForTable();

    const callCountAfterFirstFetch = APIActions.get.mock.calls.length;

    fireEvent.click(screen.getByText('Leapp preupgrade report')); // collapse
    fireEvent.click(screen.getByText('Leapp preupgrade report')); // re-expand

    expect(APIActions.get.mock.calls.length).toBe(callCountAfterFirstFetch);
  });

  it('renders empty state message when no issues found', async () => {
    APIActions.get.mockImplementation(({ key, handleSuccess }) => {
      return () => {
        if (key.includes('GET_LEAPP_REPORT_LIST'))
          handleSuccess({ results: [{ id: mockReportId }] });
        if (key.includes('GET_LEAPP_REPORT_ENTRIES'))
          handleSuccess({
            id: mockReportId,
            results: [],
            total: 0,
            subtotal: 0,
          });
        return { type: 'EMPTY' };
      };
    });
    renderComponent();
    expandSection();
    await waitFor(() =>
      expect(
        screen.getByText('The preupgrade report shows no issues.')
      ).toBeInTheDocument()
    );
  });

  it('expands a row and shows details', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    fireEvent.click(screen.getAllByLabelText('Details')[0]);
    expect(
      await screen.findByText('Summary for report entry 1')
    ).toBeInTheDocument();
  });

  it('expands all rows when expand-all is clicked', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    fireEvent.click(screen.getByLabelText('Expand all rows'));
    expect(
      await screen.findByText('Summary for report entry 1')
    ).toBeInTheDocument();
    expect(
      await screen.findByText('Summary for report entry 5')
    ).toBeInTheDocument();
  });

  it('collapses all rows when expand-all is clicked a second time', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    const expandAllButton = screen.getByLabelText('Expand all rows');
    fireEvent.click(expandAllButton); // expand
    await screen.findByText('Summary for report entry 1');
    fireEvent.click(expandAllButton); // collapse

    await waitFor(() => {
      expect(
        screen.queryByText('Summary for report entry 1')
      ).not.toBeInTheDocument();
    });
  });

  it('calls the show endpoint with search param', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    const input = screen.getByTestId('search-input');
    fireEvent.change(input, { target: { value: 'title = Report' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      const calls = APIActions.get.mock.calls
        .flat()
        .filter(
          arg =>
            arg?.key?.includes('GET_LEAPP_REPORT_ENTRIES') &&
            arg?.params?.search
        );
      expect(calls.length).toBeGreaterThan(0);
      expect(calls[0].params.search).toBe('title = Report');
    });
  });

  it('calls the endpoint with sort parameters when a column header is clicked', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    const titleSortButton = screen.getByRole('button', { name: /Title/i });
    fireEvent.click(titleSortButton);

    await waitFor(() => {
      const calls = APIActions.get.mock.calls
        .flat()
        .filter(
          arg =>
            arg?.key?.includes('GET_LEAPP_REPORT_ENTRIES') && arg?.params?.order
        );
      const lastCall = calls[calls.length - 1];
      expect(lastCall.params.order).toContain('title');
    });
  });

  it('paginates to the next page', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    fireEvent.click(screen.getAllByLabelText('Go to next page')[0]);
    await waitFor(() => screen.getByText('Report Entry 6', { selector: 'td' }));
    expect(
      screen.getByText('Report Entry 10', { selector: 'td' })
    ).toBeInTheDocument();
  });

  it('changes perPage limit to 10', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    fireEvent.click(screen.getAllByLabelText('Items per page')[0]);
    fireEvent.click(screen.getAllByText('10 per page')[0]);
    await waitFor(() =>
      expect(
        screen.getByText('Report Entry 10', { selector: 'td' })
      ).toBeInTheDocument()
    );
  });

  it('displays correct inhibitor status based on flags', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    const row1 = screen
      .getByText('Report Entry 1', { selector: 'td' })
      .closest('tr');
    expect(
      within(row1.querySelector('td[data-label="Inhibitor?"]')).getByText('Yes')
    ).toBeInTheDocument();

    const row2 = screen
      .getByText('Report Entry 2', { selector: 'td' })
      .closest('tr');
    expect(
      within(row2.querySelector('td[data-label="Inhibitor?"]')).getByText('No')
    ).toBeInTheDocument();
  });

  it('shows Has Remediation? Yes for any remediation type, not only command', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    const row1 = screen
      .getByText('Report Entry 1', { selector: 'td' })
      .closest('tr');
    expect(
      within(row1.querySelector('td[data-label="Has Remediation?"]')).getByText(
        'Yes'
      )
    ).toBeInTheDocument();

    const row2 = screen
      .getByText('Report Entry 2', { selector: 'td' })
      .closest('tr');
    expect(
      within(row2.querySelector('td[data-label="Has Remediation?"]')).getByText(
        'Yes'
      )
    ).toBeInTheDocument();

    const row3 = screen
      .getByText('Report Entry 3', { selector: 'td' })
      .closest('tr');
    expect(
      within(row3.querySelector('td[data-label="Has Remediation?"]')).getByText(
        'No'
      )
    ).toBeInTheDocument();
  });

  it('renders Fix Selected button disabled initially', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    expect(screen.getByRole('button', { name: 'Fix Selected' })).toBeDisabled();
  });

  it('enables Fix Selected after selecting a fixable (command) row', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    // checkboxes[0] = SelectAll, checkboxes[1] = entry id=1 (command remediation)
    fireEvent.click(screen.getAllByRole('checkbox')[1]);

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Fix Selected' })
      ).not.toBeDisabled()
    );
  });

  it('Fix Selected dispatches bulk_remediate with fixable entry ids', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    fireEvent.click(screen.getAllByRole('checkbox')[1]); // select entry id=1 (host_id=100)

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Fix Selected' })
      ).not.toBeDisabled()
    );

    fireEvent.click(screen.getByRole('button', { name: 'Fix Selected' }));

    expect(APIActions.post).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringContaining('/bulk_remediate'),
        params: {
          job_invocation_id: mockJobId,
          ids: [1],
        },
      })
    );
  });

  it('hint-only row checkbox is disabled and does not enable Fix Selected', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    // checkboxes[2] = entry id=2, which has hint-only remediation — must be disabled
    const hintCheckbox = screen.getAllByRole('checkbox')[2];

    expect(hintCheckbox).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Fix Selected' })).toBeDisabled();
  });

  it('disables Fix Selected when selecting all on page with no fixable entries', async () => {
    APIActions.get.mockImplementation(({ key, handleSuccess }) => {
      return () => {
        if (key.includes('GET_LEAPP_REPORT_LIST')) {
          handleSuccess({ results: [{ id: mockReportId }] });
        }
        if (key.includes('GET_LEAPP_REPORT_ENTRIES')) {
          handleSuccess({
            id: mockReportId,
            results: [
              {
                id: 999,
                title: 'Non-fixable Entry',
                hostname: 'test.com',
                host_id: 200,
                severity: 'low',
                summary: 'This has no command remediation',
                detail: {
                  remediations: [{ type: 'hint', context: 'Manual fix only' }],
                },
              },
            ],
            total: 1,
            subtotal: 1,
          });
        }
        if (key.includes('GET_FIXABLE_COUNT')) {
          // No fixable entries in this test
          handleSuccess({ total: 0, subtotal: 0 });
        }
        return { type: 'MOCK_API_SUCCESS' };
      };
    });

    renderComponent();
    expandSection();
    await waitFor(() =>
      screen.getByText('Non-fixable Entry', { selector: 'td' })
    );

    fireEvent.click(screen.getByLabelText('Select all'));
    expect(screen.getByRole('button', { name: 'Fix Selected' })).toBeDisabled();
  });

  it('renders Run Upgrade button enabled when entries are present', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    expect(
      screen.getByRole('button', { name: 'Run Upgrade' })
    ).not.toBeDisabled();
  });

  it('Run Upgrade dispatches APIActions.post with correct feature and all host_ids', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    fireEvent.click(screen.getByRole('button', { name: 'Run Upgrade' }));

    expect(APIActions.post).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringContaining('/api/job_invocations'),
        params: {
          job_invocation: {
            feature: 'leapp_upgrade',
            host_ids: expect.arrayContaining([100, 101, 102]),
          },
        },
      })
    );
    const callParams = APIActions.post.mock.calls[0][0].params.job_invocation;
    expect(callParams.inputs).toBeUndefined();
  });

  it('renders toolbar buttons as disabled when report has no entries', async () => {
    APIActions.get.mockImplementation(({ key, handleSuccess }) => {
      return () => {
        if (key.includes('GET_LEAPP_REPORT_LIST'))
          handleSuccess({ results: [{ id: mockReportId }] });
        if (key.includes('GET_LEAPP_REPORT_ENTRIES'))
          handleSuccess({
            id: mockReportId,
            results: [],
            total: 0,
            subtotal: 0,
          });
        return { type: 'EMPTY' };
      };
    });
    renderComponent();
    expandSection();
    await waitFor(() =>
      screen.getByText('The preupgrade report shows no issues.')
    );

    expect(screen.getByRole('button', { name: 'Fix Selected' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Run Upgrade' })).toBeDisabled();
  });

  it('renders the SelectAll checkbox', async () => {
    renderComponent();
    expandSection();
    await waitForTable();
    expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(0);
  });

  it('selecting all fixable rows enables Fix Selected', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    fireEvent.click(screen.getByLabelText('Select all'));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Fix Selected' })
      ).not.toBeDisabled()
    );
  });

  it('dispatches bulk_remediate API call when Fix Selected is clicked for all pages', async () => {
    renderComponent();
    expandSection();
    await waitForTable();

    fireEvent.click(screen.getByLabelText('Select all'));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Fix Selected' })
      ).not.toBeDisabled()
    );
    fireEvent.click(screen.getByRole('button', { name: 'Fix Selected' }));

    expect(APIActions.post).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringContaining('/bulk_remediate'),
        params: {
          job_invocation_id: mockJobId,
          excluded_ids: [],
        },
      })
    );
  });

  it('keeps Fix Selected enabled on page 1 when select-all is active but fixable rows are only on later pages', async () => {
    const entriesFixableOnLaterPages = mockEntries.map((entry, index) => {
      if (index < 5) {
        return {
          ...entry,
          detail: {
            ...entry.detail,
            remediations:
              index === 1
                ? [{ type: 'hint', context: 'Manual fix only' }]
                : null,
          },
        };
      }

      if (index === 5) {
        return {
          ...entry,
          detail: {
            remediations: [{ type: 'command', context: ['echo', 'fix'] }],
          },
        };
      }

      return {
        ...entry,
        detail: { ...entry.detail, remediations: null },
      };
    });

    const fixableEntryCount = entriesFixableOnLaterPages.filter(entry =>
      entry.detail?.remediations?.some(r => r.type === 'command')
    ).length;

    APIActions.get.mockImplementation(({ key, handleSuccess, params }) => {
      return () => {
        if (key.includes('GET_LEAPP_REPORT_LIST')) {
          handleSuccess({ results: [{ id: mockReportId }] });
        }
        if (key.includes('GET_LEAPP_REPORT_ENTRIES')) {
          const page = Number(params?.page ?? 1);
          const perPage = Number(params?.per_page ?? 5);
          const start = (page - 1) * perPage;
          const results = entriesFixableOnLaterPages.slice(start, start + perPage);
          handleSuccess({
            id: mockReportId,
            results,
            total: entriesFixableOnLaterPages.length,
            subtotal: entriesFixableOnLaterPages.length,
          });
        }
        if (key.includes('GET_FIXABLE_COUNT')) {
          handleSuccess({
            total: fixableEntryCount,
            subtotal: fixableEntryCount,
          });
        }
        return { type: 'MOCK_API_SUCCESS' };
      };
    });

    renderComponent();
    expandSection();
    await waitFor(() =>
      screen.getByText('Report Entry 1', { selector: 'td' })
    );

    fireEvent.click(screen.getByLabelText('Select all'));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Fix Selected' })
      ).not.toBeDisabled()
    );
  });

  it('fetches fixable count on demand when Select All is clicked', async () => {
    let fixableCountFetched = false;

    APIActions.get.mockImplementation(({ key, handleSuccess, params }) => {
      return () => {
        if (key.includes('GET_LEAPP_REPORT_LIST')) {
          handleSuccess({ results: [{ id: mockReportId }] });
        }
        if (key.includes('GET_LEAPP_REPORT_ENTRIES')) {
          handleSuccess({
            id: mockReportId,
            results: mockEntries,
            total: mockEntries.length,
            subtotal: mockEntries.length,
          });
        }
        if (key.includes('GET_FIXABLE_COUNT')) {
          fixableCountFetched = true;
          expect(params.search).toBe('fix_type = command');
          expect(params.per_page).toBe(0);
          handleSuccess({ total: 1, subtotal: 1 });
        }
        return { type: 'MOCK_API_SUCCESS' };
      };
    });

    renderComponent();
    expandSection();
    await waitForTable();

    fireEvent.click(screen.getByLabelText('Select all'));

    await waitFor(() => {
      expect(fixableCountFetched).toBe(true);
    });
  });
});
