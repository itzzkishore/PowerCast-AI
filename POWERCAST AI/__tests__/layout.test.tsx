import { render, screen } from '@testing-library/react';
import RootLayout from '@/app/layout';

// Mock the providers to avoid complex context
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
  it('renders the page title', () => {
    render(<RootLayout>{<div>Test</div>}</RootLayout>);
    const title = screen.getByText(/Powercast AI/i);
    expect(title).toBeInTheDocument();
  });
});
