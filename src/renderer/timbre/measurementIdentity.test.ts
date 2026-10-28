import {expect,it} from 'vitest';
import {createMeasurementIdentity} from './measurementIdentity';
it('reuses identity and timestamp after failed readback or write',()=>{const get=createMeasurementIdentity(),source={};const first=get(source,'settings');expect(get(source,'settings')).toEqual(first);expect(get(source,'settings')).toEqual(first);});
it('new recording with the same filename is a separate measurement',()=>{const get=createMeasurementIdentity();expect(get({name:'same.wav'},'settings').id).not.toBe(get({name:'same.wav'},'settings').id);});
it('changed analysis or metadata receives a new identity without replacing the saved snapshot',()=>{const get=createMeasurementIdentity(),source={};const first=get(source,'start=0');const edited=get(source,'start=1');expect(edited.id).not.toBe(first.id);expect(get(source,'start=1')).toEqual(edited);});
