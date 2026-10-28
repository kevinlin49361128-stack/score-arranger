/** Explicit edits to a disposable practice copy. Original XML remains untouched. */
const children = (node: Element, name?: string): Element[] => Array.from(node.childNodes)
  .filter((n): n is Element => n.nodeType === 1 && (!name || (n as Element).localName === name));
const all = (node: Element, name: string): Element[] => Array.from(node.getElementsByTagName(name));
const value = (node: Element, name: string, fallback = '') => children(node, name)[0]?.textContent ?? fallback;
const serialize = (doc: Document) => new XMLSerializer().serializeToString(doc);
function parse(xml: string): Document {
  if (xml.length > 8_000_000 || /<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(xml)) throw Error('樂譜過大或含內部實體宣告。');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.documentElement.localName !== 'score-partwise' || doc.getElementsByTagName('parsererror').length) throw Error('無效的 MusicXML。');
  return doc;
}
function partOf(doc: Document, id: string): Element {
  const part = children(doc.documentElement, 'part').find(p => p.getAttribute('id') === id);
  if (!part) throw Error('找不到指定聲部。');
  return part;
}
export function setNoteTechnique(xml: string, partId: string, index: number, fingering: string, bow: string): string {
  if (!['', '0', '1', '2', '3', '4'].includes(fingering) || !['', 'up-bow', 'down-bow'].includes(bow)) throw Error('不支援的指法或弓法。');
  const doc = parse(xml), note = all(partOf(doc, partId), 'note')[index];
  if (!note || children(note, 'rest').length) throw Error('請選擇有音高的音符。');
  const make = (name: string) => doc.createElementNS(doc.documentElement.namespaceURI, name);
  // Keep ties, slurs and unrelated technical notation intact.
  for (const notation of children(note, 'notations')) for (const technical of children(notation, 'technical')) {
    for (const child of children(technical)) if (['fingering', 'up-bow', 'down-bow'].includes(child.localName)) technical.removeChild(child);
  }
  if (fingering || bow) {
    let notation = children(note, 'notations')[0];
    if (!notation) { notation = make('notations'); const after = children(note).find(n => ['lyric', 'play', 'listen'].includes(n.localName)); note.insertBefore(notation, after ?? null); }
    let technical = children(notation, 'technical')[0];
    if (!technical) { technical = make('technical'); notation.appendChild(technical); }
    if (fingering) { const element = make('fingering'); element.textContent = fingering; technical.appendChild(element); }
    if (bow) technical.appendChild(make(bow));
  }
  return serialize(doc);
}

/** Swap only equal-duration, equal-onset single-voice notes. Never create overlap
 * or guess which OMR voice is the melody. Empty slots are explicit rests. */
export function swapNotePart(xml: string, sourceId: string, index: number, targetId: string): string {
  if (sourceId === targetId) throw Error('請選擇不同的目標聲部。');
  const doc = parse(xml), source = partOf(doc, sourceId), target = partOf(doc, targetId);
  function slots(part: Element) {
    if (all(part, 'backup').length || all(part, 'forward').length || all(part, 'chord').length || all(part, 'grace').length ||
      new Set(all(part, 'note').map(n => value(n, 'voice', '1'))).size > 1 || new Set(all(part, 'note').map(n => value(n, 'staff', '1'))).size > 1) throw Error('逐音互換需要單一 voice／staff、無和弦及裝飾音的聲部；請先在進階 XML 校對。');
    let divisions = 0;
    return children(part, 'measure').flatMap((measure, measureIndex) => {
      let onset = 0;
      return children(measure).flatMap(child => {
        if (child.localName === 'attributes' && children(child, 'divisions').length) divisions = Number(value(child, 'divisions'));
        if (child.localName !== 'note') return [];
        const duration = Number(value(child, 'duration')) / divisions;
        if (!Number.isFinite(duration) || duration <= 0) throw Error('時值或 divisions 無效。');
        const row = { note: child, measureIndex, onset, duration, divisions }; onset += duration; return [row];
      });
    });
  }
  const from = slots(source)[index];
  const to = from && slots(target).find(n => n.measureIndex === from.measureIndex && Math.abs(n.onset - from.onset) < 1e-8 && Math.abs(n.duration - from.duration) < 1e-8);
  if (!from || !to) throw Error('目標聲部沒有同小節、同起音及同時值的音符／休止符，未進行互換。');
  if ([from.note, to.note].some(n => all(n, 'tie').length || all(n, 'tied').length || all(n, 'slur').length)) throw Error('涉及延音線或圓滑線，請先人工校對完整樂句，避免破壞連線。');
  function copy(note: Element, slot: typeof from) {
    const clone = note.cloneNode(true) as Element;
    children(clone, 'duration')[0].textContent = String(slot.duration * slot.divisions);
    if (!Number.isInteger(slot.duration * slot.divisions)) throw Error('目標 divisions 無法精確表示時值。');
    for (const tag of ['voice', 'staff']) {
      const element = children(clone, tag)[0]; if (element) element.textContent = value(slot.note, tag, '1');
    }
    return clone;
  }
  const intoSource = copy(to.note, from), intoTarget = copy(from.note, to);
  from.note.parentNode!.replaceChild(intoSource, from.note); to.note.parentNode!.replaceChild(intoTarget, to.note);
  return serialize(doc);
}

/** User-authored source-measure traversal. No automatic interpretation of D.S.
 * or Coda. The visible sequence must be confirmed before applying the copy. */
export function unfoldManualRoute(xml: string, routeText: string): string {
  const tokens = routeText.trim().split(/[\s,，]+/);
  if (!tokens.length || tokens.length > 4096 || tokens.some(t => !/^[1-9]\d*$/.test(t))) throw Error('請輸入 1 起算的來源小節序號，以逗號分隔；最多 4096 次。');
  const route = tokens.map(t => Number(t) - 1), doc = parse(xml);
  const provenance = new Map(route.map(i => [i, sourceIndexInDocument(doc, i)]));
  const navWords = /\b(?:D\s*\.?\s*[CS]\s*\.?|da\s+capo|dal\s+segno|to\s+coda|fine)\b/i;
  for (const part of children(doc.documentElement, 'part')) {
    const measures = children(part, 'measure');
    if (route.some(i => i >= measures.length)) throw Error('路線包含不存在的小節，或各聲部小節數不一致。');
    // Snapshot inherited attributes before reordering. Includes clefs/key/time,
    // so a jump never inherits the key from the measure played just before it.
    const tempoState = new Map<string,Element>();
    const tempoSnapshots = measures.map(measure => {
      const inherited = [...tempoState.values()].map(n=>n.cloneNode(true));
      for (const child of children(measure)) if (['direction','sound'].includes(child.localName)) {
        if (children(child,'offset').some(n=>Number(n.textContent)!==0)) throw Error('含偏移的演奏指示，請先校對再展開。');
        for (const metronome of all(child,'metronome')) {
          const direction=doc.createElementNS(doc.documentElement.namespaceURI,'direction');
          const type=doc.createElementNS(doc.documentElement.namespaceURI,'direction-type');
          type.appendChild(metronome.cloneNode(true));direction.appendChild(type);tempoState.set('metronome',direction);
        }
        for (const sound of child.localName==='sound'?[child]:all(child,'sound')) if(sound.hasAttribute('tempo')) {
          const n=doc.createElementNS(doc.documentElement.namespaceURI,'sound');n.setAttribute('tempo',sound.getAttribute('tempo')!);tempoState.set('sound',n);
        }
      }
      return inherited;
    });
    let dynamicState = doc.createElementNS(doc.documentElement.namespaceURI, 'sound');
    dynamicState.setAttribute('dynamics', String(80 * 100 / 127));
    const dynamicSnapshots = measures.map(measure => {
      const inherited = dynamicState.cloneNode(true);
      for (const child of children(measure)) if (['direction','sound'].includes(child.localName)) {
        for (const dynamics of all(child,'dynamics')) {
          const direction=doc.createElementNS(doc.documentElement.namespaceURI,'direction');
          const type=doc.createElementNS(doc.documentElement.namespaceURI,'direction-type');
          type.appendChild(dynamics.cloneNode(true)); direction.appendChild(type); dynamicState=direction;
        }
        for (const sound of child.localName==='sound'?[child]:all(child,'sound')) if (sound.hasAttribute('dynamics')) {
          dynamicState=doc.createElementNS(doc.documentElement.namespaceURI,'sound');
          dynamicState.setAttribute('dynamics',sound.getAttribute('dynamics')!);
        }
      }
      return inherited;
    });
    const state = new Map<string, Element>();
    const snapshots = measures.map(measure => {
      const sequence = children(measure);
      if (sequence.some((n,i) => n.localName === 'attributes' && sequence.slice(0,i).some(p => p.localName === 'note'))) throw Error('含小節中途屬性變更，請先分段校對再展開。');
      for (const attributes of children(measure, 'attributes')) for (const attr of children(attributes)) state.set(`${attr.localName}:${attr.getAttribute('number') ?? ''}`, attr);
      return [...state.values()].map(n => n.cloneNode(true) as Element);
    });
    const copies = route.map((source, visit) => {
      const clone = measures[source].cloneNode(true) as Element;
      clone.insertBefore(doc.createComment(`ScoreArranger source-index=${provenance.get(source)}`),clone.firstChild);
      for (const note of all(clone, 'note')) if (note.hasAttribute('id')) note.setAttribute('id', `${note.getAttribute('id')}__visit${visit + 1}`);
      clone.setAttribute('number', `${visit + 1} [原${measures[source].getAttribute('number') ?? source + 1}]`);
      for (const tag of ['repeat', 'ending', 'segno', 'coda']) for (const n of all(clone, tag)) n.parentNode!.removeChild(n);
      for (const n of all(clone, 'words')) if (navWords.test(n.textContent ?? '')) n.parentNode!.removeChild(n);
      for (const sound of all(clone, 'sound')) for (const key of ['dacapo', 'dalsegno', 'tocoda', 'fine', 'segno', 'coda', 'forward-repeat']) sound.removeAttribute(key);
      const attributes = doc.createElementNS(doc.documentElement.namespaceURI, 'attributes');
      for (const attr of snapshots[source]) attributes.appendChild(attr.cloneNode(true));
      for (const tempo of tempoSnapshots[source]) clone.insertBefore(tempo.cloneNode(true),clone.firstChild);
      clone.insertBefore(dynamicSnapshots[source].cloneNode(true),clone.firstChild);
      clone.insertBefore(attributes, clone.firstChild);
      return clone;
    });
    for (const measure of measures) part.removeChild(measure);
    for (const clone of copies) part.appendChild(clone);
  }
  const result = serialize(doc);
  if (result.length > 8_000_000) throw Error('展開後樂譜超過 8 MB，請縮短路線。');
  return result;
}

function sourceIndexInDocument(doc: Document, index: number): number {
  const part = children(doc.documentElement, 'part')[0];
  const measure = part && children(part, 'measure')[index];
  if (!measure) return index;
  for (const child of Array.from(measure.childNodes)) {
    const match = child.nodeType === 8 && /^ScoreArranger source-index=(\d+)$/.exec(child.nodeValue ?? '');
    if (match) return Number(match[1]);
  }
  return index;
}

export function originalMeasureIndex(xml: string, index: number): number { return sourceIndexInDocument(parse(xml), index); }
export function originalDisplayIndex(applied: string, original: string, index: number): number {
  const source = originalMeasureIndex(applied,index), doc = parse(original);
  const part = children(doc.documentElement,'part')[0];
  const found = part && children(part,'measure').findIndex((_m,i)=>sourceIndexInDocument(doc,i)===source);
  return found !== undefined && found >= 0 ? found : 0;
}
