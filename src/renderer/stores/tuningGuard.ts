import { useEffect, useRef } from "react";
export const TUNING_REQUEST = "sa:request-tuning-change";
export function useTuningGuard(blocked: () => boolean): void {
 const latest = useRef(blocked); latest.current = blocked;
 useEffect(() => { const guard = (event: Event) => { if (latest.current()) event.preventDefault(); }; window.addEventListener(TUNING_REQUEST, guard); return () => window.removeEventListener(TUNING_REQUEST, guard); }, []);
}
