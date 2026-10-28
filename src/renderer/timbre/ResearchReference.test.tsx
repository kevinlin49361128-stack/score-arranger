import {expect,it} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {ResearchReference,pnasReference} from './ResearchReference';
it('keeps the literature reference separate from playable and comparable samples',()=>{
 expect(pnasReference.audioAvailable).toBe(false);
 expect(pnasReference.comparableWithOpenStrings).toBe(false);
 const html=renderToStaticMarkup(<ResearchReference/>);
 expect(html).toContain('10.1073/pnas.1800666115');
 expect(html).toContain('頻譜重心不等於共振峰');
 expect(html).toContain('CC BY-NC-ND 4.0');
 expect(html).not.toMatch(/<audio|<img|<iframe|<button/);
 expect(html).toContain('<details');
 expect(html).not.toContain('<details open');
});
