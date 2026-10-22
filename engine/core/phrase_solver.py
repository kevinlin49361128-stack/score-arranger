"""Opt-in phrase assignment experiment. Candidates must pass the existing validator first.

Input contains one variable per complete phrase, never one variable per note.
Output is a proposal only; it does not mutate a score or bypass directed repair.
"""
from __future__ import annotations
from dataclasses import dataclass
from itertools import product
from typing import Any

@dataclass(frozen=True)
class Choice:
    player: str
    cost: int

@dataclass(frozen=True)
class PhraseTask:
    phrase_id: str
    start: int
    end: int
    choices: tuple[Choice, ...]

def validate(tasks: list[PhraseTask]) -> None:
    if not tasks or len(tasks)>64 or len({t.phrase_id for t in tasks})!=len(tasks):
        raise ValueError("請提供 1–64 個不同樂句")
    for task in tasks:
        if task.end<task.start or not task.choices or len(task.choices)>16:
            raise ValueError("樂句區間或已驗證候選無效")
        if any(not c.player or type(c.cost) is not int or abs(c.cost)>100000 for c in task.choices):
            raise ValueError("候選須有演奏者及範圍內的整數代價")

def compatible(a: PhraseTask, ca: Choice, b: PhraseTask, cb: Choice) -> bool:
    return a.end<b.start or b.end<a.start or ca.player!=cb.player

def solve(tasks: list[PhraseTask], *, backend: str="cp-sat") -> dict[str, Any]:
    validate(tasks)
    if backend=="exhaustive":
        count=1
        for task in tasks:count*=len(task.choices)
        if count>100000:raise ValueError("驗證基準僅供小型案例，組合數過多")
        feasible=[selection for selection in product(*(t.choices for t in tasks))
                  if all(compatible(tasks[i],selection[i],tasks[j],selection[j]) for i in range(len(tasks)) for j in range(i))]
        if not feasible:return {"status":"INFEASIBLE","backend":backend,"proposal":[]}
        best=min(feasible,key=lambda x:sum(c.cost for c in x))
    elif backend=="cp-sat":
        try:
            from ortools.sat.python import cp_model
        except ImportError as error:
            raise RuntimeError("CP-SAT 實驗需要獨立安裝 OR-Tools；主程式不會自動下載。") from error
        model=cp_model.CpModel()
        variables=[[model.new_bool_var(f"{i}-{j}") for j in range(len(t.choices))] for i,t in enumerate(tasks)]
        for row in variables:model.add_exactly_one(row)
        for i,a in enumerate(tasks):
            for j,b in enumerate(tasks[:i]):
                for ai,ca in enumerate(a.choices):
                    for bi,cb in enumerate(b.choices):
                        if not compatible(a,ca,b,cb):model.add(variables[i][ai]+variables[j][bi]<=1)
        model.minimize(sum(v*c.cost for row,t in zip(variables,tasks) for v,c in zip(row,t.choices)))
        solver=cp_model.CpSolver();solver.parameters.max_time_in_seconds=3;solver.parameters.num_search_workers=1
        status=solver.solve(model)
        if status not in (cp_model.OPTIMAL,cp_model.FEASIBLE):return {"status":solver.status_name(status),"backend":backend,"proposal":[]}
        best=tuple(next(c for v,c in zip(row,t.choices) if solver.value(v)) for row,t in zip(variables,tasks))
        return {"status":solver.status_name(status),"backend":backend,"cost":sum(c.cost for c in best),"proposal":[{"phrase_id":t.phrase_id,"player":c.player} for t,c in zip(tasks,best)]}
    else:raise ValueError("未知求解器")
    return {"status":"OPTIMAL","backend":backend,"cost":sum(c.cost for c in best),"proposal":[{"phrase_id":t.phrase_id,"player":c.player} for t,c in zip(tasks,best)]}
