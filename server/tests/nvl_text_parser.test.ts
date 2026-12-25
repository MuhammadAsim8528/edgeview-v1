import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseNVL, parseFile } from '../parsers';

const quoted = parseNVL('BE_DATE,ITEM,IMPORTER,EXPORTER,TOT_FC,AGENT_NAME\n2026-01-01,"Product, quoted","Buyer, Inc.","Seller ""Quoted""",100,Agent\n');
assert.equal(quoted.rows.length, 1);
assert.equal(quoted.rows[0].ITEM, 'Product, quoted');
assert.equal(quoted.rows[0].IMPORTER, 'Buyer, Inc.');
assert.equal(quoted.rows[0].EXPORTER, 'Seller "Quoted"');
assert.equal(quoted.rows[0].TOT_FC, '100');
assert.equal(quoted.rows[0].AGENT_NAME, 'Agent');

const tabs = parseNVL('BE_DATE\tITEM\tIMPORTER\tEXPORTER\tTOT_FC\tAGENT_NAME\n2026-01-01\t"Product\tquoted"\tBuyer\tSeller\t100\tAgent\n');
assert.equal(tabs.rows[0].ITEM, 'Product\tquoted');
assert.equal(tabs.rows[0].IMPORTER, 'Buyer');
assert.throws(() => parseNVL('BE_DATE,ITEM,IMPORTER\n2026-01-01,"unterminated'), /Unclosed quoted NVL field/);
assert.throws(() => parseNVL('BE_DATE,ITEM,IMPORTER\n2026-01-01,"Product"x,Buyer'), /Unexpected text after closing NVL quote/);

const unsupported = await parseFile('unsupported.nvl', Buffer.from('IPAE-1112 20230713 3004.9099 PILL  BUY  EXP  Kenya  MUG  100.00'));
assert.equal(unsupported.file_type, 'Unknown');
assert.equal(unsupported.rows.length, 0);
assert.match(unsupported.error || '', /Unsupported NVL text layout|positional business-fact extraction/);
const keyValues = parseNVL('BE_DATE = "2026-01-01"\nITEM = "Paracetamol"\nIMPORTER = "Buyer"\nEXPORTER = "Seller"\nTOT_FC = "100"\nAGENT_NAME = "Agent"');
assert.equal(keyValues.rows[0].ITEM, 'Paracetamol');
assert.equal(keyValues.rows[0].IMPORTER, 'Buyer');
const malformedKeyValue = await parseFile('bad-key-value.nvl', Buffer.from('BE_DATE = "2026-01-01"\nITEM = "unterminated\nIMPORTER = "Buyer"'));
assert.equal(malformedKeyValue.file_type, 'Unknown');
assert.equal(malformedKeyValue.rows.length, 0);
assert.match(malformedKeyValue.error || '', /Unclosed key=value NVL quote/);
console.log('PASS quote-aware NVL delimiters, escaped quotes, malformed quotes, unsupported positional refusal and key=value compatibility');
