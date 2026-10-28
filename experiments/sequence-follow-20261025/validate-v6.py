from __future__ import annotations
import json
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parents[2]
BASE=Path(__file__).parent
source=(BASE/'run-v6.py').read_text().split('manifest=json.loads')[0].replace('OUT.mkdir(exist_ok=False)','None')
namespace={'__file__':str(BASE/'run-v6.py')};exec(compile(source,'sequence-core','exec'),namespace)
features=namespace['features'];Follower=namespace['SequenceFollower']
rng=np.random.default_rng(105);x=rng.normal(size=960*20+4096);y=x.copy();y[12000:]=rng.normal(0,100,len(y)-12000)
notes=[{'quarter':i,'duration':1,'pitches':[60+i]} for i in range(8)]
a=Follower(notes,120);b=Follower(notes,120);frames=0
for end in range(4096,12001,960):
 ea,ra=features(x[end-4096:end]);eb,rb=features(y[end-4096:end]);assert np.array_equal(ea,eb) and ra==rb
 assert a.update(ea,ra,end/48000)==b.update(eb,rb,end/48000);frames+=1
silence=Follower(notes,120)
for i in range(100):silence.update(np.ones(49),0.,i*.02)
assert not silence.events
noise=Follower(notes,120)
for i in range(100):
 e,r=features(rng.normal(0,.03,4096));noise.update(e,r,i*.02)
assert not noise.events
wrong=Follower([{'quarter':0,'duration':4,'pitches':[60]}],120)
for i in range(30):
 t=(np.arange(4096)+i*960)/48000;e,r=features(.1*np.sin(2*np.pi*740*t));wrong.update(e,r,(4096+i*960)/48000)
assert not wrong.events
report={'unpitchedNoiseNoEvents':True,'offScoreToneFalseConfirmations':len(wrong.events),'futureMutationPrefixFramesIdentical':frames,'silenceNoConfirmedEvents':True,'physicalMicrophone':False}
(ROOT/'docs/sequence-follow-20261025/invariants-v6.json').write_text(json.dumps(report,indent=2))
print(report)
