import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dtsPath = path.join(root, 'lib', 'index.d.ts')

// tsdown emits a sourceMappingURL comment for dts while rolldown-plugin-dts emits no dts map here;
// strip the dangling reference so consumers never see a missing-map warning.
const text = fs.readFileSync(dtsPath, 'utf8')
const cleaned = text.replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]*\.d\.ts\.map\s*$/u, '\n')
if (cleaned !== text) fs.writeFileSync(dtsPath, cleaned, 'utf8')
