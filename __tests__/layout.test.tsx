import { render, screen, waitFor } from '@testing-library/react';
import RootLayout from '@/app/layout';

jest.mock('@/components/providers/theme-provider', () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTheme: () => ({
    theme: 'dark',
    setTheme: jest.fn(),
  }),
}));
jest.mock('@/components/providers/query-provider', () => ({
  QueryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('@/components/providers/auth-provider', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('RootLayout', () => {
  const origFetch = global.fetch;

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ regions: [] }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = origFetch;
  });

  it('renders the brand header and navigation tabs', async () => {
    render(<RootLayout>{<div>Test</div>}</RootLayout>);
    await waitFor(() => {
      // Brand text is split across "POWERCAST " and <span>AI</span>
      const brand = screen.getByText(
        (_content, node) =>
          node?.tagName === 'SPAN' && node?.textContent?.trim() === 'POWERCAST AI'
      );
      expect(brand).toBeInTheDocument();
    });
    expect(screen.getByText('Plants')).toBeInTheDocument();
    expect(screen.getByText('Scenarios')).toBeInTheDocument();
    expect(screen.getByText('Forecasts')).toBeInTheDocument();
  });
});
