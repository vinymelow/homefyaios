/** Escreve `tokens.css` a partir de `tokens.ts`. */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tokensCss } from './tokens';

writeFileSync(join(import.meta.dirname, '..', 'tokens.css'), tokensCss());
process.stdout.write('tokens.css gerado\n');
