import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const context={window:{}};vm.runInNewContext(await readFile(new URL('../dist/phone-input.js',import.meta.url),'utf8'),context);
const normalize=context.window.PaisaPhone.normalize;
for(const [input,code,expected] of [
 ['98765 43210','+91','+919876543210'],['09876543210','+91','+919876543210'],
 ['919876543210','+91','+919876543210'],['+91 (98765) 43210','+1','+919876543210'],
 ['00919876543210','+91','+919876543210'],['९८७६५४३२१०','+91','+919876543210'],
 ['5551234567','+1','+15551234567'],['15551234567','+1','+15551234567'],
 ['07700 900123','+44','+447700900123'],['50 123 4567','+971','+971501234567'],
 ['+358401234567','+91','+358401234567']
])assert.equal(normalize(input,code),expected);
for(const [input,code] of [['','+91'],['123','+91'],['12345678901','+91'],['phone','+91'],['1234567890123456','+44'],['5551234567','91'],['+1555','+91']])assert.throws(()=>normalize(input,code));
console.log('18 phone normalization and validation checks passed.');
