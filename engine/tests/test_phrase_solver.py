import importlib.util
import pytest
from core.phrase_solver import Choice,PhraseTask,solve

def tasks():return [PhraseTask("melody",1,4,(Choice("violin",0),Choice("piano",5))),PhraseTask("countermelody",2,3,(Choice("violin",1),Choice("piano",2)))]

def test_no_midphrase_switch_or_overlap_double_assignment():
    result=solve(tasks(),backend="exhaustive")
    assert result["cost"]==2
    assert result["proposal"]==[{"phrase_id":"melody","player":"violin"},{"phrase_id":"countermelody","player":"piano"}]

def test_infeasible_does_not_produce_invalid_proposal():
    assert solve([PhraseTask("a",1,2,(Choice("v",0),)),PhraseTask("b",1,2,(Choice("v",0),))],backend="exhaustive")["status"]=="INFEASIBLE"

def test_cp_sat_matches_independent_enumeration():
    if importlib.util.find_spec("ortools") is None:pytest.skip("未在核心環境安裝可選 OR-Tools")
    assert solve(tasks())["cost"]==solve(tasks(),backend="exhaustive")["cost"]
