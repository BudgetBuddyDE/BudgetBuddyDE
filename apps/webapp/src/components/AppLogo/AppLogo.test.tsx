import {render, screen} from '@testing-library/react';
import {describe, expect, it} from 'vite-plus/test';

import {AppLogo} from './AppLogo';

describe('AppLogo', () => {
  it('renders an image with the correct alt text', () => {
    render(<AppLogo />);
    expect(screen.getByAltText('BudgetBuddy Logo')).toBeInTheDocument();
  });

  it('renders the logo suited to the active color scheme', () => {
    render(<AppLogo />);
    expect(screen.getByAltText('BudgetBuddy Logo')).toHaveAttribute('src', '/mobile-logo-light.svg');
  });

  it('forwards additional image props', () => {
    render(<AppLogo data-testid="app-logo" />);
    expect(screen.getByTestId('app-logo')).toBeInTheDocument();
  });
});
