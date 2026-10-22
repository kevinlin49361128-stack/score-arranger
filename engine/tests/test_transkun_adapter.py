from pathlib import Path
import pytest
from core.amt import transkun

def test_unconfigured_never_starts_or_downloads(monkeypatch,tmp_path):
    monkeypatch.setattr(transkun.shutil,"which",lambda _:None)
    for key in ["SCORE_ARRANGER_TRANSKUN","SCORE_ARRANGER_TRANSKUN_WEIGHT","SCORE_ARRANGER_TRANSKUN_CONF"]:monkeypatch.delenv(key,raising=False)
    assert not transkun.status()["available"]
    with pytest.raises(RuntimeError):transkun.transcribe(str(tmp_path/"audio.wav"))

def test_configured_adapter_uses_local_weights_and_keeps_midi(monkeypatch,tmp_path):
    from music21 import stream,note
    exe=tmp_path/"transkun";exe.write_text("stub");exe.chmod(0o700)
    weight=tmp_path/"model.pt";weight.write_bytes(b"fixture")
    config=tmp_path/"conf.json";config.write_text("{}")
    for key,path in [("SCORE_ARRANGER_TRANSKUN",exe),("SCORE_ARRANGER_TRANSKUN_WEIGHT",weight),("SCORE_ARRANGER_TRANSKUN_CONF",config)]:monkeypatch.setenv(key,str(path))
    audio=tmp_path/"audio.wav";audio.write_bytes(b"synthetic fixture")
    def process(command,log,cancel,timeout,env):
        assert command[-1]=="cpu" and str(weight) in command and env["HF_HUB_OFFLINE"]=="1"
        score=stream.Stream([note.Note("A4")]);score.write("midi",fp=command[2]);return 0
    monkeypatch.setattr(transkun,"run_process",process)
    out=transkun.transcribe(str(audio),str(tmp_path/"output"))
    assert Path(out).is_file() and (Path(out).parent/"original-transcription.mid").is_file()
