"""Audiveris OMR 模組單元測試

由於 Audiveris 可能未安裝, 大部分測試走 mock; 真實 invoke 測試
標記為 skipif 未偵測到 Audiveris.
"""

from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from core.omr.audiveris import (
    AudiverisError,
    AudiverisStatus,
    _detect_audiveris_version,
    _find_audiveris,
    detect_audiveris,
    pdf_to_musicxml,
)


class TestDetect:
    @pytest.mark.parametrize("stdout,stderr,expected", [
        ("Audiveris\n- Version:      5.11.0\n- Java VM: OpenJDK 25.0.3", "", "5.11.0"),
        ("", "Audiveris 5.10.2\n", "5.10.2"),
        ("Audiveris 5.11.0-beta\n", "", "5.11.0-beta"),
        ("Audiveris\n- Java VM: OpenJDK 25.0.3\n", "", "unknown"),
    ])
    def test_version_output(self, stdout: str, stderr: str, expected: str) -> None:
        result = MagicMock(returncode=0, stdout=stdout, stderr=stderr)
        with patch("core.omr.audiveris.subprocess.run", return_value=result) as run:
            assert _detect_audiveris_version("/fake/audiveris") == expected
        assert run.call_args.args[0] == ["/fake/audiveris", "-version"]

    def test_version_failure_is_not_a_version(self) -> None:
        result = MagicMock(returncode=1, stdout="", stderr="Audiveris 5.11.0 failed")
        with patch("core.omr.audiveris.subprocess.run", return_value=result):
            assert _detect_audiveris_version("/fake/audiveris") is None

    def test_detect_returns_status_struct(self):
        s = detect_audiveris()
        assert isinstance(s, AudiverisStatus)
        # 至少回傳結構正確 — available 與 missing 互斥
        assert isinstance(s.available, bool)
        assert isinstance(s.missing, list)
        if s.available:
            assert s.missing == []
            assert s.audiveris_path is not None
            assert s.java_ok
        else:
            assert len(s.missing) >= 1

    def test_missing_audiveris_gives_install_hint(self):
        with patch("core.omr.audiveris._find_audiveris", return_value=None):
            s = detect_audiveris()
            assert not s.available
            assert "audiveris" in s.missing
            assert "audiveris" in s.install_hints
            # 提示訊息至少包含下載 URL 或 brew 字樣
            text = s.install_hints["audiveris"].lower()
            assert "audiveris" in text or "brew" in text or "github" in text

    def test_missing_java_gives_install_hint(self):
        with patch("core.omr.audiveris._detect_java", return_value=None):
            s = detect_audiveris()
            assert not s.java_ok
            assert "java" in s.missing
            assert "java" in s.install_hints

    def test_env_var_override(self, tmp_path):
        # 偽造一個檔案當成 audiveris path
        fake = tmp_path / "audiveris"
        fake.write_text("#!/bin/sh\necho fake")
        fake.chmod(0o755)
        old = os.environ.get("AUDIVERIS_PATH")
        try:
            os.environ["AUDIVERIS_PATH"] = str(fake)
            found = _find_audiveris()
            assert found == str(fake)
        finally:
            if old is None:
                os.environ.pop("AUDIVERIS_PATH", None)
            else:
                os.environ["AUDIVERIS_PATH"] = old


class TestPdfToMusicXML:
    def test_missing_pdf_raises(self):
        with pytest.raises(FileNotFoundError):
            pdf_to_musicxml("/nonexistent/file.pdf")

    def test_non_pdf_raises(self, tmp_path):
        not_pdf = tmp_path / "foo.txt"
        not_pdf.write_text("not a pdf")
        with pytest.raises(AudiverisError, match="非 PDF"):
            pdf_to_musicxml(str(not_pdf))

    def test_audiveris_missing_raises_clear_error(self, tmp_path):
        fake_pdf = tmp_path / "test.pdf"
        fake_pdf.write_bytes(b"%PDF-1.4\nfake\n%%EOF")
        with patch(
            "core.omr.audiveris.detect_audiveris",
            return_value=AudiverisStatus(
                available=False, java_ok=False, audiveris_path=None,
                version=None, missing=["java", "audiveris"],
                install_hints={"audiveris": "install hint"},
            ),
        ):
            with pytest.raises(AudiverisError, match="不可用"):
                pdf_to_musicxml(str(fake_pdf))

    @staticmethod
    def _available_status() -> AudiverisStatus:
        return AudiverisStatus(
            available=True, java_ok=True,
            audiveris_path="/fake/audiveris", version="5.10",
            missing=[], install_hints={},
        )

    def test_partial_output_returned_on_nonzero_exit(self, tmp_path):
        """Audiveris 退出碼非 0 但已產出 .mxl → 仍回傳 (部分辨識結果)。"""
        fake_pdf = tmp_path / "song.pdf"
        fake_pdf.write_bytes(b"%PDF-1.4\nfake\n%%EOF")
        out_dir = tmp_path / "out"
        out_dir.mkdir()
        produced = out_dir / "song" / "song.mxl"
        produced.parent.mkdir()
        produced.write_bytes(b"x" * 2000)  # > 256 bytes

        fake_result = MagicMock(
            returncode=1, stdout="", stderr="Error in export",
        )
        with patch(
            "core.omr.audiveris.detect_audiveris",
            return_value=self._available_status(),
        ), patch(
            "core.omr.audiveris.subprocess.run", return_value=fake_result,
        ):
            out = pdf_to_musicxml(str(fake_pdf), output_dir=str(out_dir))
        assert out == str(produced)

    def test_nonzero_exit_no_output_raises_with_log(self, tmp_path):
        """退出碼非 0 且無任何輸出 → 拋錯, 並寫出完整 log。"""
        fake_pdf = tmp_path / "song.pdf"
        fake_pdf.write_bytes(b"%PDF-1.4\nfake\n%%EOF")
        out_dir = tmp_path / "out"
        out_dir.mkdir()
        fake_result = MagicMock(returncode=1, stdout="boom", stderr="fatal")
        with patch(
            "core.omr.audiveris.detect_audiveris",
            return_value=self._available_status(),
        ), patch(
            "core.omr.audiveris.subprocess.run", return_value=fake_result,
        ):
            with pytest.raises(AudiverisError, match="無可用輸出"):
                pdf_to_musicxml(str(fake_pdf), output_dir=str(out_dir))
        assert (out_dir / "audiveris.log").exists()

    def test_invalid_sheet_triggers_sheets_retry(self, tmp_path):
        """首跑因無效頁整本匯出失敗 → 吃 .omr 快取排除無效頁重新匯出。

        Audiveris 的 book 匯出是 all-or-nothing: 只要一張 sheet 被判 invalid
        (IMSLP 總譜開頭常有純文字說明頁), 整本就拒絕匯出。主跑已完成 OMR
        並留下 .omr 辨識快取, pdf_to_musicxml 應解析出無效頁編號, 吃 .omr
        用 -sheets 排除它們重新匯出 (不重跑 OMR)。
        """
        fake_pdf = tmp_path / "concerto.pdf"
        fake_pdf.write_bytes(b"%PDF-1.4\nfake\n%%EOF")
        out_dir = tmp_path / "out"
        out_dir.mkdir()
        # 主跑失敗時遺留的 .omr 辨識快取 (OMR 已完成, 只是匯出失敗)
        omr_cache = out_dir / "concerto.omr"
        omr_cache.write_bytes(b"fake-omr")

        # 首跑: 退出碼 1, 輸出含 "N sheets in" 與 "#1 flagged as invalid"
        first = MagicMock(
            returncode=1,
            stdout=(
                "22 sheets in /x/concerto.pdf\n"
                "Sheet concerto#1 flagged as invalid.\n"
            ),
            stderr="Could not export since transcription did not complete\n",
        )
        # 吃 .omr 重新匯出時 Audiveris 把 .mxl 寫在 .omr 旁邊 (out_dir 內)
        retry_mxl = out_dir / "concerto.mvtnull.mxl"
        retry_cmds: list[list[str]] = []

        def fake_run(cmd, **kwargs):
            if "-sheets" in cmd:
                retry_cmds.append(cmd)
                retry_mxl.write_bytes(b"y" * 2000)
                return MagicMock(returncode=0, stdout="", stderr="")
            return first

        with patch(
            "core.omr.audiveris.detect_audiveris",
            return_value=self._available_status(),
        ), patch(
            "core.omr.audiveris.subprocess.run", side_effect=fake_run,
        ):
            out = pdf_to_musicxml(str(fake_pdf), output_dir=str(out_dir))

        assert out == str(retry_mxl)
        assert len(retry_cmds) == 1
        sheets = retry_cmds[0]
        # 重新匯出吃 .omr 快取 (不是重跑 PDF), 並排除無效的第 1 頁
        assert str(omr_cache) in sheets
        assert "1" not in sheets
        assert "2" in sheets and "22" in sheets

    def test_retry_failure_still_raises_with_log(self, tmp_path):
        """吃 .omr 重新匯出後仍無輸出 → 拋錯, 且 log 含重試區段。"""
        fake_pdf = tmp_path / "concerto.pdf"
        fake_pdf.write_bytes(b"%PDF-1.4\nfake\n%%EOF")
        out_dir = tmp_path / "out"
        out_dir.mkdir()
        (out_dir / "concerto.omr").write_bytes(b"fake-omr")

        first = MagicMock(
            returncode=1,
            stdout="22 sheets in /x/c.pdf\nSheet c#1 flagged as invalid.\n",
            stderr="boom",
        )

        def fake_run(cmd, **kwargs):
            if "-sheets" in cmd:
                return MagicMock(returncode=1, stdout="", stderr="retry boom")
            return first

        with patch(
            "core.omr.audiveris.detect_audiveris",
            return_value=self._available_status(),
        ), patch(
            "core.omr.audiveris.subprocess.run", side_effect=fake_run,
        ):
            with pytest.raises(AudiverisError, match="無可用輸出"):
                pdf_to_musicxml(str(fake_pdf), output_dir=str(out_dir))

        log = (out_dir / "audiveris.log").read_text(encoding="utf-8")
        assert "retry (-sheets) exit code: 1" in log
        assert "retry boom" in log

    @pytest.mark.skipif(
        not detect_audiveris().available,
        reason="Audiveris not installed locally",
    )
    def test_real_invoke_with_minimal_pdf(self, tmp_path):
        """Smoke test: 若本機有裝 Audiveris, 跑一次真實轉檔."""
        # 取個現有 sample (本 repo 沒附 PDF, 跳過真實測試是合理的)
        sample = Path(__file__).parent / "fixtures" / "sample.pdf"
        if not sample.exists():
            pytest.skip("no sample.pdf fixture")
        out = pdf_to_musicxml(str(sample), output_dir=str(tmp_path))
        assert Path(out).exists()
        assert out.endswith((".mxl", ".xml"))


class TestJvmHeapAndManagedTemp:
    """C1 JVM heap env + C4 受控暫存清理 (大檔 PDF 支援)。"""

    def test_heap_mb_clamped(self):
        from core.omr.audiveris import _audiveris_heap_mb
        assert 2048 <= _audiveris_heap_mb() <= 4096

    def test_env_sets_xmx_when_unset(self, monkeypatch):
        from core.omr.audiveris import _audiveris_env
        monkeypatch.delenv("JAVA_OPTS", raising=False)
        monkeypatch.delenv("_JAVA_OPTIONS", raising=False)
        assert "-Xmx" in _audiveris_env()["_JAVA_OPTIONS"]

    def test_env_respects_user_xmx(self, monkeypatch):
        from core.omr.audiveris import _audiveris_env
        monkeypatch.setenv("JAVA_OPTS", "-Xmx9g")
        monkeypatch.delenv("_JAVA_OPTIONS", raising=False)
        # 使用者已自設 -Xmx → 不再塞 _JAVA_OPTIONS 覆寫
        assert "-Xmx" not in _audiveris_env().get("_JAVA_OPTIONS", "")

    def test_managed_dir_prunes_to_keep(self, monkeypatch, tmp_path):
        import core.omr.audiveris as a
        monkeypatch.setattr("tempfile.gettempdir", lambda: str(tmp_path))
        monkeypatch.setattr(a, "_OMR_KEEP", 3)
        made = [a._new_managed_omr_dir() for _ in range(6)]
        root = tmp_path / a._OMR_TMP_ROOT
        remaining = [p for p in root.iterdir() if p.is_dir()]
        assert len(remaining) <= 3          # /tmp 漏盤上限 = _OMR_KEEP
        assert made[-1].exists()            # 最新一份保留 (caller 還要用)
