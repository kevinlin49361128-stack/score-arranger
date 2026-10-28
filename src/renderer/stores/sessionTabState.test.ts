import { beforeEach, describe, expect, it } from 'vitest';
import { useSessionStore as store } from './sessionStore';
import type { ArrangementIssue, ArrangementResult } from '@shared/types';
const issue: ArrangementIssue = { part_id:'violin', measure:3, voice_id:1, event_index:0, severity:'warning', code:'parallel_octaves', params:{}, difficulty:0, suggestions:[] };
const result: ArrangementResult = { arrangement_id:'test', name:'test', source_id:'source', players:[], assignments:[], target_musicxml:'<score/>', issues:[issue] };
describe('per-tab derived score state', () => {
  beforeEach(() => store.setState({ tabs:[],activeTabId:null }));
  it('preserves issue evidence and mode across new, switch and close', () => {
    const first=store.getState().newTab();
    store.setState({sourcePath:'first.xml', targetMusicXML:'<score/>', arrangement:result, arrangementIssues:[issue], mode:'refine'});
    const second=store.getState().newTab();
    expect(store.getState().arrangementIssues).toEqual([]);
    expect(store.getState().arrangement).toBeNull();
    store.getState().switchTab(first);
    expect(store.getState().arrangementIssues).toEqual([issue]);
    expect(store.getState().arrangement).toBe(result);
    expect(store.getState().mode).toBe('refine');
    store.getState().switchTab(second);
    expect(store.getState().arrangementIssues).toEqual([]);
    store.getState().closeTab(second);
    expect(store.getState().arrangementIssues).toEqual([issue]);
    expect(store.getState().arrangement).toBe(result);
  });
  it('snapshot and subsequent updates do not resurrect old issues', () => {
    const first=store.getState().newTab();
    store.setState({ arrangement:result, arrangementIssues:[issue] });
    store.getState().snapshotToTab();
    expect(store.getState().tabs.find(t=>t.id===first)?.arrangementIssues).toEqual([issue]);
    store.setState({ arrangementIssues:[] });
    store.getState().newTab(); store.getState().switchTab(first);
    expect(store.getState().arrangementIssues).toEqual([]);
  });
});
