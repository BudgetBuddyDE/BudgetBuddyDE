import {describe, expect, it, vi} from 'vite-plus/test';
import {fireEvent, render, screen} from '@/test/testing-library';

import {FilterButton} from './FilterButton';

describe('FilterButton', () => {
  it('renders an icon button', () => {
    render(<FilterButton />);
    expect(screen.getByRole('button')).toBeInTheDocument();
  });

  it('calls onClick when clicked', () => {
    const onClick = vi.fn();
    render(<FilterButton onClick={onClick} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('shows "Filters active" tooltip text when isActive is true', () => {
    render(<FilterButton isActive />);
    expect(screen.getByRole('button', {name: 'Filters active'})).toBeInTheDocument();
  });

  it('does not throw when onClick is not provided', () => {
    expect(() => {
      const {unmount} = render(<FilterButton />);
      fireEvent.click(screen.getByRole('button'));
      unmount();
    }).not.toThrow();
  });
});
