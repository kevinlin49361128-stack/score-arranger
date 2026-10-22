import { expect, it } from 'vitest';
import { scoreMeasureIndex, scoreMeasureNumber } from './scoreMeasure';
it('使用 MusicXML 小節號定位弱起小節，不把第5小節當第五個元素',()=>{const rows=Array.from({length:10},(_,i)=>[{MeasureNumber:i+1,parentSourceMeasure:{MeasureNumberXML:i}}]);expect(scoreMeasureIndex(rows,0)).toBe(0);expect(scoreMeasureIndex(rows,5)).toBe(5);});
it('切片與不連續小節號保持原編號，找不到不定位其他小節',()=>{const rows=[[{parentSourceMeasure:{MeasureNumberXML:201}}],[{parentSourceMeasure:{MeasureNumberXML:204}}]];expect(scoreMeasureIndex(rows,204)).toBe(1);expect(scoreMeasureIndex(rows,2)).toBe(-1);});
it('沒有XML編號時相容OSMD序號或陣列位置',()=>{expect(scoreMeasureNumber({MeasureNumber:3},1)).toBe(3);expect(scoreMeasureIndex([[{}],[{}]],2)).toBe(1);expect(scoreMeasureNumber({parentSourceMeasure:{MeasureNumberXML:NaN}},8)).toBe(8);});
