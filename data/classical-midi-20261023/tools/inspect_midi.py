"""Read-only SMF validator; no third-party installation needed."""
from pathlib import Path
import struct,hashlib,json,collections

def inspect(path):
 data=Path(path).read_bytes();assert data[:4]==b'MThd','missing header'
 size=struct.unpack('>I',data[4:8])[0];fmt,n,ppq=struct.unpack('>HHH',data[8:14]);assert 0<ppq<32768,'SMPTE unsupported'
 pos=8+size;tracks=[];tempos=[];sigs=[];notes=[];issues=[];max_tick=0
 for ti in range(n):
  assert data[pos:pos+4]==b'MTrk','missing track';sz=int.from_bytes(data[pos+4:pos+8],'big');buf=data[pos+8:pos+8+sz];assert len(buf)==sz;pos+=8+sz
  p=0;tick=0;running=None;active=collections.defaultdict(list);channels=set();programs=[];names=[];on=off=0;track_notes=[];eot=False
  def vlq():
   nonlocal p
   v=0
   for _ in range(4):
    b=buf[p];p+=1;v=(v<<7)|(b&127)
    if b<128:return v
   raise ValueError('invalid VLQ')
  while p<len(buf):
   tick+=vlq();status=buf[p]
   if status>=128:p+=1
   else:assert running is not None;status=running
   if status==255:
    typ=buf[p];p+=1;length=vlq();v=buf[p:p+length];p+=length
    if typ==81:tempos.append((tick,int.from_bytes(v,'big')))
    if typ==88:sigs.append((tick,v[0],2**v[1]))
    if typ in [3,4]:names.append(v.decode('utf8',errors='replace'))
    if typ==47:eot=True
   elif status in [240,247]:
    length=vlq();p+=length;running=None
   else:
    assert 128<=status<240;running=status;typ=status>>4;ch=(status&15)+1;length=1 if typ in [12,13] else 2;v=buf[p:p+length];p+=length;assert len(v)==length and all(x<128 for x in v)
    channels.add(ch)
    if typ==12:programs.append({'tick':tick,'channel':ch,'gm_program_zero_based':v[0]})
    if typ==9 and v[1]>0:active[ch,v[0]].append(tick);on+=1
    if typ==8 or (typ==9 and v[1]==0):
     off+=1
     if active[ch,v[0]]:
      start=active[ch,v[0]].pop(0);track_notes.append((start,tick-start,v[0]));notes.append((start,tick-start,v[0]))
     else:issues.append(f'track {ti}: unmatched note-off ch{ch} pitch{v[0]}')
  if any(active.values()):issues.append(f'track {ti}: dangling note-on')
  if not eot:issues.append(f'track {ti}: missing end-of-track')
  max_tick=max(max_tick,tick)
  tracks.append(dict(index=ti,names=names,channels=sorted(channels),program_changes=programs,note_on=on,note_off=off,matched_notes=len(track_notes),end_tick=tick,pitch_range=[min(x[2] for x in track_notes),max(x[2] for x in track_notes)] if track_notes else None))
 assert notes,'empty notes';assert pos==len(data),'trailing bytes'
 tempo_map=dict([(0,500000)]+sorted(tempos));last=0;tempo=500000;seconds=0.
 for t,v in sorted(tempo_map.items()):
  seconds+=(t-last)*tempo/ppq/1e6;last=t;tempo=v
 seconds+=(max_tick-last)*tempo/ppq/1e6
 # Quarter-note normalized pitch/onset/duration multiset; independent of track, channel, velocity and tempo.
 fp=hashlib.sha256(json.dumps(sorted((round(t/ppq,6),round(d/ppq,6),p) for t,d,p in notes),separators=(',',':')).encode()).hexdigest()
 return dict(sha256=hashlib.sha256(data).hexdigest(),bytes=len(data),format=fmt,track_count=n,ticks_per_quarter=ppq,duration_seconds=round(seconds,3),note_count=len(notes),tracks=tracks,tempo_events=[{'tick':t,'microseconds_per_quarter':v,'bpm':round(60000000/v,4)} for t,v in sorted(set(tempos))],time_signature_events=[{'tick':t,'numerator':a,'denominator':b} for t,a,b in sorted(set(sigs))],implicit_default_tempo=not tempos,note_fingerprint=fp,issues=issues,valid=not issues)
