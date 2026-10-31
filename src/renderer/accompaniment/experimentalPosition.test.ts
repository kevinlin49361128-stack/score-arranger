import {describe,it,expect} from "vitest";
import {experimentalCursorVisible,experimentalPosition} from "./experimentalPosition";
import {scorePositionVisible} from "../utils/scoreCursor";
import type {SessionSnapshot} from "./session";
describe("experimental stand ownership",()=>{
 const snap=(status:string,quarter=3)=>({status,quarter,confidence:.8} as SessionSnapshot);
 it("does not let idle sibling or mount effects erase the active estimate",()=>{
  expect(experimentalPosition(null,"mic",null,false)).toBeNull();
  const file=experimentalPosition(null,"file",snap("tracking"),true);
  expect(experimentalPosition(file,"mic",null,false)).toBe(file);
 });
 it("retains exact last position after stop without a moving cursor",()=>{
  const stopped=experimentalPosition(experimentalPosition(null,"file",snap("tracking"),true),"file",snap("tracking"),false)!;
  expect(stopped.snapshot?.quarter).toBe(3);
  expect(scorePositionVisible(stopped.busy,stopped.snapshot?.status,0)).toBe(false);
 });
 it("new producer replaces old position; coast, recovery and hold do not light notes",()=>{
  const old=experimentalPosition(null,"file",snap("tracking",10),true);
  const next=experimentalPosition(old,"mic",null,true)!;
  expect(next.snapshot).toBeNull();
  for(const status of ["coast","recovering","hold","ended"])
   expect(scorePositionVisible(true,status,0)).toBe(false);
 });
});

it("requires finite, confident evidence even if producer labels a state tracking",()=>{
 for(const [quarter,confidence] of [[3,.2],[NaN,.9],[3,NaN]]) expect(experimentalCursorVisible({source:"file",busy:true,snapshot:{status:"tracking",quarter,confidence} as SessionSnapshot})).toBe(false);
 expect(experimentalCursorVisible({source:"mic",busy:true,snapshot:{status:"tracking",quarter:3,confidence:.8} as SessionSnapshot})).toBe(true);
});

import {experimentalStatus,experimentalRecoveryHint} from './experimentalPosition';
it('active uncertain input is never described as stopped and has a recovery action',()=>{
 const value={source:'mic' as const,busy:true,snapshot:{status:'recovering',quarter:2,confidence:0} as SessionSnapshot};
 expect(experimentalStatus(value)).toContain('定位未確認');expect(experimentalStatus(value)).not.toContain('已停止');expect(experimentalRecoveryHint(value)).toContain('先停止');
});
it('stopped and opening input give distinct next steps',()=>{
 expect(experimentalStatus({source:'mic',busy:true,snapshot:null})).toBe('準備輸入');
 const value={source:'mic' as const,busy:false,snapshot:{status:'tracking',quarter:2,confidence:.9} as SessionSnapshot};
 expect(experimentalStatus(value)).toContain('已停止');expect(experimentalRecoveryHint(value)).toContain('設定起點並重試');expect(experimentalCursorVisible(value)).toBe(false);
});
