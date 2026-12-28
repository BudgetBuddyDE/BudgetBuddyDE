import {configureStore} from '@reduxjs/toolkit';
import {describe, expect, it, vi} from 'vite-plus/test';
import {createEntitySlice} from './createEntitySlice';

function setup() {
  const load = vi.fn().mockResolvedValue([{status: 200, data: ['old'], totalCount: 2}, null]);
  const {actions, reducer} = createEntitySlice('items', load);
  const store = configureStore({reducer: {items: reducer}});
  return {load, actions, dispatch: store.dispatch, state: () => store.getState().items};
}
describe('entity page requests', () => {
  it('retains the page after a failed filter and clears the error on retry', async () => {
    const {load, actions, dispatch, state} = setup();
    await dispatch(actions.getPage({page: 1, rowsPerPage: 1}));
    load
      .mockResolvedValueOnce([null, new Error('offline')])
      .mockResolvedValueOnce([{status: 200, data: ['new'], totalCount: 1}, null]);
    const pending = dispatch(actions.applyFilters({keyword: 'new'}));
    expect(state().status).toBe('loading');
    await pending;
    expect(state()).toMatchObject({
      status: 'failed',
      error: {message: 'offline'},
      currentPage: 1,
      data: ['old'],
      filter: {keyword: null},
    });
    await dispatch(actions.applyFilters({keyword: 'new'}));
    expect(state()).toMatchObject({
      status: 'idle',
      error: null,
      currentPage: 0,
      data: ['new'],
      filter: {keyword: 'new'},
    });
  });
  it('refreshes the normalized page after a negative request', async () => {
    const {load, actions, dispatch, state} = setup();
    await dispatch(actions.getPage({page: -1, rowsPerPage: 5}));
    await dispatch(actions.refresh());
    expect(load.mock.calls).toEqual([[{from: 0, to: 5}], [{from: 0, to: 5}]]);
    expect(state().currentPage).toBe(0);
  });
});
