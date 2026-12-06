#!/usr/bin/env node
import fs from 'node:fs';
import { isBranded404Response } from './lib/custom-404-response.mjs';

const raw = fs.readFileSync(0, 'utf8');
process.exit(isBranded404Response(raw) ? 0 : 1);
