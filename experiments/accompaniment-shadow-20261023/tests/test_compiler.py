"""C01–C04 plus fail-closed input/role/notation boundaries; synthetic score truth."""
from __future__ import annotations

from fractions import Fraction
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from shadow.compiler import CompileError, CompiledScore, compile_score


ATTR = '<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>'


def note(midi: int | None = 69, duration: str = "2", *, xml_id: str = "", chord: bool = False,
         tie: str = "", decorations: str = "", voice: str = "1", staff: str = "1") -> str:
    pitches = {69: "<step>A</step><octave>4</octave>", 76: "<step>E</step><octave>5</octave>",
               72: "<step>C</step><octave>5</octave>"}
    p = "<rest/>" if midi is None else f"<pitch>{pitches[midi]}</pitch>"
    ties = "".join(f'<tie type="{t}"/>' for t in tie.split() if t)
    return (f'<note id="{xml_id}">{"<chord/>" if chord else ""}{p}<duration>{duration}</duration>'
            f'{ties}<voice>{voice}</voice><staff>{staff}</staff>{decorations}</note>')


def measure(body: str, number: str = "1", *, attr: str = "", before: str = "", after: str = "") -> str:
    return f'<measure number="{number}">{attr}{before}{body}{after}</measure>'


def score(measures: str, second: str | None = None) -> str:
    parts = '<score-part id="Vln"><part-name>Violin</part-name></score-part>'
    if second is not None:
        parts += '<score-part id="Vla"><part-name>Viola</part-name></score-part>'
    body = f'<part id="Vln">{measures}</part>'
    if second is not None:
        body += f'<part id="Vla">{second}</part>'
    return f'<score-partwise version="4.0"><part-list>{parts}</part-list>{body}</score-partwise>'


class CompilerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.path = Path(self.temporary.name) / "score.musicxml"

    def compile(self, xml: str, *, paired: bool = False) -> CompiledScore:
        self.path.write_text(xml)
        before = hashlib.sha256(self.path.read_bytes()).hexdigest()
        compiled = compile_score(self.path, "Vln", "Vla" if paired else None, reference_only=not paired)
        self.assertEqual(before, hashlib.sha256(self.path.read_bytes()).hexdigest())
        return compiled

    def rejected(self, xml: str, code: str, *, paired: bool = False) -> None:
        with self.assertRaises(CompileError) as caught:
            self.compile(xml, paired=paired)
        self.assertEqual(caught.exception.code, code)

    def test_c01_meter_changes_preserve_rational_quarters(self) -> None:
        m1 = measure(note(duration="1") * 3, attr=ATTR.replace('<beats>4</beats><beat-type>4', '<beats>3</beats><beat-type>8'))
        m2 = measure(note(duration="1") * 6, "2", attr='<attributes><time><beats>6</beats><beat-type>8</beat-type></time></attributes>')
        compiled = self.compile(score(m1 + m2))
        self.assertEqual(compiled.duration_quarter, Fraction(9, 2))
        self.assertEqual(compiled.violin_events[3].traversal_quarter, Fraction(3, 2))
        self.assertTrue(all(e.duration_quarter == Fraction(1, 2) for e in compiled.violin_events))
        payload = json.loads(json.dumps(compiled.to_dict()))
        q = payload['duration_quarter']
        self.assertEqual(Fraction(int(q['numerator']), int(q['denominator'])), Fraction(9, 2))

    def test_c02_pickup_duplicate_labels_and_xml_ids_are_stable(self) -> None:
        xml = score(measure(note(duration="1", xml_id="dup"), "0", attr=ATTR)
                    + measure(note(duration="8", xml_id="dup"), "1")
                    + measure(note(duration="8"), "1"))
        first = self.compile(xml)
        again = self.compile(xml)
        self.assertEqual(first.to_dict(), again.to_dict())
        self.assertEqual(first.violin_events[0].notated_quarter, Fraction(-1, 2))
        self.assertEqual(first.violin_events[0].traversal_quarter, 0)
        self.assertEqual(first.violin_events[1].notated_quarter, 0)
        self.assertEqual(first.violin_events[1].traversal_quarter, Fraction(1, 2))
        self.assertEqual(len({e.source_note_ids[0] for e in first.violin_events}), 3)
        modified = self.compile(xml.replace('<step>A</step>', '<step>G</step>', 1))
        self.assertNotEqual(first.source_sha256, modified.source_sha256)
        self.assertNotEqual(first.violin_events[0].source_note_ids, modified.violin_events[0].source_note_ids)

    def test_c03_simple_repeat_distinguishes_occurrences(self) -> None:
        m1 = measure(note(duration="8", xml_id="A"), attr=ATTR,
                     before='<barline location="left"><repeat direction="forward"/></barline>')
        m2 = measure(note(72, "8", xml_id="B"), "2",
                     after='<barline><repeat direction="backward"/></barline>')
        c = self.compile(score(m1 + m2))
        self.assertEqual(c.route, (0, 1, 0, 1))
        self.assertEqual([e.traversal_quarter for e in c.violin_events], [0, 4, 8, 12])
        self.assertEqual([e.notated_quarter for e in c.violin_events], [0, 4, 0, 4])
        self.assertEqual(c.violin_events[0].source_note_ids, c.violin_events[2].source_note_ids)
        self.assertEqual(len({e.occurrence_id for e in c.violin_events}), 4)
        self.assertEqual(c.duration_quarter, 16)

    def test_c03_unsupported_route_rejected_without_single_pass(self) -> None:
        for marker in ('<barline><ending number="1" type="start"/></barline>',
                       '<direction><sound dacapo="yes"/></direction>',
                       '<direction><direction-type><words>D.S. al Coda</words></direction-type></direction>',
                       '<barline location="left"><repeat direction="forward"/></barline>',
                       '<barline><repeat direction="backward" times="999999"/></barline>'):
            with self.subTest(marker=marker):
                self.rejected(score(measure(note(duration="8"), attr=ATTR, after=marker)), 'unsupported_route')

    def test_c03_nested_repeat_rejected(self) -> None:
        marker = '<barline location="left"><repeat direction="forward"/></barline>'
        xml = score(measure(note(duration="8"), attr=ATTR, before=marker)
                    + measure(note(duration="8"), '2', before=marker))
        self.rejected(xml, 'unsupported_route')

    def test_c04_tie_chain_is_one_attack_with_all_links(self) -> None:
        xml = score(measure(note(duration='1', tie='start', xml_id='a')
                            + note(duration='1', tie='stop', xml_id='b'), attr=ATTR))
        c = self.compile(xml)
        self.assertEqual(len(c.violin_events), 1)
        self.assertEqual(c.violin_events[0].duration_quarter, 1)
        self.assertEqual(len(c.violin_events[0].source_note_ids), 2)

    def test_c04_chord_trill_rest_and_fermata_preserved(self) -> None:
        xml = score(measure(note(decorations='<notations><ornaments><trill-mark/></ornaments></notations>')
                            + note(76, chord=True) + note(None, decorations='<notations><fermata/></notations>'), attr=ATTR))
        c = self.compile(xml)
        self.assertEqual([e.kind for e in c.violin_events], ['attack', 'rest', 'fermata'])
        self.assertEqual(c.violin_events[0].pitches, (69, 76))
        self.assertEqual(len(c.violin_events[0].source_note_ids), 2)
        self.assertIn('trill-mark', c.violin_events[0].ornaments)
        self.assertEqual(c.violin_events[-1].traversal_quarter, 2)
        self.assertEqual(c.violin_events[-1].duration_quarter, 0)

    def test_c04_invalid_tie_chain_and_partial_chord_tie_rejected(self) -> None:
        for notes in (note(tie='start'), note(tie='stop'), note(tie='start') + note(72) + note(tie='stop')):
            self.rejected(score(measure(notes, attr=ATTR)), 'unsupported_tie')
        self.rejected(score(measure(note(tie='start') + note(76, chord=True), attr=ATTR)), 'unsupported_chord')

    def test_part_selection_never_guesses_or_merges(self) -> None:
        m = measure(note(duration='8'), attr=ATTR)
        self.path.write_text(score(m, m))
        for violin, viola, reference in [('Vln', None, False), ('Vln', 'Vln', False), ('missing', None, True), ('Vln', 'Vla', True)]:
            with self.subTest(violin=violin, viola=viola, reference=reference):
                with self.assertRaises(CompileError) as caught:
                    compile_score(self.path, violin, viola, reference_only=reference)
                self.assertEqual(caught.exception.code, 'invalid_selection')
        c = compile_score(self.path, 'Vln', 'Vla')
        self.assertFalse(c.reference_only)
        self.assertTrue(c.route_verified)
        self.assertEqual(len(c.viola_events), 1)

    def test_mismatched_parts_rejected(self) -> None:
        m = measure(note(duration='8'), attr=ATTR)
        second = measure(note(duration='6'), attr=ATTR)
        self.rejected(score(m, second), 'incompatible_parts', paired=True)

    def test_mixed_voices_and_staffs_rejected(self) -> None:
        for extra in (note(72, voice='2'), note(72, staff='2')):
            self.rejected(score(measure(note() + extra, attr=ATTR)), 'unsupported_polyphony')

    def test_tempo_changes_fail_instead_of_using_first_tempo(self) -> None:
        m = measure(note(duration='8'), attr=ATTR, before='<direction><sound tempo="60"/></direction>')
        m += measure(note(duration='8'), '2', before='<direction><sound tempo="90"/></direction>')
        self.rejected(score(m), 'unsupported_tempo')

    def test_unmarked_internal_short_measure_is_not_silently_compressed(self) -> None:
        m = measure(note(duration='8'), attr=ATTR)
        m += measure(note(duration='2'), '2') + measure(note(duration='8'), '3')
        self.rejected(score(m), 'unsupported_notation')

    def test_initial_implicit_repeat_and_sequential_repeat_have_finite_routes(self) -> None:
        repeat = '<barline><repeat direction="backward" times="3"/></barline>'
        xml = score(measure(note(duration='8'), attr=ATTR, after=repeat)
                    + measure(note(72, duration='8'), '2', after=repeat))
        c = self.compile(xml)
        self.assertEqual(c.route, (0, 0, 0, 1, 1, 1))
        self.assertEqual(c.duration_quarter, 24)

    def test_tie_across_simple_repeat_boundary_is_rejected_if_route_breaks_chain(self) -> None:
        xml = score(measure(note(duration='8', tie='start'), attr=ATTR,
                            after='<barline><repeat direction="backward"/></barline>')
                    + measure(note(duration='8', tie='stop'), '2'))
        self.rejected(xml, 'unsupported_tie')

    def test_mxl_namespace_and_external_doctype_are_read_without_fetching(self) -> None:
        xml = score(measure(note(duration='8'), attr=ATTR)).replace('<score-partwise ', '<score-partwise xmlns="http://www.musicxml.org/ns/musicxml" ')
        xml = '<!DOCTYPE score-partwise SYSTEM "https://invalid.example/never-fetch.dtd">' + xml
        c = self.compile(xml)
        self.assertEqual(c.duration_quarter, 4)

    def test_dotted_metronome_converts_to_quarter_bpm(self) -> None:
        m = measure(note(duration='8'), attr=ATTR, before='<direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute></metronome></direction-type></direction>')
        self.assertEqual(self.compile(score(m)).quarter_bpm, 90)

    def test_invalid_inputs_fail_closed(self) -> None:
        for xml in ('not xml', '<score-timewise/>', '<!DOCTYPE x [<!ENTITY a "xx">]><score-partwise/>'):
            with self.assertRaises(CompileError):
                self.compile(xml)
        self.rejected(score(measure(note(duration='0'), attr=ATTR)), 'invalid_score')
        self.rejected(score(measure(note(duration='100'), attr=ATTR)), 'invalid_score')
        self.rejected(score(measure(note(), attr=ATTR.replace('<divisions>2</divisions>', ''))), 'invalid_score')

    def test_grace_microtone_transpose_and_cursor_moves_rejected(self) -> None:
        for body, code in [(note().replace('<pitch>', '<grace/><pitch>'), 'unsupported_notation'),
                           (note().replace('<octave>', '<alter>0.5</alter><octave>'), 'unsupported_notation'),
                           (note() + '<backup><duration>2</duration></backup>', 'unsupported_polyphony')]:
            self.rejected(score(measure(body, attr=ATTR)), code)
        self.rejected(score(measure(note(), attr=ATTR.replace('</attributes>', '<transpose><chromatic>12</chromatic></transpose></attributes>'))), 'unsupported_notation')

    def test_mxl_bounded_container_and_traversal_rejection(self) -> None:
        xml = score(measure(note(duration='8'), attr=ATTR))
        mxl = Path(self.temporary.name) / 'score.mxl'
        with ZipFile(mxl, 'w') as archive:
            archive.writestr('META-INF/container.xml', '<container><rootfiles><rootfile full-path="score.xml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>')
            archive.writestr('score.xml', xml)
        c = compile_score(mxl, 'Vln', reference_only=True)
        self.assertEqual(len(c.violin_events), 1)
        with ZipFile(mxl, 'a') as archive:
            archive.writestr('../escape.xml', 'x')
        with self.assertRaises(CompileError) as caught:
            compile_score(mxl, 'Vln', reference_only=True)
        self.assertEqual(caught.exception.code, 'invalid_file')

    def test_demo_is_twelve_seconds_with_accompaniment_lead_in(self) -> None:
        path = Path(__file__).resolve().parents[1] / 'fixtures/synthetic-demo.musicxml'
        c = compile_score(path, 'Vln', 'Vla')
        self.assertEqual(float(c.duration_quarter) * 60 / c.quarter_bpm, 12)
        self.assertEqual(c.route, (0, 1, 2, 0, 1, 2))
        first_attack = next(e for e in c.viola_events if e.kind == 'attack')
        self.assertEqual(first_attack.traversal_quarter, 2)
        self.assertEqual(len({e.event_id for e in c.violin_events}), len(c.violin_events))


if __name__ == '__main__':
    unittest.main()
