import type {TReportArchive} from '@budgetbuddyde/api/reports';
import {createAsyncThunk, createSlice} from '@reduxjs/toolkit';
import {apiClient} from '@/apiClient';

export const loadArchive = createAsyncThunk('reports/load', async (before?: string) => {
  const [result, error] = await apiClient.backend.reports.list(before);
  if (error) throw new Error('Report archive unavailable');
  return result.data;
});
type State = {archive?: TReportArchive; request?: string; failed: boolean};
const initialState: State = {failed: false};
export const reportSlice = createSlice({
  name: 'reports',
  initialState,
  reducers: {clearArchive: () => initialState},
  extraReducers: builder =>
    builder
      .addCase(loadArchive.pending, (state, action) => {
        state.request = action.meta.requestId;
        state.failed = false;
      })
      .addCase(loadArchive.fulfilled, (state, action) => {
        if (state.request !== action.meta.requestId) return;
        state.archive = action.payload;
        state.request = undefined;
      })
      .addCase(loadArchive.rejected, (state, action) => {
        if (state.request !== action.meta.requestId) return;
        state.failed = true;
        state.request = undefined;
        state.archive = undefined;
      }),
});
export const {clearArchive} = reportSlice.actions;
