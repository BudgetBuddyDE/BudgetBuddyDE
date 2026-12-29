import {createTheme, ThemeProvider} from '@mui/material/styles';
import {render, screen} from '@testing-library/react';
import {describe, expect, it} from 'vite-plus/test';

import {FabContainer} from './FabContainer';

describe('FabContainer', () => {
  it('renders children', () => {
    render(
      <FabContainer>
        <button type="button">Action</button>
      </FabContainer>,
    );
    // FabContainer is hidden on desktop via CSS media query (display: none at md+),
    // so we query with hidden: true or use text query
    expect(screen.getByText('Action')).toBeInTheDocument();
  });

  it('renders without crashing when no children are provided', () => {
    const {container} = render(<FabContainer />);
    expect(container).not.toBeEmptyDOMElement();
  });

  it('renders multiple children', () => {
    render(
      <FabContainer>
        <button type="button">First</button>
        <button type="button">Second</button>
      </FabContainer>,
    );
    expect(screen.getByText('First')).toBeInTheDocument();
    expect(screen.getByText('Second')).toBeInTheDocument();
  });

  it('uses the FAB layer from the theme', () => {
    const theme = createTheme({zIndex: {fab: 1042}});
    const {container} = render(
      <ThemeProvider theme={theme}>
        <FabContainer>
          <button type="button">Action</button>
        </FabContainer>
      </ThemeProvider>,
    );

    const fabContainer = container.firstElementChild as HTMLElement;
    expect(getComputedStyle(fabContainer).zIndex).toBe('1042');
    expect(theme.zIndex.fab).toBeLessThan(theme.zIndex.modal);
  });
});
