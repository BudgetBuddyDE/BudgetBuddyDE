import {render, screen} from '@testing-library/react';
import {describe, expect, it} from 'vite-plus/test';

import {CircularProgress} from './CircularProgress';

describe('CircularProgress', () => {
  it('renders an MUI circular progress indicator', () => {
    render(<CircularProgress />);
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });
});
