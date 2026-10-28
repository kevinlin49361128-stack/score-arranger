import {expect,it} from 'vitest';
import {complete,sessionConditionIssues,pairSessions,readSessions,saveSession,sessionRows,strings,type TestSession} from './sessions';
import type {Measurement} from './storage';
const records=strings.map(s=>({id:s,string:s,pitch:'F#5',tuningHz:440})) as Measurement[];
const session:TestSession={id:'first',label:'test',created:'now',takes:{E:'E',A:'A',D:'D',G:'G'}};
function storage(){const data=new Map<string,string>();return {getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);}};}
it('legacy records are never automatically grouped',()=>{expect(readSessions(storage())).toEqual([]);expect(complete(undefined,records)).toBe(false);});
it('preserves incomplete sessions on reload without filling other strings',()=>{const db=storage();saveSession(db,{...session,takes:{E:'E'}});const loaded=readSessions(db)[0];expect(complete(loaded,records)).toBe(false);expect(sessionRows(loaded,records).filter(Boolean)).toHaveLength(1);});
it('rejects cross-string IDs and absent records',()=>{expect(complete({...session,takes:{...session.takes,E:'G'}},records)).toBe(false);expect(complete(session,records.slice(1))).toBe(false);});
it('pairs by string, not dates or ordering; checks reference pitch',()=>{expect(pairSessions(session,session,[...records].reverse()).every(p=>p.compatible)).toBe(false);const other={...session,id:'second',takes:{...session.takes,E:'new'}};const all=[...records,{...records[0],id:'new',tuningHz:415}];expect(pairSessions(session,other,all)[0].compatible).toBe(false);});
it('rerecord revision preserves original and refuses overwrite',()=>{const db=storage();saveSession(db,session);saveSession(db,{...session,id:'revision',takes:{...session.takes,E:'new'}});expect(readSessions(db)[0].takes.E).toBe('E');expect(()=>saveSession(db,{...session,label:'changed'})).toThrow();});
it('cancelled draft has no storage side effects',()=>{const db=storage();saveSession(db,session);const draft={...session,takes:{E:'new'}};expect(draft.takes.E).toBe('new');expect(readSessions(db)).toEqual([session]);});
it('corrupt storage fails closed without overwriting data',()=>{const db=storage();db.setItem('score-arranger.timbre.sessions.v1','invalid');expect(()=>saveSession(db,{...session,label:'changed'})).toThrow();expect(db.getItem('score-arranger.timbre.sessions.v1')).toBe('invalid');});

it('rejects empty sessions rather than saving phantom recordings',()=>{expect(()=>saveSession(storage(),{...session,takes:{}})).toThrow();});
it('reports mixed A4 and unknown conditions without manufacturing calibration',()=>{
 const rows=records.map((r,i)=>({...r,tuningHz:i===0?415:440,profile:{instrument:'violin',bow:'',microphone:'',distance:'',gain:'',room:'',strings:'',changed:''},metrics:{rmsDbfs:-20},dynamic:'mf',technique:'long'})) as Measurement[];
 expect(sessionConditionIssues(session,rows).join()).toContain('不同 A4');
 expect(sessionConditionIssues(session,rows).join()).toContain('未知');
});
it('rejects duplicate IDs and malformed takes without mutation',()=>{const db=storage();db.setItem('score-arranger.timbre.sessions.v1',JSON.stringify([session,session]));expect(()=>readSessions(db)).toThrow();db.setItem('score-arranger.timbre.sessions.v1',JSON.stringify([{...session,takes:[]} ]));expect(()=>readSessions(db)).toThrow();});

import {comparisonIssues} from './sessions';
function independent(){
 const profile={instrument:'violin',bow:'bow',microphone:'mic',distance:'1m',gain:'fixed',room:'room',strings:'set',changed:''};
 const rows=['a','b'].flatMap(prefix=>strings.map(s=>({id:prefix+s,string:s,pitch:'F#5',tuningHz:440,profile:{...profile},metrics:{rmsDbfs:-20},dynamic:'mf',technique:'long',notes:''}))) as Measurement[];
 const make=(prefix:string):TestSession=>({id:prefix,created:'now',label:prefix,takes:Object.fromEntries(strings.map(s=>[s,prefix+s]))});
 return {rows,a:make('a'),b:make('b')};
}
it('allows complete independent same-condition pairs after storage reload',()=>{const {rows,a,b}=independent(),db=storage();saveSession(db,a);saveSession(db,b);const loaded=readSessions(db);expect(comparisonIssues(loaded[0],loaded[1],rows)).toEqual([]);});
it('blocks every partial overlap subset rather than treating revisions as fresh recordings',()=>{
 for(let mask=1;mask<16;mask++){const {rows,a,b}=independent();strings.forEach((s,i)=>{if(mask&(1<<i))b.takes[s]=a.takes[s];});expect(comparisonIssues(a,b,rows).some(x=>x.includes('沿用'))).toBe(true);}
});
it('deleted or ambiguously duplicated source IDs cannot silently resolve to another take',()=>{const {rows,a,b}=independent();expect(comparisonIssues(a,b,rows.slice(1)).join()).toContain('缺少');expect(comparisonIssues(a,b,[...rows,{...rows[0]}]).join()).toContain('缺少');});
it('blocks each cross-session microphone/gain/distance change even when internally consistent',()=>{
 for(const key of ['microphone','gain','distance','room','bow'] as const){const {rows,a,b}=independent();rows.slice(4).forEach(r=>{r.profile[key]='different';});expect(comparisonIssues(a,b,rows).join()).toContain('兩次錄音或演奏條件不同');}
});
it('checks all 415/440/442 pairings, retains missing legacy A4 as 440',()=>{
 for(const left of [415,440,442])for(const right of [415,440,442]){const {rows,a,b}=independent();rows.forEach((r,i)=>{r.tuningHz=i<4?left:right;});expect(comparisonIssues(a,b,rows).length===0).toBe(left===right);}
 const {rows,a,b}=independent();rows.forEach(r=>{delete r.tuningHz;});expect(comparisonIssues(a,b,rows)).toEqual([]);
});
it('reports missing profile and missing metrics without throwing or approving',()=>{const {rows,a,b}=independent();delete (rows[0] as Partial<Measurement>).profile;delete (rows[0] as Partial<Measurement>).metrics;expect(comparisonIssues(a,b,rows).length).toBeGreaterThan(0);});
it('failed writes leave prior session metadata intact',()=>{const db=storage();saveSession(db,session);const before=JSON.stringify(readSessions(db));expect(()=>saveSession({...db,setItem:()=>{throw Error('quota');}},{...session,id:'next'})).toThrow('quota');expect(JSON.stringify(readSessions(db))).toBe(before);});

it('acknowledges identical committed session retries without writing again',()=>{const db=storage();saveSession(db,session);const before=db.getItem('score-arranger.timbre.sessions.v1');saveSession({...db,setItem:()=>{throw Error('must not rewrite');}}, {...session,takes:{...session.takes}});expect(db.getItem('score-arranger.timbre.sessions.v1')).toBe(before);expect(readSessions(db)).toHaveLength(1);});
it('refuses changed sources under a committed session id',()=>{const db=storage();saveSession(db,session);expect(()=>saveSession(db,{...session,takes:{...session.takes,E:'other'}})).toThrow('不能覆寫');expect(readSessions(db)).toEqual([session]);});
